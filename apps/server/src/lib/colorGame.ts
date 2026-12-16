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
const VOTE_WINDOW_MS = 10_000; // 10 seconds to vote

export type ColorGameStatus = "betting" | "spinning" | "finished" | "voting" | "cancelled";

export interface ColorBet {
  userId: string;
  color: ColorGameColor;
  amount: number;
}

export interface ColorGame {
  id: string;
  round: number; // increments each betting round; part of ledger dedupe keys (game id is per-session)
  channelId: string;
  status: ColorGameStatus;
  createdAt: number;
  bettingEndsAt: number;
  bets: Map<string, ColorBet[]>; // userId -> bets
  diceResults: ColorGameColor[] | null;
  timer: NodeJS.Timeout | null;
  // Voting state
  votes: Map<string, boolean>; // userId -> true(yes)/false(no)
  voteEndsAt: number | null;
  voters: string[]; // eligible voters: players (bettors) of the concluded round
  lastPlayerResults: any[]; // shared results of the last settled round (for late joiners)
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
      const ins = await c.query(
        `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key) VALUES($1,$2,$3,$4)
         ON CONFLICT (dedupe_key) DO NOTHING`, [delta.userId, delta.amount, delta.reason, delta.dedupeKey]);
      if ((ins.rowCount ?? 0) === 0) { results[delta.userId] = { exp: row.exp, level: row.level }; continue; } // already settled — don't apply twice
      const newExp = row.exp + delta.amount;
      if (newExp < 0) throw Object.assign(new Error("INSUFFICIENT_EXP"), { code: "INSUFFICIENT_EXP" });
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
  // Start new betting round - continue indefinitely regardless of bets
  game.status = "betting";
  game.round += 1;
  game.bets.clear();
  game.diceResults = null;
  game.votes.clear();
  game.voteEndsAt = null;
  game.voters = [];
  game.lastPlayerResults = [];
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
  });
}

export async function createGame(conn: Conn, channelId: string): Promise<ColorGame | null> {
  if (!channelId) { error(conn, "Channel ID required"); return null; }
  if (!conn.channels.has(channelId)) { error(conn, "You're not in that channel"); return null; }

  // Check if there's already an active game in this channel
  for (const g of games.values()) {
    if (g.channelId === channelId && (g.status === "betting" || g.status === "spinning" || g.status === "voting")) {
      error(conn, "A game is already in progress in this channel");
      return null;
    }
  }

  const now = Date.now();
  const game: ColorGame = {
    id: crypto.randomUUID(),
    round: 1,
    channelId,
    status: "betting",
    createdAt: now,
    bettingEndsAt: now + BETTING_WINDOW_MS,
    bets: new Map(),
    diceResults: null,
    timer: null,
    votes: new Map(),
    voteEndsAt: null,
    voters: [],
    lastPlayerResults: [],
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

  // Stay "spinning" while settling; finishGame transitions to voting. (A
  // "finished" snapshot must never be served — ended games are deleted below.)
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
        dedupeKey: `color_game:${game.id}:r${game.round}:${net > 0 ? "win" : "loss"}:${userId}`,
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
        dedupeKey: `color_game:${game.id}:r${game.round}:refund:${userId}`,
      }));
      try {
        expResults = await applyExpDeltas(game, refundDeltas);
      } catch {}
      const refundResults = Object.entries(results).map(([userId, result]) => {
        const conns = hub.byUser.get(userId);
        let username = `User ${userId.slice(0, 6)}`;
        if (conns && conns.size > 0) {
          const firstConn = conns.values().next().value;
          if (firstConn) username = firstConn.username;
        }
        return { userId, username, bets: game.bets.get(userId) ?? [], matches: 0, winnings: 0, totalBet: result.totalBet };
      });
      game.lastPlayerResults = refundResults;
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
          playerResults: refundResults,
        });
      }
      // Players vote on whether to continue (same as the normal finish path)
      startVoting(game);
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

  game.lastPlayerResults = playerResults;

  broadcastToChannel(game.channelId, {
    type: "color_game_finish",
    gameId: game.id,
    diceResults: game.diceResults,
    playerResults,
  });

  // Also send individual results with EXP updates to each player.
  // playerResults rides along so the shared standings survive whichever of the
  // two finish messages the client ends up processing (signal batching race).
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
      playerResults,
    });
  }

  // Start voting phase
  startVoting(game);
}

function startVoting(game: ColorGame) {
  game.status = "voting";
  game.votes.clear();
  // Only the players of the concluded round (its bettors) get a vote.
  game.voters = [...game.bets.keys()];
  game.voteEndsAt = Date.now() + VOTE_WINDOW_MS;

  game.timer = setTimeout(() => {
    tallyVotes(game);
  }, VOTE_WINDOW_MS);
  game.timer.unref?.();

  broadcastToChannel(game.channelId, {
    type: "color_game_vote_start",
    gameId: game.id,
    timeLeft: VOTE_WINDOW_MS / 1000,
    players: game.voters,
    playerCount: game.voters.length,
  });
}

function tallyVotes(game: ColorGame) {
  if (game.status !== "voting") return;

  const votes = Array.from(game.votes.values());
  const yesVotes = votes.filter(v => v).length;
  const noVotes = votes.filter(v => !v).length;
  const totalVotes = votes.length;

  // Continue only on a majority of the votes cast. No votes at all (or a
  // yes/no tie) ends the game, as does a majority voting no.
  const continueGame = totalVotes > 0 && yesVotes > noVotes;

  broadcastToChannel(game.channelId, {
    type: "color_game_vote_end",
    gameId: game.id,
    continueGame,
    yesVotes,
    noVotes,
    totalVotes,
    playerCount: game.voters.length,
  });

  if (continueGame) {
    cleanup(game); // clear the vote timer before startNewBettingRound sets its own
    startNewBettingRound(game);
  } else {
    // End game
    game.status = "finished";
    cleanup(game);
    broadcastToChannel(game.channelId, {
      type: "color_game_auto_stop",
      gameId: game.id,
      reason: "Not enough votes to continue",
    });
    // Delete now, don't retain a finished snapshot — otherwise join_channel /
    // get_state would resurrect the dead round (stale results, no voting).
    games.delete(game.id);
  }
}

export function placeVote(conn: Conn, gameId: string, vote: boolean): boolean {
  const game = games.get(gameId);
  if (!game) { error(conn, "Game not found", gameId); return false; }
  if (game.status !== "voting") { error(conn, "Voting not in progress", gameId); return false; }
  if (Date.now() >= (game.voteEndsAt ?? 0)) { error(conn, "Voting has ended", gameId); return false; }
  if (!conn.channels.has(game.channelId)) { error(conn, "Not in this channel", gameId); return false; }
  if (!game.voters.includes(conn.userId)) { error(conn, "Only players from this round can vote", gameId); return false; }

  game.votes.set(conn.userId, vote);

  const votes = Array.from(game.votes.values());
  const yesVotes = votes.filter(v => v).length;
  const noVotes = votes.filter(v => !v).length;
  broadcastToChannel(game.channelId, {
    type: "color_game_vote_update",
    gameId: game.id,
    userId: conn.userId,
    vote,
    yesVotes,
    noVotes,
    totalVotes: votes.length,
    playerCount: game.voters.length,
    players: game.voters,
  });

  // Tally early once the outcome is decided: everyone voted, or either side
  // holds an absolute majority of the eligible players.
  const eligible = game.voters.length;
  if (votes.length >= eligible || yesVotes > eligible / 2 || noVotes > eligible / 2) {
    tallyVotes(game);
  }

  return true;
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
    if (g.channelId === channelId && (g.status === "betting" || g.status === "spinning" || g.status === "voting")) {
      return g;
    }
  }
  return undefined;
}

export function getGameStateForChannel(channelId: string) {
  const game = activeGameForChannel(channelId);
  if (!game) return null;

  // Calculate time left
  let timeLeft = 0;
  if (game.status === "betting") {
    timeLeft = Math.max(0, Math.ceil((game.bettingEndsAt - Date.now()) / 1000));
  } else if (game.status === "voting") {
    timeLeft = Math.max(0, Math.ceil((game.voteEndsAt! - Date.now()) / 1000));
  }

  // For "finished" status, send "results" to client so it shows results view
  const clientStatus = game.status === "finished" ? "results" : game.status;

  return {
    gameId: game.id,
    channelId: game.channelId,
    status: clientStatus,
    timeLeft,
    diceResults: game.diceResults,
    bets: Object.fromEntries(game.bets.entries()),
    votes: Object.fromEntries(game.votes.entries()),
    voteEndsAt: game.voteEndsAt,
    players: game.voters,
    playerCount: game.voters.length,
    playerResults: game.lastPlayerResults,
  };
}