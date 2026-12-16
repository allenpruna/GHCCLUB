import crypto from "node:crypto";
import { q, withTx } from "./db.js";
import { hub, type Conn } from "./hub.js";
import { levelForExp } from "./config.js";
import { userExp } from "./exp.js";

export const COLOR_GAME_COLORS = ["red", "blue", "green", "yellow", "purple", "orange"] as const;
export type ColorGameColor = (typeof COLOR_GAME_COLORS)[number];

export const BETTING_WINDOW_MS = 20_000;
const DICE_COUNT = 3;
const SPIN_DELAY_MS = 800;
const MAX_EMPTY_ROUNDS = 2;

export type ColorGameStatus = "betting" | "spinning" | "finished" | "cancelled" | "auto_stopped";

export interface ColorBet {
  userId: string;
  color: ColorGameColor;
  amount: number;
}

export interface ColorGame {
  id: string;
  channelId: string;
  status: ColorGameStatus;
  createdAt: number;
  bettingEndsAt: number;
  bets: Map<string, ColorBet[]>; // userId -> bets
  diceResults: ColorGameColor[] | null;
  timer: NodeJS.Timeout | null;
  emptyBetRounds: number; // consecutive rounds with zero total bets
}

const games = new Map<string, ColorGame>();

function error(conn: Conn, message: string, gameId?: string) {
  hub.send(conn, { type: "color_game_error", gameId: gameId ?? null, error: message });
}

function broadcastToChannel(channelId: string, data: any) {
  for (const conn of hub.conns.values()) {
    if (conn.channels.has(channelId)) {
      hub.send(conn, data);
    }
  }
}

function broadcastToUser(userId: string, data: any) {
  for (const conn of hub.byUser.get(userId) ?? []) {
    hub.send(conn, data);
  }
}

function cleanup(game: ColorGame) {
  if (game.timer) { clearTimeout(game.timer); game.timer = null; }
}

function settleToTerminal(game: ColorGame, status: ColorGameStatus) {
  game.status = status;
  cleanup(game);
  setTimeout(() => games.delete(game.id), 60_000).unref?.();
}

async function applyExpDeltas(game: ColorGame, deltas: { userId: string; amount: number; reason: string; dedupeKey: string }[]) {
  return withTx(async (c) => {
    const ids = [...new Set(deltas.map(d => d.userId))].sort();
    const locked = await c.query<{ id: string; exp: number; level: number }>(
      `SELECT id,exp,level FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
    const byId = new Map(locked.rows.map((r) => [r.id, r]));
    const results: Record<string, { exp: number; level: number }> = {};
    for (const delta of deltas) {
      const row = byId.get(delta.userId);
      if (!row) throw new Error("color game user missing");
      const newExp = row.exp + delta.amount;
      if (newExp < 0) throw Object.assign(new Error("INSUFFICIENT_EXP"), { code: "INSUFFICIENT_EXP" });
      await c.query(
        `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key) VALUES($1,$2,$3,$4)
         ON CONFLICT (dedupe_key) DO NOTHING`, [delta.userId, delta.amount, delta.reason, delta.dedupeKey]);
      const lvl = levelForExp(newExp);
      await c.query(`UPDATE users SET exp=$2, level=$3, updated_at=now() WHERE id=$1`, [delta.userId, newExp, lvl.level]);
      row.exp = newExp; row.level = lvl.level;
      results[delta.userId] = { exp: newExp, level: lvl.level };
      if (delta.amount > 0) {
        await c.query(`INSERT INTO channel_memberships(user_id,channel_id) SELECT $1,id FROM channels WHERE required_exp<=$2 ON CONFLICT DO NOTHING`,
          [delta.userId, newExp]);
      }
    }
    return results;
  });
}

function pushExp(userId: string, r?: { exp: number; level: number }) {
  if (r) hub.broadcastUser(userId, { type: "exp", exp: r.exp, level: r.level, awarded: 0, leveledUp: false, unlocked: [] });
}

function randomColor(): ColorGameColor {
  return COLOR_GAME_COLORS[Math.floor(Math.random() * COLOR_GAME_COLORS.length)];
}

function calculateMatches(bets: ColorBet[], diceResults: ColorGameColor[]): { matches: number; winnings: number } {
  const betColors = new Map<ColorGameColor, number>();
  for (const bet of bets) {
    betColors.set(bet.color, (betColors.get(bet.color) ?? 0) + bet.amount);
  }

  let totalWinnings = 0;
  for (const [color, amount] of betColors.entries()) {
    const matches = diceResults.filter(c => c === color).length;
    if (matches > 0) {
      const multiplier = matches === 1 ? 2 : matches === 2 ? 3 : 4;
      totalWinnings += amount * multiplier;
    }
  }
  const maxMatches = Math.max(...diceResults.map(c => diceResults.filter(x => x === c).length));
  return { matches: maxMatches, winnings: totalWinnings };
}

function startNewBettingRound(game: ColorGame) {
  game.emptyBetRounds += 1;
  
  if (game.emptyBetRounds >= MAX_EMPTY_ROUNDS) {
    // Auto-stop the game
    game.status = "auto_stopped";
    cleanup(game);
    broadcastToChannel(game.channelId, {
      type: "color_game_auto_stop",
      gameId: game.id,
      reason: "No bets placed for 2 consecutive rounds",
    });
    setTimeout(() => games.delete(game.id), 60_000).unref?.();
    return;
  }

  // Start new betting round
  game.status = "betting";
  game.bets.clear();
  game.diceResults = null;
  const now = Date.now();
  game.bettingEndsAt = now + BETTING_WINDOW_MS;

  game.timer = setTimeout(() => {
    void startSpinning(game.id);
  }, BETTING_WINDOW_MS);
  game.timer.unref?.();

  broadcastToChannel(game.channelId, {
    type: "color_game_new_round",
    gameId: game.id,
    channelId: game.channelId,
    timeLeft: BETTING_WINDOW_MS / 1000,
    emptyBetRounds: game.emptyBetRounds,
  });
}

export async function createGame(conn: Conn, channelId: string): Promise<ColorGame | null> {
  if (!channelId) { error(conn, "Channel ID required"); return null; }
  if (!conn.channels.has(channelId)) { error(conn, "You're not in that channel"); return null; }

  // Check if there's already an active game in this channel
  for (const g of games.values()) {
    if (g.channelId === channelId && (g.status === "betting" || g.status === "spinning")) {
      error(conn, "A game is already in progress in this channel");
      return null;
    }
  }

  const now = Date.now();
  const game: ColorGame = {
    id: crypto.randomUUID(),
    channelId,
    status: "betting",
    createdAt: now,
    bettingEndsAt: now + BETTING_WINDOW_MS,
    bets: new Map(),
    diceResults: null,
    timer: null,
    emptyBetRounds: 0,
  };
  games.set(game.id, game);

  game.timer = setTimeout(() => {
    void startSpinning(game.id);
  }, BETTING_WINDOW_MS);
  game.timer.unref?.();

  broadcastToChannel(channelId, {
    type: "color_game_created",
    gameId: game.id,
    channelId,
    timeLeft: BETTING_WINDOW_MS / 1000,
  });

  return game;
}

export function placeBet(conn: Conn, gameId: string, color: unknown, amount: unknown): boolean {
  if (typeof color !== "string" || !COLOR_GAME_COLORS.includes(color as ColorGameColor)) {
    error(conn, "Invalid color", gameId);
    return false;
  }
  if (!isValidAmount(amount)) {
    error(conn, "Invalid bet amount", gameId);
    return false;
  }

  const game = games.get(gameId);
  if (!game) { error(conn, "Game not found", gameId); return false; }
  if (game.status !== "betting") { error(conn, "Betting is closed", gameId); return false; }
  if (Date.now() >= game.bettingEndsAt) { error(conn, "Betting time has ended", gameId); return false; }

  const userId = conn.userId;
  const userBets = game.bets.get(userId) ?? [];
  const existingBet = userBets.find(b => b.color === color);
  const newAmount = (existingBet?.amount ?? 0) + (amount as number);

  if (existingBet) {
    existingBet.amount = newAmount;
  } else {
    userBets.push({ userId, color: color as ColorGameColor, amount: amount as number });
  }
  game.bets.set(userId, userBets);

  hub.send(conn, {
    type: "color_game_bet_accepted",
    gameId: game.id,
    color,
    amount: newAmount,
  });

  return true;
}

function isValidAmount(amount: unknown): amount is number {
  return typeof amount === "number" && Number.isInteger(amount) && amount >= 1;
}

async function startSpinning(gameId: string) {
  const game = games.get(gameId);
  if (!game || game.status !== "betting") return;

  game.status = "spinning";
  game.diceResults = [];

  // Roll all 3 dice
  for (let i = 0; i < DICE_COUNT; i++) {
    const color = randomColor();
    game.diceResults.push(color);
    broadcastToChannel(game.channelId, {
      type: "color_game_dice",
      gameId: game.id,
      index: i,
      color,
    });
    await new Promise(r => setTimeout(r, SPIN_DELAY_MS));
  }

  await finishGame(game);
}

async function finishGame(game: ColorGame) {
  if (!game.diceResults) return;

  const deltas: { userId: string; amount: number; reason: string; dedupeKey: string }[] = [];
  const results: Record<string, { matches: number; winnings: number; totalBet: number }> = {};

  let totalChannelBet = 0;
  for (const [userId, bets] of game.bets.entries()) {
    const totalBet = bets.reduce((sum, b) => sum + b.amount, 0);
    totalChannelBet += totalBet;
    const { matches, winnings } = calculateMatches(bets, game.diceResults);
    const net = winnings - totalBet;

    results[userId] = { matches, winnings, totalBet };

    if (net !== 0) {
      deltas.push({
        userId,
        amount: net,
        reason: net > 0 ? "color_game_win" : "color_game_loss",
        dedupeKey: `color_game:${game.id}:${net > 0 ? "win" : "loss"}:${userId}`,
      });
    }
  }

  let expResults: Record<string, { exp: number; level: number }> = {};
  if (deltas.length > 0) {
    try {
      expResults = await applyExpDeltas(game, deltas);
    } catch (e: any) {
      // If insufficient EXP, refund all bets
      const refundDeltas = [...game.bets.entries()].map(([userId, bets]) => ({
        userId,
        amount: bets.reduce((sum, b) => sum + b.amount, 0),
        reason: "color_game_refund",
        dedupeKey: `color_game:${game.id}:refund:${userId}`,
      }));
      try {
        expResults = await applyExpDeltas(game, refundDeltas);
      } catch {}
      for (const [userId] of game.bets.entries()) {
        broadcastToUser(userId, {
          type: "color_game_finish",
          gameId: game.id,
          matches: 0,
          winnings: 0,
          totalBet: 0,
          exp: expResults[userId]?.exp,
          level: expResults[userId]?.level,
          error: "Insufficient EXP — bets refunded",
          diceResults: game.diceResults,
        });
      }
      // Start new round even after refund
      startNewBettingRound(game);
      return;
    }
  }

  // Broadcast dice results + all bets to channel for shared result view
  const playerResults = Object.entries(results).map(([userId, result]) => {
    const userBets = game.bets.get(userId) ?? [];
    // Get username from hub
    const conns = hub.byUser.get(userId);
    let username = `User ${userId.slice(0, 6)}`;
    if (conns && conns.size > 0) {
      const firstConn = conns.values().next().value;
      if (firstConn) username = firstConn.username;
    }
    return {
      userId,
      username,
      bets: userBets,
      matches: result.matches,
      winnings: result.winnings,
      totalBet: result.totalBet,
    };
  });

  broadcastToChannel(game.channelId, {
    type: "color_game_finish",
    gameId: game.id,
    diceResults: game.diceResults,
    playerResults,
  });

  // Also send individual results with EXP updates to each player
  for (const [userId, result] of Object.entries(results)) {
    broadcastToUser(userId, {
      type: "color_game_finish",
      gameId: game.id,
      matches: result.matches,
      winnings: result.winnings,
      totalBet: result.totalBet,
      exp: expResults[userId]?.exp,
      level: expResults[userId]?.level,
      diceResults: game.diceResults,
    });
  }

  // Start next betting round after 7 seconds
  game.timer = setTimeout(() => {
    startNewBettingRound(game);
  }, 7000);
  game.timer.unref?.();
}

export function cancelGame(conn: Conn, gameId: string): boolean {
  const game = games.get(gameId);
  if (!game) { error(conn, "Game not found", gameId); return false; }
  if (game.status !== "betting") { error(conn, "Can only cancel during betting phase", gameId); return false; }

  settleToTerminal(game, "cancelled");
  broadcastToChannel(game.channelId, {
    type: "color_game_cancelled",
    gameId: game.id,
  });
  return true;
}

export function getGame(gameId: string) { return games.get(gameId); }

export function activeGameForChannel(channelId: string): ColorGame | undefined {
  for (const g of games.values()) {
    if (g.channelId === channelId && (g.status === "betting" || g.status === "spinning")) {
      return g;
    }
  }
  return undefined;
}

export function getGameStateForChannel(channelId: string) {
  const game = activeGameForChannel(channelId);
  if (!game) return null;

  // Calculate time left for betting phase
  const timeLeft = game.status === "betting" ? Math.max(0, Math.ceil((game.bettingEndsAt - Date.now()) / 1000)) : 0;

  return {
    gameId: game.id,
    channelId: game.channelId,
    status: game.status,
    timeLeft,
    emptyBetRounds: game.emptyBetRounds,
    diceResults: game.diceResults,
    bets: Object.fromEntries(game.bets.entries()),
  };
}