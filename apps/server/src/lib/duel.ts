import crypto from "node:crypto";
import { q, withTx } from "./db.js";
import { hub, type Conn } from "./hub.js";
import { levelForExp } from "./config.js";
import { userExp } from "./exp.js";

/**
 * Wordsmith duel engine (server-authoritative).
 *
 * Flow: challenger sends invite (wager + difficulty, 30s validity) ->
 * opponent accepts/declines. On accept both wagers are escrowed atomically
 * (deducted, never below 0) and both clients receive the same word sequence
 * and server start time. First player to complete every word wins the pot
 * (their wager back + the loser's wager, net +wager). Decline / expiry /
 * cancel before accept moves no EXP; forfeit, disconnect, or the running
 * timeout settle/refund escrow server-side. The client is never trusted:
 * progress, wager bounds, balances, and the winner are all checked here.
 */

export const DUEL_DIFFICULTIES = ["easy", "hard", "calamity"] as const;
export type DuelDifficulty = (typeof DUEL_DIFFICULTIES)[number];

export const WORD_POOLS: Record<DuelDifficulty, string[]> = {
  easy: ["speed", "focus", "react", "kilo", "class", "rapid", "arena", "quick", "swift", "brave", "storm", "flame", "quest", "blade", "spark", "drift"],
  hard: ["challenge", "keyboard", "accuracy", "velocity", "precision", "midnight", "thunder", "captain", "journey", "whisper", "crimson", "fortune"],
  calamity: ["extraordinary", "achievement", "phenomenal", "unbelievable", "kaleidoscope", "quintessence", "silhouette", "bureaucracy"],
};
export const WORD_COUNT: Record<DuelDifficulty, number> = { easy: 10, hard: 8, calamity: 6 };

export const MIN_WAGER = 1;
export const MAX_WAGER = 500;
export const INVITE_TTL_MS = 30_000;
const RUNNING_TIMEOUT_MS = 5 * 60_000;

export type DuelStatus = "pending" | "running" | "finished" | "declined" | "expired" | "cancelled" | "draw";

export interface Duel {
  id: string;
  challengerId: string;
  challengerUsername: string;
  opponentId: string;
  opponentUsername: string;
  wager: number;
  difficulty: DuelDifficulty;
  status: DuelStatus;
  createdAt: number;
  expiresAt: number;
  startedAt: number | null;
  words: string[];
  progress: Map<string, number>;
  finishedAt: Map<string, number>;
  timer: NodeJS.Timeout | null;
}

const duels = new Map<string, Duel>();
const activeByUser = new Map<string, string>(); // userId -> duelId (pending or running)

/** Tournaments (lib/tournament.ts) register here so a user busy in a
 *  tournament can't also be pulled into a 1v1 duel (and vice versa below). */
let externalActiveCheck: ((userId: string) => boolean) | null = null;
export function setExternalActiveCheck(fn: ((userId: string) => boolean) | null) { externalActiveCheck = fn; }
export function isExternallyActive(userId: string): boolean { return externalActiveCheck?.(userId) ?? false; }

export function isValidWager(wager: unknown): wager is number {
  return typeof wager === "number" && Number.isInteger(wager) && wager >= MIN_WAGER && wager <= MAX_WAGER;
}
export function isValidDifficulty(d: unknown): d is DuelDifficulty {
  return typeof d === "string" && (DUEL_DIFFICULTIES as readonly string[]).includes(d);
}

/** Shared race sequence: shuffled pool draws, never the same word twice in a row. */
export function generateWords(difficulty: DuelDifficulty): string[] {
  const pool = WORD_POOLS[difficulty];
  const count = WORD_COUNT[difficulty];
  const out: string[] = [];
  let bag: string[] = [];
  while (out.length < count) {
    if (!bag.length) bag = [...pool].sort(() => Math.random() - 0.5);
    const next = bag.pop()!;
    if (next !== out[out.length - 1] || out.length === 0) out.push(next);
  }
  return out;
}

function error(conn: Conn, message: string, duelId?: string) {
  hub.send(conn, { type: "duel_error", duelId: duelId ?? null, error: message });
}
function both(d: Duel, data: any) {
  hub.broadcastUser(d.challengerId, data);
  hub.broadcastUser(d.opponentId, data);
}
/** Live feed for everyone watching from the sidelines (never the duelists). */
function spectators(d: Duel, data: any) {
  for (const c of hub.conns.values()) if (c.userId !== d.challengerId && c.userId !== d.opponentId) hub.send(c, data);
}
/** Public duel state safe to show spectators (no word list — that would leak the race). */
export function spectateState(d: Duel) {
  return {
    duelId: d.id,
    challengerId: d.challengerId, challengerUsername: d.challengerUsername,
    opponentId: d.opponentId, opponentUsername: d.opponentUsername,
    wager: d.wager, difficulty: d.difficulty, startedAt: d.startedAt,
    total: d.words.length,
    challengerCompleted: d.progress.get(d.challengerId) ?? 0,
    opponentCompleted: d.progress.get(d.opponentId) ?? 0,
  };
}
/** Running duels a given user may spectate (used to catch late joiners up on connect). */
export function spectatableDuelsFor(userId: string) {
  return [...duels.values()]
    .filter((d) => d.status === "running" && d.challengerId !== userId && d.opponentId !== userId)
    .map(spectateState);
}
function cleanup(d: Duel) {
  if (d.timer) { clearTimeout(d.timer); d.timer = null; }
  if (activeByUser.get(d.challengerId) === d.id) activeByUser.delete(d.challengerId);
  if (activeByUser.get(d.opponentId) === d.id) activeByUser.delete(d.opponentId);
}
function settleToTerminal(d: Duel, status: DuelStatus) {
  d.status = status;
  cleanup(d);
  // Keep finished duels briefly inspectable; drop shortly after.
  setTimeout(() => duels.delete(d.id), 60_000).unref?.();
}

/** Lock both duelists (id order = deadlock-free), apply exp deltas, ledger rows, levels + unlocks. */
async function applyExpDeltas(d: Duel, deltas: { userId: string; amount: number; reason: string; dedupeKey: string }[]) {
  return withTx(async (c) => {
    const ids = [d.challengerId, d.opponentId].sort();
    const locked = await c.query<{ id: string; exp: number; level: number }>(
      `SELECT id,exp,level FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
    const byId = new Map(locked.rows.map((r) => [r.id, r]));
    const results: Record<string, { exp: number; level: number }> = {};
    for (const delta of deltas) {
      const row = byId.get(delta.userId);
      if (!row) throw new Error("duel user missing");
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

async function settleWin(d: Duel, winnerId: string, reason: "finish" | "forfeit") {
  const loserId = winnerId === d.challengerId ? d.opponentId : d.challengerId;
  const winnerUsername = winnerId === d.challengerId ? d.challengerUsername : d.opponentUsername;
  const loserUsername = winnerId === d.challengerId ? d.opponentUsername : d.challengerUsername;
  const results = await applyExpDeltas(d, [
    { userId: winnerId, amount: d.wager * 2, reason: "duel_win", dedupeKey: `duel:${d.id}:payout:${winnerId}` },
  ]);
  settleToTerminal(d, "finished");
  pushExp(winnerId, results[winnerId]);
  both(d, {
    type: "duel_finish", duelId: d.id, winnerUserId: winnerId, winnerUsername,
    loserUserId: loserId, loserUsername, wager: d.wager, difficulty: d.difficulty,
    reason, times: Object.fromEntries(d.finishedAt),
  });
  spectators(d, {
    type: "duel_spectate_finish", ...spectateState(d), status: "finished",
    winnerUserId: winnerId, winnerUsername, loserUserId: loserId, loserUsername,
    reason, finishedAt: Date.now(),
  });
}

async function settleRefund(d: Duel, status: DuelStatus = "draw") {
  const results = await applyExpDeltas(d, [
    { userId: d.challengerId, amount: d.wager, reason: "duel_refund", dedupeKey: `duel:${d.id}:refund:${d.challengerId}` },
    { userId: d.opponentId, amount: d.wager, reason: "duel_refund", dedupeKey: `duel:${d.id}:refund:${d.opponentId}` },
  ]);
  settleToTerminal(d, status);
  pushExp(d.challengerId, results[d.challengerId]);
  pushExp(d.opponentId, results[d.opponentId]);
  both(d, { type: "duel_draw", duelId: d.id, wager: d.wager, difficulty: d.difficulty, reason: "timeout" });
  spectators(d, {
    type: "duel_spectate_finish", ...spectateState(d), status: "finished",
    winnerUserId: null, winnerUsername: null, reason: "timeout", finishedAt: Date.now(),
  });
}

export async function createInvite(from: Conn, toUserId: string, wager: unknown, difficulty: unknown): Promise<Duel | null> {
  if (!isValidWager(wager)) { error(from, `Wager must be between ${MIN_WAGER} and ${MAX_WAGER} EXP.`); return null; }
  if (!isValidDifficulty(difficulty)) { error(from, "Pick a difficulty first."); return null; }
  if (!toUserId || toUserId === from.userId) { error(from, "You can't duel yourself."); return null; }
  if (activeByUser.has(from.userId)) { error(from, "You're already in a duel. Finish it first."); return null; }
  if (activeByUser.has(toUserId)) { error(from, "That player is already in a duel."); return null; }
  if (isExternallyActive(from.userId)) { error(from, "You're already in a tournament. Finish it first."); return null; }
  if (isExternallyActive(toUserId)) { error(from, "That player is already in a tournament."); return null; }
  if (!hub.byUser.get(toUserId)?.size) { error(from, "That player is offline and can't receive your invite."); return null; }

  const [me, them] = await Promise.all([userExp(from.userId), userExp(toUserId)]);
  if (!them) { error(from, "That player no longer exists."); return null; }
  if (!me || me.exp < wager) { error(from, `You need at least ${wager} EXP to wager that much (you have ${me?.exp ?? 0}).`); return null; }
  if (them.exp < wager) { error(from, `${them.username} only has ${them.exp} EXP and can't cover a ${wager} EXP wager.`); return null; }

  const now = Date.now();
  const duel: Duel = {
    id: crypto.randomUUID(),
    challengerId: from.userId, challengerUsername: from.username,
    opponentId: toUserId, opponentUsername: them.username,
    wager, difficulty, status: "pending",
    createdAt: now, expiresAt: now + INVITE_TTL_MS, startedAt: null,
    words: [], progress: new Map(), finishedAt: new Map(), timer: null,
  };
  duels.set(duel.id, duel);
  activeByUser.set(duel.challengerId, duel.id);
  activeByUser.set(duel.opponentId, duel.id);
  duel.timer = setTimeout(() => { void expirePending(duel.id); }, INVITE_TTL_MS);
  duel.timer.unref?.();

  hub.send(from, {
    type: "duel_invited", duelId: duel.id, toUserId, toUsername: them.username,
    wager, difficulty, expiresAt: duel.expiresAt,
  });
  hub.broadcastUser(toUserId, {
    type: "duel_invite", duelId: duel.id, fromUserId: from.userId, fromUsername: from.username,
    wager, difficulty, expiresAt: duel.expiresAt,
  });
  return duel;
}

/**
 * Create a duel invite from user IDs (for chat command parsing).
 * Does not require a WebSocket connection.
 */
export async function createInviteByUserId(
  challengerId: string,
  challengerUsername: string,
  opponentId: string,
  wager: unknown,
  difficulty: unknown
): Promise<Duel | { error: string } | null> {
  if (!isValidWager(wager)) return { error: `Wager must be between ${MIN_WAGER} and ${MAX_WAGER} EXP.` };
  if (!isValidDifficulty(difficulty)) return { error: "Pick a difficulty first (easy, hard, calamity)." };
  if (!opponentId || opponentId === challengerId) return { error: "You can't duel yourself." };
  if (activeByUser.has(challengerId)) return { error: "You're already in a duel. Finish it first." };
  if (activeByUser.has(opponentId)) return { error: "That player is already in a duel." };
  if (isExternallyActive(challengerId)) return { error: "You're already in a tournament. Finish it first." };
  if (isExternallyActive(opponentId)) return { error: "That player is already in a tournament." };
  if (!hub.byUser.get(opponentId)?.size) return { error: "That player is offline and can't receive your invite." };

  const [me, them] = await Promise.all([userExp(challengerId), userExp(opponentId)]);
  if (!them) return { error: "That player no longer exists." };
  if (!me || me.exp < (wager as number)) return { error: `You need at least ${wager} EXP to wager that much (you have ${me?.exp ?? 0}).` };
  if (them.exp < (wager as number)) return { error: `${them.username} only has ${them.exp} EXP and can't cover a ${wager} EXP wager.` };

  const now = Date.now();
  const duel: Duel = {
    id: crypto.randomUUID(),
    challengerId, challengerUsername,
    opponentId, opponentUsername: them.username,
    wager: wager as number, difficulty: difficulty as DuelDifficulty, status: "pending",
    createdAt: now, expiresAt: now + INVITE_TTL_MS, startedAt: null,
    words: [], progress: new Map(), finishedAt: new Map(), timer: null,
  };
  duels.set(duel.id, duel);
  activeByUser.set(duel.challengerId, duel.id);
  activeByUser.set(duel.opponentId, duel.id);
  duel.timer = setTimeout(() => { void expirePending(duel.id); }, INVITE_TTL_MS);
  duel.timer.unref?.();

  hub.broadcastUser(challengerId, {
    type: "duel_invited", duelId: duel.id, toUserId: opponentId, toUsername: them.username,
    wager: duel.wager, difficulty: duel.difficulty, expiresAt: duel.expiresAt,
  });
  hub.broadcastUser(opponentId, {
    type: "duel_invite", duelId: duel.id, fromUserId: challengerId, fromUsername: challengerUsername,
    wager: duel.wager, difficulty: duel.difficulty, expiresAt: duel.expiresAt,
  });
  return duel;
}

async function expirePending(duelId: string) {
  const d = duels.get(duelId);
  if (!d || d.status !== "pending") return;
  settleToTerminal(d, "expired");
  const payload = { type: "duel_expired", duelId: d.id, wager: d.wager, difficulty: d.difficulty, fromUsername: d.challengerUsername, toUsername: d.opponentUsername };
  both(d, payload);
}

function findPendingFor(conn: Conn, duelId: unknown, otherUserId: unknown): Duel | null {
  if (typeof duelId === "string" && duelId) {
    const d = duels.get(duelId);
    return d && d.status === "pending" && d.opponentId === conn.userId ? d : null;
  }
  // Legacy fallback (older clients sent toUserId instead of duelId).
  const other = typeof otherUserId === "string" ? otherUserId : "";
  for (const d of duels.values())
    if (d.status === "pending" && d.opponentId === conn.userId && d.challengerId === other) return d;
  return null;
}

export async function acceptDuel(conn: Conn, duelId: unknown, otherUserId?: unknown): Promise<boolean> {
  const d = findPendingFor(conn, duelId, otherUserId);
  if (!d) { error(conn, "That duel invite is no longer valid (it may have expired)."); return false; }
  if (Date.now() >= d.expiresAt) { void expirePending(d.id); error(conn, "That duel invite has expired."); return false; }
  if (isExternallyActive(conn.userId)) { error(conn, "You're in a tournament right now — finish it before dueling."); return false; }
  if (isExternallyActive(d.challengerId)) { error(conn, "Your opponent is in a tournament right now."); return false; }

  d.status = "running"; // claim before the async escrow so a double-accept can't re-enter
  let results: Record<string, { exp: number; level: number }>;
  try {
    results = await applyExpDeltas(d, [
      { userId: d.challengerId, amount: -d.wager, reason: "duel_wager", dedupeKey: `duel:${d.id}:escrow:${d.challengerId}` },
      { userId: d.opponentId, amount: -d.wager, reason: "duel_wager", dedupeKey: `duel:${d.id}:escrow:${d.opponentId}` },
    ]);
  } catch (e: any) {
    settleToTerminal(d, "cancelled");
    const msg = e?.code === "INSUFFICIENT_EXP" ? `Not enough EXP to cover the ${d.wager} EXP wager.` : "Could not start the duel. Try again.";
    error(conn, msg, d.id);
    const other = conn.userId === d.challengerId ? d.opponentId : d.challengerId;
    for (const c of hub.byUser.get(other) ?? []) error(c, msg, d.id);
    return false;
  }

  d.words = generateWords(d.difficulty);
  d.startedAt = Date.now();
  d.timer = setTimeout(() => {
    if (d.status === "running") settleRefund(d).catch(() => {});
  }, RUNNING_TIMEOUT_MS);
  d.timer.unref?.();

  pushExp(d.challengerId, results[d.challengerId]);
  pushExp(d.opponentId, results[d.opponentId]);
  const base = { type: "duel_start", duelId: d.id, wager: d.wager, difficulty: d.difficulty, words: d.words, startedAt: d.startedAt };
  hub.broadcastUser(d.challengerId, { ...base, opponentUserId: d.opponentId, opponentUsername: d.opponentUsername });
  hub.broadcastUser(d.opponentId, { ...base, opponentUserId: d.challengerId, opponentUsername: d.challengerUsername });
  spectators(d, {
    type: "duel_spectate_start", ...spectateState(d), status: "running",
    challengerCompleted: 0, opponentCompleted: 0,
  });
  return true;
}

export function declineDuel(conn: Conn, duelId: unknown, otherUserId?: unknown): boolean {
  const d = findPendingFor(conn, duelId, otherUserId);
  if (!d) { error(conn, "That duel invite is no longer valid."); return false; }
  settleToTerminal(d, "declined");
  hub.broadcastUser(d.challengerId, {
    type: "duel_declined", duelId: d.id, byUserId: d.opponentId, byUsername: d.opponentUsername, wager: d.wager,
  });
  return true;
}

export function cancelDuel(conn: Conn, duelId: unknown): boolean {
  const d = typeof duelId === "string" ? duels.get(duelId) : undefined;
  if (!d || d.status !== "pending" || d.challengerId !== conn.userId) { error(conn, "That invite can't be cancelled.", d?.id); return false; }
  settleToTerminal(d, "cancelled");
  hub.broadcastUser(d.opponentId, { type: "duel_cancelled", duelId: d.id, byUserId: d.challengerId, byUsername: d.challengerUsername });
  return true;
}

function runningDuelFor(conn: Conn, duelId: unknown): Duel | null {
  if (typeof duelId !== "string" || !duelId) return null;
  const d = duels.get(duelId);
  if (!d || d.status !== "running") return null;
  if (conn.userId !== d.challengerId && conn.userId !== d.opponentId) return null;
  return d;
}

export function reportProgress(conn: Conn, duelId: unknown, completedRaw: unknown): void {
  const d = runningDuelFor(conn, duelId);
  if (!d) return;
  const completed = Number(completedRaw);
  if (!Number.isInteger(completed) || completed < 0 || completed > d.words.length) return;
  const prev = d.progress.get(conn.userId) ?? 0;
  if (completed < prev) return; // progress is monotonic
  d.progress.set(conn.userId, completed);
  const otherId = conn.userId === d.challengerId ? d.opponentId : d.challengerId;
  hub.broadcastUser(otherId, { type: "duel_progress", duelId: d.id, userId: conn.userId, completed, total: d.words.length });
  spectators(d, { type: "duel_spectate_progress", duelId: d.id, userId: conn.userId, username: conn.username, completed, total: d.words.length });
}

export async function reportFinish(conn: Conn, duelId: unknown): Promise<void> {
  const d = runningDuelFor(conn, duelId);
  if (!d) return;
  // Never trust a bare "finish": the server-tracked progress must be complete.
  if ((d.progress.get(conn.userId) ?? 0) < d.words.length) { error(conn, "You haven't finished all the words yet.", d.id); return; }
  if (!d.finishedAt.has(conn.userId)) d.finishedAt.set(conn.userId, Date.now());
  await settleWin(d, conn.userId, "finish").catch(() => {});
}

export async function forfeitDuel(conn: Conn, duelId: unknown): Promise<void> {
  const d = runningDuelFor(conn, duelId);
  if (!d) return;
  const winnerId = conn.userId === d.challengerId ? d.opponentId : d.challengerId;
  await settleWin(d, winnerId, "forfeit").catch(() => {});
}

/** Disconnect: pending -> cancelled (opponent notified); running -> forfeit loss. */
export async function handleDisconnect(userId: string): Promise<void> {
  // A user may hold several sockets (tabs/devices, reconnect churn). Only
  // treat it as a disconnect when their last connection is gone — ws.ts
  // removes the closing conn before calling this, so byUser is current.
  if (hub.byUser.get(userId)?.size) return;
  const duelId = activeByUser.get(userId);
  if (!duelId) return;
  const d = duels.get(duelId);
  if (!d) return;
  if (d.status === "pending") {
    const wasChallenger = d.challengerId === userId;
    settleToTerminal(d, "cancelled");
    const otherId = wasChallenger ? d.opponentId : d.challengerId;
    hub.broadcastUser(otherId, {
      type: wasChallenger ? "duel_cancelled" : "duel_expired", duelId: d.id,
      byUserId: userId, wager: d.wager,
    });
  } else if (d.status === "running") {
    const winnerId = userId === d.challengerId ? d.opponentId : d.challengerId;
    await settleWin(d, winnerId, "forfeit").catch(() => {});
  }
}

export function getDuel(duelId: string) { return duels.get(duelId); }
export function activeDuelFor(userId: string): Duel | undefined {
  const id = activeByUser.get(userId);
  return id ? duels.get(id) : undefined;
}
