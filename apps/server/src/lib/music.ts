import { q } from "./db.js";
import { hub } from "./hub.js";

export interface QueueItem { id: string; channel_id: string; title: string; artist: string; duration_sec: number; source: string; source_ref: string; thumb_key: string | null; requested_by: string; requester?: string; position: number; status: string; started_at: string | null; start_offset_sec: number }

export async function getQueue(channelId: string, withRequester = true) {
  const { rows } = await q<QueueItem>(
    `SELECT m.*, u.username AS requester FROM music_queue m JOIN users u ON u.id=m.requested_by
     WHERE m.channel_id=$1 AND m.status IN ('queued','playing') ORDER BY m.position ASC, m.created_at ASC`, [channelId]);
  return withRequester ? rows : rows;
}
export async function getPlaying(channelId: string): Promise<QueueItem | null> {
  const { rows } = await q<QueueItem>(
    `SELECT m.*, u.username AS requester FROM music_queue m JOIN users u ON u.id=m.requested_by
     WHERE m.channel_id=$1 AND m.status='playing' ORDER BY m.started_at DESC LIMIT 1`, [channelId]);
  return rows[0] ?? null;
}
/** Server-clock-sync payload: clients compute position as (now - started_at)/1000 + offset. */
export function playbackState(item: QueueItem | null, queue: QueueItem[]) {
  return {
    nowPlaying: item ? { ...item, serverNow: new Date().toISOString(), startedAt: item.started_at, positionSec: item.started_at ? Math.max(0, (Date.now() - new Date(item.started_at).getTime()) / 1000 + (item.start_offset_sec ?? 0)) : Math.max(0, item.start_offset_sec ?? 0) } : null,
    queue,
    poll: item ? pollSnapshot(item.channel_id, item.id) : null,
  };
}
export function broadcastMusic(channelId: string) {
  Promise.all([getPlaying(channelId), getQueue(channelId)]).then(([now, queue]) =>
    hub.broadcastChannel(channelId, { type: "music", channelId, ...playbackState(now, queue) })).catch(() => {});
}
export async function startNext(channelId: string): Promise<QueueItem | null> {
  const { rows } = await q<QueueItem>(
    `SELECT m.*, u.username AS requester FROM music_queue m JOIN users u ON u.id=m.requested_by
     WHERE m.channel_id=$1 AND m.status='queued' ORDER BY m.position ASC, m.created_at ASC LIMIT 1`, [channelId]);
  const next = rows[0]; if (!next) return null;
  await q(`UPDATE music_queue SET status='playing', started_at=now(), start_offset_sec=0 WHERE id=$1`, [next.id]);
  return { ...next, status: "playing", started_at: new Date().toISOString() };
}
export async function advanceIfEnded(channelId: string) {
  const now = await getPlaying(channelId);
  if (!now) return;
  // No pause anymore: music only plays. A playing row with started_at=NULL
  // is a legacy room-pause from before that was removed — resume it in
  // place (start_offset_sec already holds the position at pause time).
  if (!now.started_at) {
    await q(`UPDATE music_queue SET started_at=now() WHERE id=$1`, [now.id]);
    broadcastMusic(channelId);
    return;
  }
  if (!now.duration_sec) return;
  const elapsed = (Date.now() - new Date(now.started_at).getTime()) / 1000 + (now.start_offset_sec ?? 0);
  if (elapsed >= now.duration_sec) {
    if (activePolls.get(channelId)?.queueId === now.id) cancelPoll(channelId);
    await q(`UPDATE music_queue SET status='played' WHERE id=$1`, [now.id]);
    await q(`INSERT INTO music_history(queue_id,channel_id,title) VALUES($1,$2,$3)`, [now.id, channelId, now.title]).catch(() => {});
    await startNext(channelId);
    broadcastMusic(channelId);
  }
}
// ---- Skip vote: skipping a song requires a 30s poll (skip vs retain, most votes cast wins, tie keeps the song). ----
export type PollChoice = "skip" | "retain";
export const POLL_DURATION_MS = 30_000;
interface SkipPollState { queueId: string; title: string; requestedBy: string; initiatedBy: string; initiatorName: string; startedAtMs: number; endsAtMs: number; votes: Map<string, PollChoice> }
const activePolls = new Map<string, SkipPollState>();
const pollTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function pollSnapshot(channelId: string, playingId?: string | null) {
  const pl = activePolls.get(channelId);
  if (!pl) return null;
  if (playingId && pl.queueId !== playingId) return null;
  if (Date.now() >= pl.endsAtMs) return null; // conclusion timer fires within ~100ms and broadcasts the outcome
  const votes: Record<string, PollChoice> = Object.fromEntries(pl.votes);
  return {
    queueId: pl.queueId, title: pl.title, requestedBy: pl.requestedBy,
    initiatedBy: pl.initiatedBy, initiatorName: pl.initiatorName,
    startedAt: new Date(pl.startedAtMs).toISOString(), endsAt: new Date(pl.endsAtMs).toISOString(),
    durationSec: POLL_DURATION_MS / 1000,
    skipVotes: [...pl.votes.values()].filter((v) => v === "skip").length,
    retainVotes: [...pl.votes.values()].filter((v) => v === "retain").length,
    votes,
  };
}
export function cancelPoll(channelId: string) {
  const t = pollTimers.get(channelId);
  if (t) clearTimeout(t);
  pollTimers.delete(channelId);
  activePolls.delete(channelId);
}
export function startSkipPoll(channelId: string, item: QueueItem, user: { id: string; username: string }) {
  cancelPoll(channelId); // drop any stale poll (e.g. for a track that already ended)
  const now = Date.now();
  activePolls.set(channelId, {
    queueId: item.id, title: item.title, requestedBy: item.requester ?? "someone",
    initiatedBy: user.id, initiatorName: user.username,
    startedAtMs: now, endsAtMs: now + POLL_DURATION_MS, votes: new Map(),
  });
  const timer = setTimeout(() => { concludeSkipPoll(channelId).catch(() => {}); }, POLL_DURATION_MS + 100);
  timer.unref?.();
  pollTimers.set(channelId, timer);
  return pollSnapshot(channelId, item.id);
}
export function castVote(channelId: string, userId: string, choice: PollChoice) {
  const pl = activePolls.get(channelId);
  if (!pl || Date.now() >= pl.endsAtMs) return null;
  pl.votes.set(userId, choice); // one vote per user; voting again changes it until the poll ends
  return pollSnapshot(channelId, pl.queueId);
}
export async function concludeSkipPoll(channelId: string) {
  const pl = activePolls.get(channelId);
  if (!pl) return;
  cancelPoll(channelId);
  const skip = [...pl.votes.values()].filter((v) => v === "skip").length;
  const retain = [...pl.votes.values()].filter((v) => v === "retain").length;
  const now = await getPlaying(channelId);
  if (now && now.id === pl.queueId && skip > retain) {
    await q(`UPDATE music_queue SET status='skipped' WHERE id=$1`, [pl.queueId]);
    await startNext(channelId);
    broadcastMusic(channelId);
    hub.broadcastChannel(channelId, { type: "notify", kind: "music_skip", channelId, userId: pl.initiatedBy, username: pl.initiatorName, text: `Skip vote passed (${skip}–${retain}) — "${pl.title}" skipped` });
  } else {
    broadcastMusic(channelId); // retain (or tie / track already changed): song stays, poll disappears
  }
}
export async function expirePollIfEnded(channelId: string) {
  const pl = activePolls.get(channelId);
  if (pl && Date.now() >= pl.endsAtMs) await concludeSkipPoll(channelId);
}

// Periodic advancer
setInterval(() => { for (const ch of ["class_d","class_c","class_b","class_a","class_s"]) advanceIfEnded(ch).catch(() => {}); }, 5000).unref?.();
