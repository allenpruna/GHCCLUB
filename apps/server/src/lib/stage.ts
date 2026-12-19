import { q } from "./db.js";
import { hub } from "./hub.js";

export interface StageItem {
  id: string; channel_id: string; title: string; source: string; source_ref: string; thumb_url: string | null;
  duration_sec: number; requested_by: string; requester?: string; position: number; status: string;
  started_at: string | null; start_offset_sec: number; created_at: string;
}

export async function getQueue(channelId: string, withRequester = true) {
  const { rows } = await q<StageItem>(
    `SELECT s.*, u.username AS requester FROM stage_queue s JOIN users u ON u.id=s.requested_by
     WHERE s.channel_id=$1 AND s.status IN ('queued','playing') ORDER BY s.position ASC, s.created_at ASC`, [channelId]);
  return withRequester ? rows : rows;
}
export async function getPlaying(channelId: string): Promise<StageItem | null> {
  const { rows } = await q<StageItem>(
    `SELECT s.*, u.username AS requester FROM stage_queue s JOIN users u ON u.id=s.requested_by
     WHERE s.channel_id=$1 AND s.status='playing' ORDER BY s.started_at DESC LIMIT 1`, [channelId]);
  return rows[0] ?? null;
}
/** Server-clock-sync payload: clients compute position as (now - started_at)/1000 + offset. */
export function playbackState(item: StageItem | null, queue: StageItem[]) {
  return {
    nowPlaying: item ? {
      ...item, serverNow: new Date().toISOString(), startedAt: item.started_at,
      positionSec: item.started_at ? Math.max(0, (Date.now() - new Date(item.started_at).getTime()) / 1000 + (item.start_offset_sec ?? 0)) : Math.max(0, item.start_offset_sec ?? 0)
    } : null,
    queue,
  };
}
export function broadcastStage(channelId: string) {
  advanceIfEnded(channelId).catch(() => {});
  Promise.all([getPlaying(channelId), getQueue(channelId)]).then(([now, queue]) =>
    hub.broadcastChannel(channelId, { type: "stage", channelId, ...playbackState(now, queue) })).catch(() => {});
}
/** If the playing video has passed its duration, mark it played and start the next. */
export async function advanceIfEnded(channelId: string) {
  const now = await getPlaying(channelId);
  if (!now || !now.started_at || !now.duration_sec) return;
  const elapsed = (Date.now() - new Date(now.started_at).getTime()) / 1000 + (now.start_offset_sec ?? 0);
  if (elapsed >= now.duration_sec) {
    await q(`UPDATE stage_queue SET status='played' WHERE id=$1`, [now.id]);
    await q(`INSERT INTO stage_history(queue_id,channel_id,title) VALUES($1,$2,$3)`, [now.id, channelId, now.title]).catch(() => {});
    await startNext(channelId);
  }
}
/** Deduct EXP from a user. Returns remaining exp, or null if insufficient. */
export async function deductExp(userId: string, amount: number): Promise<number | null> {
  const { rows } = await q<{ exp: number }>(
    `UPDATE users SET exp = GREATEST(exp - $2, 0), updated_at = now() WHERE id = $1 AND exp >= $2 RETURNING exp`,
    [userId, amount]);
  return rows[0]?.exp ?? null;
}
export async function addToQueue(channelId: string, title: string, source: string, sourceRef: string, thumbUrl: string | null, durationSec: number, requestedBy: string) {
  const pos = (await q<{ n: number }>(`SELECT coalesce(max(position),0)+1 AS n FROM stage_queue WHERE channel_id=$1`, [channelId])).rows[0].n;
  const { rows } = await q<StageItem>(
    `INSERT INTO stage_queue(channel_id,title,source,source_ref,thumb_url,duration_sec,requested_by,position,status)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued')
     RETURNING id, title, source, source_ref, thumb_url, duration_sec, requested_by, position, status, started_at, start_offset_sec, created_at`,
    [channelId, title, source, sourceRef, thumbUrl ?? null, durationSec, requestedBy, pos]);
  // Auto-start playback if nothing is currently playing
  const playing = await getPlaying(channelId);
  if (!playing || !playing.started_at) {
    await startNext(channelId);
  }
  await broadcastStage(channelId);
  return rows[0];
}
export async function startNext(channelId: string): Promise<StageItem | null> {
  const { rows } = await q<StageItem>(
    `SELECT s.*, u.username AS requester FROM stage_queue s JOIN users u ON u.id=s.requested_by
     WHERE s.channel_id=$1 AND s.status='queued' ORDER BY s.position ASC, s.created_at ASC LIMIT 1`, [channelId]);
  const next = rows[0]; if (!next) return null;
  await q(`UPDATE stage_queue SET status='playing', started_at=now(), start_offset_sec=0 WHERE id=$1`, [next.id]);
  return { ...next, status: "playing", started_at: new Date().toISOString() };
}
/** Control the stage: play | pause | skip | seek. Staff (or requester) may control. */
export async function controlStage(channelId: string, action: string, userId: string, seekSec?: number, costExp = false) {
  const now = await getPlaying(channelId);
  if (action === "play") {
    if (now && now.started_at) return now; // already playing
    if (costExp) {
      const remaining = await deductExp(userId, 50);
      if (remaining === null) throw new Error("Not enough EXP to play (50 required)");
    }
    if (now && !now.started_at) {
      // resume in place
      await q(`UPDATE stage_queue SET started_at=now() WHERE id=$1`, [now.id]);
      await broadcastStage(channelId);
      return { ...now, started_at: new Date().toISOString() };
    }
    return startNext(channelId);
  }
  if (action === "pause") {
    if (!now || !now.started_at) return now;
    const offset = (Date.now() - new Date(now.started_at).getTime()) / 1000 + (now.start_offset_sec ?? 0);
    await q(`UPDATE stage_queue SET started_at=NULL, start_offset_sec=$2 WHERE id=$1`, [now.id, Math.max(0, offset)]);
    await broadcastStage(channelId);
    return { ...now, started_at: null, start_offset_sec: Math.max(0, offset) };
  }
  if (action === "skip") {
    if (now) {
      await q(`UPDATE stage_queue SET status='played' WHERE id=$1`, [now.id]);
      await q(`INSERT INTO stage_history(queue_id,channel_id,title) VALUES($1,$2,$3)`, [now.id, channelId, now.title]).catch(() => {});
    }
    return startNext(channelId);
  }
  if (action === "seek" && now && now.started_at && seekSec !== undefined) {
    await q(`UPDATE stage_queue SET start_offset_sec=$2 WHERE id=$1`, [now.id, Math.max(0, seekSec)]);
    await broadcastStage(channelId);
    return { ...now, start_offset_sec: Math.max(0, seekSec) };
  }
  return now;
}
