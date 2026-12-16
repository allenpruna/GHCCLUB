import { q, withTx } from "./db.js";
import { hub, type Conn } from "./hub.js";
import { levelForExp } from "./config.js";
import {
  generateWords, isValidWager, isValidDifficulty, activeDuelFor, setExternalActiveCheck,
  type DuelDifficulty,
} from "./duel.js";
import { serializeMessage } from "../routes/messages.js";

/**
 * Wordsmith tournaments (server-authoritative, DB-backed).
 *
 * An initiator posts a tournament card in a channel with an entry fee and
 * difficulty, paying their own fee into escrow. Others join by paying the
 * same fee (each join is one atomic tx: fee deducted + entry row). When the
 * join window closes with >= 2 entrants, everyone gets the same word list
 * and start time; server-tracked progress must be complete before a finish
 * counts (same anti-cheat rule as duels). First finisher wins the whole pot
 * (fee x entrants). Too few entrants, initiator cancel (before anyone else
 * joins), or a race timeout refunds the non-DNF fees. Disconnect mid-race
 * is a DNF (fee lost) after a 30s reconnect grace period, so a deploy
 * dropping every socket doesn't DNF the field; if one entrant remains
 * standing they win by default.
 *
 * State lives in Postgres (unlike 1v1 duels) because escrowed fees from N
 * players must survive a restart — resumeTournaments() re-arms timers and
 * settles anything that expired while the server was down. EXP movements
 * carry dedupe keys so a retried settle can never double-pay.
 */

export const JOIN_WINDOW_MS = 60_000;
const RUN_TIMEOUT_MS = 5 * 60_000;
export const MAX_ENTRANTS = 8;
const MIN_ENTRANTS = 2;

const activeByUser = new Map<string, string>(); // userId -> tournamentId (open or running)
const timers = new Map<string, NodeJS.Timeout[]>();
const pendingForfeits = new Map<string, NodeJS.Timeout>(); // userId -> grace timer

setExternalActiveCheck((userId) => activeByUser.has(userId));

export function activeTournamentFor(userId: string): string | undefined {
  return activeByUser.get(userId);
}

function toMs(v: any): number | null {
  if (!v) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function clearTimers(tid: string) {
  for (const t of timers.get(tid) ?? []) clearTimeout(t);
  timers.delete(tid);
}
function addTimer(tid: string, t: NodeJS.Timeout) {
  t.unref?.();
  timers.set(tid, [...(timers.get(tid) ?? []), t]);
}

function tournamentError(conn: Conn, tid: string | null, message: string) {
  hub.send(conn, { type: "tournament_error", tournamentId: tid, error: message });
}

async function snapshot(tid: string) {
  const t = (await q(`SELECT t.*, u.username AS initiator_username, w.username AS winner_username
    FROM tournaments t JOIN users u ON u.id = t.initiator_id LEFT JOIN users w ON w.id = t.winner_id
    WHERE t.id = $1`, [tid])).rows[0];
  if (!t) return null;
  const entries = (await q(`SELECT e.user_id, e.progress, e.finished_at, e.dnf, u.username, u.avatar_key
    FROM tournament_entries e JOIN users u ON u.id = e.user_id
    WHERE e.tournament_id = $1 ORDER BY e.joined_at ASC`, [tid])).rows;
  return {
    id: t.id, channelId: t.channel_id, messageId: t.message_id ?? null,
    initiatorId: t.initiator_id, initiatorUsername: t.initiator_username,
    entryFee: t.entry_fee, difficulty: t.difficulty, status: t.status,
    joinEndsAt: toMs(t.join_ends_at), startedAt: toMs(t.started_at), finishedAt: toMs(t.finished_at),
    winnerId: t.winner_id ?? null, winnerUsername: t.winner_username ?? null,
    pot: t.entry_fee * entries.length,
    totalWords: Array.isArray(t.words) ? t.words.length : 0,
    entrants: entries.map((e: any) => ({
      userId: e.user_id, username: e.username,
      avatarUrl: e.avatar_key ? `/api/avatars/${e.avatar_key}` : null,
      progress: e.progress, finishedAt: toMs(e.finished_at), dnf: !!e.dnf,
    })),
  };
}

async function broadcastUpdate(tid: string) {
  const snap = await snapshot(tid);
  if (snap) hub.broadcastChannel(snap.channelId, { type: "tournament_update", tournament: snap });
  return snap;
}

function pushExp(userId: string, r?: { exp: number; level: number }) {
  if (r) hub.broadcastUser(userId, { type: "exp", exp: r.exp, level: r.level, awarded: 0, leveledUp: false, unlocked: [] });
}

/** Apply an EXP delta for a user whose row the caller already locked (FOR UPDATE). */
async function adjustLocked(c: any, userId: string, amount: number, reason: string, dedupeKey: string) {
  const locked = (await c.query(`SELECT exp, level FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!locked) throw new Error("user missing");
  const ins = await c.query(
    `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key) VALUES($1,$2,$3,$4)
     ON CONFLICT (dedupe_key) DO NOTHING`, [userId, amount, reason, dedupeKey]);
  if ((ins.rowCount ?? 0) === 0) return { exp: locked.exp, level: locked.level }; // already applied earlier
  const newExp = locked.exp + amount;
  if (newExp < 0) throw Object.assign(new Error("INSUFFICIENT_EXP"), { code: "INSUFFICIENT_EXP" });
  const lvl = levelForExp(newExp);
  await c.query(`UPDATE users SET exp = $2, level = $3, updated_at = now() WHERE id = $1`, [userId, newExp, lvl.level]);
  if (amount > 0) {
    await c.query(`INSERT INTO channel_memberships(user_id,channel_id) SELECT $1,id FROM channels WHERE required_exp <= $2 ON CONFLICT DO NOTHING`,
      [userId, newExp]);
  }
  return { exp: newExp, level: lvl.level };
}

/** Refund the entry fee to each listed entrant (idempotent via dedupe keys). */
async function refundEntrants(tid: string, fee: number, userIds: string[]) {
  for (const uid of userIds) {
    const r = await withTx((c) => adjustLocked(c, uid, fee, "tournament_refund", `tourney:${tid}:refund:${uid}`))
      .catch(() => null);
    pushExp(uid, r ?? undefined);
  }
}

function releaseEntrants(tid: string, userIds: string[]) {
  for (const uid of userIds) if (activeByUser.get(uid) === tid) activeByUser.delete(uid);
}

function busyError(userId: string): string | null {
  if (activeByUser.has(userId)) return "You're already in a tournament. Finish it first.";
  if (activeDuelFor(userId)) return "You're in a duel right now. Finish it first.";
  return null;
}

/**
 * DB-authoritative active-tournament lookup. The in-memory map can go stale
 * (a settle/release missed during a deploy leaves a user "busy" forever,
 * unable to start or join anything), so creation paths consult Postgres and
 * heal the map: DB-active re-seeds it, DB-inactive clears it.
 */
async function activeTournamentFromDb(userId: string): Promise<string | null> {
  const row = (await q(
    `SELECT t.id FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
     WHERE e.user_id = $1 AND t.status IN ('open','running') LIMIT 1`, [userId])).rows[0];
  return row?.id ?? null;
}

export async function createTournament(
  initiator: { id: string; username: string },
  channelId: string, entryFee: unknown, difficulty: unknown,
): Promise<{ tournament: NonNullable<Awaited<ReturnType<typeof snapshot>>> } | { error: string }> {
  if (!isValidWager(entryFee)) return { error: "Entry fee must be between 1 and 500 EXP." };
  if (!isValidDifficulty(difficulty)) return { error: "Pick a difficulty first (easy, hard, calamity)." };
  const dbTid = await activeTournamentFromDb(initiator.id).catch(() => null);
  if (dbTid) {
    activeByUser.set(initiator.id, dbTid);
    return { error: "You're already in a tournament. Finish it first." };
  }
  activeByUser.delete(initiator.id); // heal stale in-memory entry (DB says free)
  const busy = busyError(initiator.id);
  if (busy) return { error: busy };
  const me = (await q(`SELECT exp FROM users WHERE id = $1`, [initiator.id])).rows[0];
  if (!me || me.exp < entryFee) return { error: `You need at least ${entryFee} EXP to enter (you have ${me?.exp ?? 0}).` };

  const words = generateWords(difficulty as DuelDifficulty);
  const joinEndsAt = new Date(Date.now() + JOIN_WINDOW_MS);
  const tid = await withTx(async (c) => {
    const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [initiator.id])).rows[0];
    if (!locked || locked.exp < entryFee) throw Object.assign(new Error(`You need at least ${entryFee} EXP to enter.`), { code: "INSUFFICIENT_EXP" });
    // Re-check under the user row lock so two concurrent creates can't both pass.
    const dup = (await c.query(
      `SELECT 1 FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
       WHERE e.user_id = $1 AND t.status IN ('open','running') LIMIT 1`, [initiator.id])).rows[0];
    if (dup) throw Object.assign(new Error("You're already in a tournament. Finish it first."), { code: "BUSY" });
    const t = (await c.query(
      `INSERT INTO tournaments(channel_id,initiator_id,entry_fee,difficulty,words,join_ends_at)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [channelId, initiator.id, entryFee, difficulty, words, joinEndsAt])).rows[0];
    await adjustLocked(c, initiator.id, -entryFee, "tournament_entry", `tourney:${t.id}:entry:${initiator.id}`);
    await c.query(`INSERT INTO tournament_entries(tournament_id,user_id) VALUES($1,$2)`, [t.id, initiator.id]);
    return t.id as string;
  }).catch((e: any) => {
    if (e?.code === "INSUFFICIENT_EXP" || e?.code === "BUSY") return { error: e.message };
    throw e;
  });
  if (typeof tid !== "string") return tid as { error: string };

  activeByUser.set(initiator.id, tid);
  try {
    const content = `🏆 Wordsmith Tournament — ${entryFee} EXP entry · ${difficulty}. Winner takes the pot!`;
    const m = (await q(
      `INSERT INTO messages(channel_id,user_id,content,normalized_content,kind,meta)
       VALUES($1,$2,$3,'',$4,$5) RETURNING id`,
      [channelId, initiator.id, content, "tournament", JSON.stringify({ tournamentId: tid })])).rows[0];
    await q(`UPDATE tournaments SET message_id = $2 WHERE id = $1`, [tid, m.id]);
    const full = (await q(`SELECT m.*,u.username,u.role,u.level,u.avatar_key FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1`, [m.id])).rows[0];
    hub.broadcastChannel(channelId, { type: "message", channelId, message: serializeMessage(full) });
  } catch (e) {
    console.error("[tournament] could not post card, refunding initiator:", e);
    // No card to join from: cancel and give the initiator their fee back.
    await q(`UPDATE tournaments SET status = 'cancelled', finished_at = now() WHERE id = $1 AND status = 'open'`, [tid]).catch(() => {});
    await refundEntrants(tid, entryFee, [initiator.id]);
    releaseEntrants(tid, [initiator.id]);
    return { error: "Could not post the tournament. Your entry fee was refunded." };
  }

  addTimer(tid, setTimeout(() => { void closeRegistration(tid); }, JOIN_WINDOW_MS));
  const snap = await broadcastUpdate(tid);
  return { tournament: snap! };
}

export async function joinTournament(conn: Conn, tournamentId: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  if (!tid) { tournamentError(conn, null, "Missing tournament."); return; }
  const dbTid = await activeTournamentFromDb(conn.userId).catch(() => null);
  if (dbTid && dbTid !== tid) {
    activeByUser.set(conn.userId, dbTid);
    tournamentError(conn, tid, "You're already in a tournament. Finish it first.");
    return;
  }
  if (!dbTid) activeByUser.delete(conn.userId); // heal stale in-memory entry
  const busy = busyError(conn.userId);
  if (busy) { tournamentError(conn, tid, busy); return; }
  try {
    await withTx(async (c) => {
      const t = (await c.query(`SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`, [tid])).rows[0];
      if (!t) throw new Error("Tournament not found.");
      if (t.status !== "open") throw new Error("Registration is closed.");
      if (Date.now() >= new Date(t.join_ends_at).getTime()) throw new Error("Registration has ended.");
      const cnt = Number((await c.query(`SELECT count(*)::int AS n FROM tournament_entries WHERE tournament_id = $1`, [tid])).rows[0].n);
      if (cnt >= MAX_ENTRANTS) throw new Error("This tournament is full.");
      const existing = (await c.query(`SELECT 1 FROM tournament_entries WHERE tournament_id = $1 AND user_id = $2`, [tid, conn.userId])).rows[0];
      if (existing) throw new Error("You've already joined this tournament.");
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked || locked.exp < t.entry_fee) {
        throw Object.assign(new Error(`You need ${t.entry_fee} EXP to enter (you have ${locked?.exp ?? 0}).`), { code: "INSUFFICIENT_EXP" });
      }
      await adjustLocked(c, conn.userId, -t.entry_fee, "tournament_entry", `tourney:${tid}:entry:${conn.userId}`);
      await c.query(`INSERT INTO tournament_entries(tournament_id,user_id) VALUES($1,$2)`, [tid, conn.userId]);
    });
  } catch (e: any) {
    tournamentError(conn, tid, e?.code === "INSUFFICIENT_EXP" ? e.message : (e?.message ?? "Could not join the tournament."));
    return;
  }
  activeByUser.set(conn.userId, tid);
  await broadcastUpdate(tid);
}

async function closeRegistration(tid: string): Promise<void> {
  const outcome = await withTx(async (c) => {
    const t = (await c.query(`SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`, [tid])).rows[0];
    if (!t || t.status !== "open") return null;
    const entrants = (await c.query(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1 ORDER BY user_id`, [tid])).rows;
    if (entrants.length < MIN_ENTRANTS) {
      await c.query(`UPDATE tournaments SET status = 'cancelled', finished_at = now() WHERE id = $1`, [tid]);
      return { kind: "cancelled" as const, fee: t.entry_fee as number, userIds: entrants.map((e: any) => e.user_id) };
    }
    await c.query(`UPDATE tournaments SET status = 'running', started_at = now() WHERE id = $1`, [tid]);
    return { kind: "running" as const, fee: t.entry_fee as number, userIds: entrants.map((e: any) => e.user_id), words: t.words as string[] };
  }).catch(() => null);
  if (!outcome) return;

  if (outcome.kind === "cancelled") {
    clearTimers(tid);
    await refundEntrants(tid, outcome.fee, outcome.userIds);
    releaseEntrants(tid, outcome.userIds);
    for (const uid of outcome.userIds) hub.broadcastUser(uid, { type: "tournament_cancelled", tournamentId: tid, reason: "not_enough_players" });
    await broadcastUpdate(tid);
    return;
  }

  addTimer(tid, setTimeout(() => { void settleDraw(tid, "timeout"); }, RUN_TIMEOUT_MS));
  const snap = await snapshot(tid);
  for (const uid of outcome.userIds) {
    hub.broadcastUser(uid, {
      type: "tournament_start", tournamentId: tid, words: outcome.words,
      startedAt: snap?.startedAt ?? Date.now(), entryFee: outcome.fee, difficulty: snap?.difficulty,
      entrants: snap?.entrants ?? [],
    });
  }
  await broadcastUpdate(tid);
}

export async function startTournamentNow(conn: Conn, tournamentId: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  const t = tid ? (await q(`SELECT initiator_id, status FROM tournaments WHERE id = $1`, [tid])).rows[0] : null;
  if (!t) { tournamentError(conn, tid || null, "Tournament not found."); return; }
  if (t.initiator_id !== conn.userId) { tournamentError(conn, tid, "Only the initiator can start it."); return; }
  if (t.status !== "open") { tournamentError(conn, tid, "Registration is already closed."); return; }
  const n = Number((await q(`SELECT count(*)::int AS n FROM tournament_entries WHERE tournament_id = $1`, [tid])).rows[0].n);
  if (n < MIN_ENTRANTS) { tournamentError(conn, tid, `Need at least ${MIN_ENTRANTS} players to start.`); return; }
  clearTimers(tid);
  await closeRegistration(tid);
}

export async function cancelTournament(conn: Conn, tournamentId: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  const t = tid ? (await q(`SELECT initiator_id, entry_fee, status FROM tournaments WHERE id = $1`, [tid])).rows[0] : null;
  if (!t) { tournamentError(conn, tid || null, "Tournament not found."); return; }
  if (t.initiator_id !== conn.userId) { tournamentError(conn, tid, "Only the initiator can cancel it."); return; }
  if (t.status !== "open") { tournamentError(conn, tid, "This tournament already started or finished."); return; }
  const n = Number((await q(`SELECT count(*)::int AS n FROM tournament_entries WHERE tournament_id = $1`, [tid])).rows[0].n);
  if (n > 1) { tournamentError(conn, tid, "Others have joined — it can't be cancelled now."); return; }
  clearTimers(tid);
  await withTx(async (c) => {
    const locked = (await c.query(`SELECT status FROM tournaments WHERE id = $1 FOR UPDATE`, [tid])).rows[0];
    if (!locked || locked.status !== "open") throw new Error("This tournament already started or finished.");
    await c.query(`UPDATE tournaments SET status = 'cancelled', finished_at = now() WHERE id = $1`, [tid]);
  }).catch((e: any) => { tournamentError(conn, tid, e?.message ?? "Could not cancel."); throw e; }).catch(() => { return; });
  const stillOpen = (await q(`SELECT status FROM tournaments WHERE id = $1`, [tid])).rows[0]?.status === "open";
  if (stillOpen) return;
  await refundEntrants(tid, t.entry_fee, [conn.userId]);
  releaseEntrants(tid, [conn.userId]);
  hub.broadcastUser(conn.userId, { type: "tournament_cancelled", tournamentId: tid, reason: "initiator_cancelled" });
  await broadcastUpdate(tid);
}

async function settleWin(tid: string, winnerId: string, reason: "finish" | "last-standing"): Promise<boolean> {
  const settled = await withTx(async (c) => {
    const t = (await c.query(`SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`, [tid])).rows[0];
    if (!t || t.status !== "running") return null;
    const entrants = (await c.query(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1`, [tid])).rows;
    const pot = t.entry_fee * entrants.length;
    const r = await adjustLocked(c, winnerId, pot, "tournament_win", `tourney:${tid}:payout:${winnerId}`);
    await c.query(`UPDATE tournaments SET status = 'finished', winner_id = $2, finished_at = now() WHERE id = $1`, [tid, winnerId]);
    return { pot, fee: t.entry_fee as number, userIds: entrants.map((e: any) => e.user_id), result: r };
  }).catch(() => null);
  if (!settled) return false;
  clearTimers(tid);
  releaseEntrants(tid, settled.userIds);
  pushExp(winnerId, settled.result);
  const snap = await snapshot(tid);
  for (const uid of settled.userIds) {
    hub.broadcastUser(uid, {
      type: "tournament_finish", tournamentId: tid, status: "finished", reason,
      winnerId, winnerUsername: snap?.winnerUsername ?? null,
      pot: settled.pot, entryFee: settled.fee,
    });
  }
  await broadcastUpdate(tid);
  return true;
}

async function settleDraw(tid: string, reason: "timeout" | "all_forfeited"): Promise<void> {
  const settled = await withTx(async (c) => {
    const t = (await c.query(`SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`, [tid])).rows[0];
    if (!t || t.status !== "running") return null;
    const entrants = (await c.query(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1 AND NOT dnf`, [tid])).rows;
    await c.query(`UPDATE tournaments SET status = 'draw', finished_at = now() WHERE id = $1`, [tid]);
    return { fee: t.entry_fee as number, userIds: entrants.map((e: any) => e.user_id) };
  }).catch(() => null);
  if (!settled) return;
  clearTimers(tid);
  await refundEntrants(tid, settled.fee, settled.userIds);
  releaseEntrants(tid, settled.userIds);
  const all = (await q(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1`, [tid])).rows;
  for (const e of all) {
    hub.broadcastUser(e.user_id, {
      type: "tournament_finish", tournamentId: tid, status: "draw", reason,
      winnerId: null, winnerUsername: null, entryFee: settled.fee, pot: settled.fee * all.length,
    });
  }
  await broadcastUpdate(tid);
}

async function runningEntry(conn: Conn, tid: string) {
  const row = (await q(`SELECT t.status, t.words, t.entry_fee, e.progress, e.dnf, e.finished_at
    FROM tournaments t JOIN tournament_entries e ON e.tournament_id = t.id
    WHERE t.id = $1 AND e.user_id = $2`, [tid, conn.userId])).rows[0];
  if (!row || row.status !== "running" || row.dnf || row.finished_at) return null;
  return row;
}

export async function reportTournamentProgress(conn: Conn, tournamentId: unknown, completedRaw: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  if (!tid) return;
  const row = await runningEntry(conn, tid);
  if (!row) return;
  const total = Array.isArray(row.words) ? row.words.length : 0;
  const completed = Number(completedRaw);
  if (!Number.isInteger(completed) || completed < 0 || completed > total || completed < row.progress) return;
  await q(`UPDATE tournament_entries SET progress = $3 WHERE tournament_id = $1 AND user_id = $2`, [tid, conn.userId, completed]);
  const snap = await snapshot(tid);
  if (snap) for (const e of snap.entrants) {
    hub.broadcastUser(e.userId, { type: "tournament_progress", tournamentId: tid, userId: conn.userId, username: conn.username, completed, total });
  }
  await broadcastUpdate(tid);
}

export async function reportTournamentFinish(conn: Conn, tournamentId: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  if (!tid) return;
  const row = await runningEntry(conn, tid);
  if (!row) return;
  const total = Array.isArray(row.words) ? row.words.length : 0;
  if (row.progress < total) { tournamentError(conn, tid, "You haven't finished all the words yet."); return; }
  await q(`UPDATE tournament_entries SET finished_at = now() WHERE tournament_id = $1 AND user_id = $2 AND finished_at IS NULL`, [tid, conn.userId]);
  await settleWin(tid, conn.userId, "finish");
}

export async function forfeitTournament(conn: Conn, tournamentId: unknown): Promise<void> {
  const tid = typeof tournamentId === "string" ? tournamentId : "";
  if (!tid) return;
  const row = await runningEntry(conn, tid);
  if (!row) return;
  await q(`UPDATE tournament_entries SET dnf = true WHERE tournament_id = $1 AND user_id = $2`, [tid, conn.userId]);
  const remaining = (await q(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1 AND NOT dnf AND finished_at IS NULL`, [tid])).rows;
  if (remaining.length === 1) {
    if (await settleWin(tid, remaining[0].user_id, "last-standing")) return;
  } else if (remaining.length === 0) {
    await settleDraw(tid, "all_forfeited");
    return;
  }
  hub.broadcastUser(conn.userId, { type: "tournament_finish", tournamentId: tid, status: "forfeited", reason: "forfeit", winnerId: null, winnerUsername: null, entryFee: row.entry_fee, pot: 0 });
  await broadcastUpdate(tid);
}

const DNF_GRACE_MS = 30_000;

/** Cancel a pending disconnect-DNF (called when the user reconnects). */
export function cancelPendingForfeit(userId: string): void {
  const t = pendingForfeits.get(userId);
  if (t) { clearTimeout(t); pendingForfeits.delete(userId); }
}

/**
 * Disconnect mid-race counts as a DNF — but only after a grace period.
 * A deploy/restart drops every socket at once; the dying process used to
 * DNF the whole field before it exited. Now the timer almost never fires
 * in the old process, clients reconnect to the new one (which resumes the
 * race), and a reconnect cancels the pending forfeit. Explicit forfeits
 * (tournament_forfeit) still land immediately.
 */
export async function handleTournamentDisconnect(userId: string): Promise<void> {
  if (hub.byUser.get(userId)?.size) return;
  const tid = activeByUser.get(userId);
  if (!tid || pendingForfeits.has(userId)) return;
  const timer = setTimeout(() => {
    pendingForfeits.delete(userId);
    void (async () => {
      if (hub.byUser.get(userId)?.size) return;
      if (activeByUser.get(userId) !== tid) return;
      const t = (await q(`SELECT status FROM tournaments WHERE id = $1`, [tid])).rows[0];
      if (!t || t.status !== "running") return; // open-phase disconnects just hold their spot until the timer fires
      const username = (await q(`SELECT username FROM users WHERE id = $1`, [userId])).rows[0]?.username ?? "A player";
      await forfeitTournament({ userId, username } as Conn, tid);
    })();
  }, DNF_GRACE_MS);
  timer.unref?.();
  pendingForfeits.set(userId, timer);
}

/**
 * On (re)connect, re-send the race start to an entrant of a running
 * tournament so a refreshed/reconnected client re-enters the race screen
 * instead of sitting locked out while the server counts them racing.
 */
export async function resendTournamentStart(conn: Conn): Promise<void> {
  const tid = activeByUser.get(conn.userId);
  if (!tid) return;
  const row = (await q(`SELECT t.status, t.words, t.entry_fee, t.difficulty, t.started_at, e.dnf, e.finished_at
    FROM tournaments t JOIN tournament_entries e ON e.tournament_id = t.id
    WHERE t.id = $1 AND e.user_id = $2`, [tid, conn.userId])).rows[0];
  if (!row || row.status !== "running" || row.dnf || row.finished_at) return;
  const snap = await snapshot(tid);
  hub.send(conn, {
    type: "tournament_start", tournamentId: tid, words: row.words,
    startedAt: toMs(row.started_at) ?? Date.now(), entryFee: row.entry_fee,
    difficulty: row.difficulty, entrants: snap?.entrants ?? [],
  });
}

/** Re-arm timers / settle leftovers after a restart. Called once at boot. */
export async function resumeTournaments(): Promise<void> {
  const rows = (await q(`SELECT id, status, join_ends_at, started_at FROM tournaments WHERE status IN ('open','running')`)).rows;
  for (const t of rows) {
    if (t.status === "running") {
      // The restart dropped every socket; the old process (or flapping
      // reconnects mid-deploy) may have DNF'd entrants who never actually
      // quit. Void restart-caused DNFs/finishes — progress is kept, the
      // race resumes, and if the race window already expired settleDraw
      // below refunds everyone instead of stranding their fees.
      await q(`UPDATE tournament_entries SET dnf = false, finished_at = NULL
               WHERE tournament_id = $1 AND (dnf OR finished_at IS NOT NULL)`, [t.id]).catch(() => {});
    }
    const entries = (await q(`SELECT user_id FROM tournament_entries WHERE tournament_id = $1`, [t.id])).rows;
    for (const e of entries) activeByUser.set(e.user_id, t.id);
    if (t.status === "open") {
      const wait = new Date(t.join_ends_at).getTime() - Date.now();
      if (wait <= 0) void closeRegistration(t.id);
      else addTimer(t.id, setTimeout(() => { void closeRegistration(t.id); }, wait));
    } else {
      const left = RUN_TIMEOUT_MS - (Date.now() - new Date(t.started_at).getTime());
      if (left <= 0) void settleDraw(t.id, "timeout");
      else addTimer(t.id, setTimeout(() => { void settleDraw(t.id, "timeout"); }, left));
    }
  }
}

export async function getTournamentSnapshot(tid: string) {
  return snapshot(tid);
}
