import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import { z } from "zod";
import { q } from "../lib/db.js";
import { requireAuth, currentUser, isStaff, getUserFromRequest } from "../lib/auth.js";
import { config, classForExp } from "../lib/config.js";
import { hub } from "../lib/hub.js";
import { uploadPath, thumbPath, saveBuffer, sniff } from "../lib/storage.js";
import * as music from "../lib/music.js";
import * as stage from "../lib/stage.js";
import { channelGuard } from "./messages.js";

function safeKey(k: string) { return /^[A-Za-z0-9._-]+$/.test(k) && !k.includes(".."); }

/** Extract an 11-char video id from watch/shorts/live/embed/youtu.be URLs (official embed playback). */
export function youtubeId(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else { const seg = url.pathname.split("/").filter(Boolean); if (["shorts", "live", "embed", "v"].includes(seg[0] ?? "")) id = seg[1] ?? null; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/** Official oEmbed lookup for title/channel — fixed host built from the validated id, never user input. */
async function youtubeMeta(videoId: string): Promise<{ title: string; artist: string } | null> {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const j: any = await r.json();
    if (typeof j?.title !== "string" || !j.title) return null;
    return { title: j.title.slice(0, 120), artist: typeof j.author_name === "string" ? j.author_name.slice(0, 120) : "" };
  } catch { return null; }
}

export async function fileRoutes(app: FastifyInstance) {
  // Profile pictures (square WebP in the upload dir via /api/me/avatar).
  app.get("/api/avatars/:key", { preHandler: requireAuth }, async (req, reply) => {
    const key = (req.params as any).key as string;
    if (!safeKey(key)) return reply.code(400).send({ error: "Bad key" });
    const row = (await q(`SELECT avatar_data FROM users WHERE avatar_key=$1`, [key])).rows[0];
    if (row?.avatar_data) {
      return reply.header("Content-Type", "image/webp").header("Cache-Control", "private, max-age=86400").send(row.avatar_data);
    }
    const p = uploadPath(key);
    if (!fs.existsSync(p)) return reply.code(404).send({ error: "Not found" });
    reply.header("Content-Type", "image/webp").header("Cache-Control", "private, max-age=86400");
    return reply.send(fs.createReadStream(p));
  });

  // Profile cover images (wide WebP stored in DB).
  app.get("/api/covers/:key", { preHandler: requireAuth }, async (req, reply) => {
    const key = (req.params as any).key as string;
    if (!safeKey(key)) return reply.code(400).send({ error: "Bad key" });
    const row = (await q(`SELECT cover_image_data FROM users WHERE cover_image_key=$1`, [key])).rows[0];
    if (row?.cover_image_data) {
      return reply.header("Content-Type", "image/webp").header("Cache-Control", "private, max-age=86400").send(row.cover_image_data);
    }
    return reply.code(404).send({ error: "Not found" });
  });
  app.get("/api/files/:key", { preHandler: requireAuth }, async (req, reply) => {
    const key = (req.params as any).key as string;
    if (!safeKey(key)) return reply.code(400).send({ error: "Bad key" });
    const att = (await q(`SELECT mime_type,filename FROM message_attachments WHERE storage_key=$1 OR thumb_key=$1`, [key])).rows[0];
    const p = key.startsWith("thumb_") ? thumbPath(key) : uploadPath(key);
    if (!att || !fs.existsSync(p)) return reply.code(404).send({ error: "Not found" });
    const mime = key.startsWith("thumb_") ? "image/webp" : att.mime_type;
    reply.header("Content-Type", mime).header("Content-Disposition", `inline; filename="${encodeURIComponent(att.filename)}"`)
      .header("Cache-Control", "private, max-age=3600");
    return reply.send(fs.createReadStream(p));
  });
  app.get("/api/files/thumb/:key", { preHandler: requireAuth }, async (req, reply) => {
    const key = (req.params as any).key as string;
    if (!safeKey(key)) return reply.code(400).send({ error: "Bad key" });
    const p = thumbPath(key);
    if (!fs.existsSync(p)) return reply.code(404).send({ error: "Not found" });
    reply.header("Content-Type", "image/webp").header("Cache-Control", "private, max-age=86400");
    return reply.send(fs.createReadStream(p));
  });

  // Presence directory: every user with live online/active flags (hub is source of truth, DB enriches).
  app.get("/api/users", { preHandler: requireAuth }, async (req) => {
    const u = currentUser(req);
    const { rows } = await q(`SELECT id,username,role,exp,level,last_seen_at,avatar_key,bio,cover_image_key,social_links FROM users ORDER BY username`);
    const online = new Set([...hub.conns.values()].map((c) => c.userId));
    const inVoiceByUser = new Map<string, string>();
    for (const c of hub.conns.values()) if (c.voiceChannel) inVoiceByUser.set(c.userId, c.voiceChannel);
    return { users: rows.map((r: any) => ({ ...r, avatarUrl: r.avatar_key ? `/api/avatars/${r.avatar_key}` : null, coverImage: r.cover_image_key ? `/api/covers/${r.cover_image_key}` : null, bio: r.bio ?? null, socialLinks: r.social_links ?? {}, online: online.has(r.id), voiceChannel: inVoiceByUser.get(r.id) ?? null, isMe: r.id === u.id, class: classForExp(r.exp ?? 0) })) };
  });

  // Game EXP is watched via the experience ledger: every game settlement
  // (duel/tournament/color game wagers, entries, payouts, losses, refunds)
  // writes a signed row there. Creator (superuser) excluded, top 10.
  const GAME_REASONS = `('duel_wager','duel_win','duel_refund',
                         'tournament_entry','tournament_win','tournament_refund',
                         'color_game_win','color_game_loss','color_game_refund')`;

  // Top Gamblers: biggest NET exp gained through games (wins minus losses).
  async function gameLeaderboard() {
    const { rows } = await q(`
      SELECT u.id, u.username, u.avatar_key, u.exp,
             COALESCE(SUM(t.amount), 0)::bigint AS game_exp,
             COUNT(*)::int AS game_events
      FROM experience_transactions t
      JOIN users u ON u.id = t.user_id
      WHERE u.role <> 'creator' AND t.reason IN ${GAME_REASONS}
      GROUP BY u.id, u.username, u.avatar_key, u.exp
      HAVING SUM(t.amount) > 0
      ORDER BY game_exp DESC, u.username ASC
      LIMIT 10`);
    const online = new Set([...hub.conns.values()].map((c) => c.userId));
    return { players: rows.map((r: any) => ({
      id: r.id, username: r.username,
      avatarUrl: r.avatar_key ? `/api/avatars/${r.avatar_key}` : null,
      class: classForExp(r.exp ?? 0),
      gameExp: Number(r.game_exp), gameEvents: Number(r.game_events),
      online: online.has(r.id),
    })) };
  }
  app.get("/api/leaderboard/gamblers", { preHandler: requireAuth }, async () => gameLeaderboard());

  // Losers Hall: biggest GROSS exp lost through games — every losing event's
  // net loss summed, wins never cancel them. Events are grouped by the id
  // embedded in dedupe_key (duel:{id}:…, tourney:{id}:…, color_game:{id}:r{round}:…),
  // so a lost duel/tournament counts its wager/fee once, and each losing
  // color round counts separately. Returned as negative gameExp for display.
  app.get("/api/leaderboard/losers", { preHandler: requireAuth }, async () => {
    const { rows } = await q(`
      WITH events AS (
        SELECT t.user_id,
               CASE WHEN t.dedupe_key LIKE 'color_game:%' THEN t.dedupe_key
                    ELSE split_part(t.dedupe_key, ':', 1) || ':' || split_part(t.dedupe_key, ':', 2) END AS event_key,
               SUM(t.amount) AS net
        FROM experience_transactions t
        WHERE t.reason IN ${GAME_REASONS}
        GROUP BY t.user_id, event_key
      ), losses AS (
        SELECT user_id, SUM(-net)::bigint AS total_loss, COUNT(*)::int AS losing_events
        FROM events WHERE net < 0 GROUP BY user_id
      )
      SELECT u.id, u.username, u.avatar_key, u.exp, l.total_loss, l.losing_events
      FROM losses l
      JOIN users u ON u.id = l.user_id
      WHERE u.role <> 'creator'
      ORDER BY l.total_loss DESC, u.username ASC
      LIMIT 10`);
    const online = new Set([...hub.conns.values()].map((c) => c.userId));
    return { players: rows.map((r: any) => ({
      id: r.id, username: r.username,
      avatarUrl: r.avatar_key ? `/api/avatars/${r.avatar_key}` : null,
      class: classForExp(r.exp ?? 0),
      gameExp: -Number(r.total_loss), gameEvents: Number(r.losing_events),
      online: online.has(r.id),
    })) };
  });
}

export async function musicRoutes(app: FastifyInstance) {
  app.get("/api/channels/:id/music", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    await music.advanceIfEnded(id).catch(() => {});
    await music.expirePollIfEnded(id).catch(() => {});
    const [now, queue] = await Promise.all([music.getPlaying(id), music.getQueue(id)]);
    return music.playbackState(now, queue);
  });

  app.get("/api/channels/:id/music/search", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    const query = String(((req.query as any).q as string) ?? "").trim();
    // Search the channel's uploaded audio library (no DRM-bypassing scraping).
    const lib = await q(`SELECT a.id AS attachment_id,a.filename,a.storage_key,a.mime_type,m.created_at,u.username AS uploader
      FROM message_attachments a JOIN messages m ON m.id=a.message_id JOIN users u ON u.id=m.user_id
      WHERE m.channel_id=$1 AND a.kind='audio' AND ($2='' OR a.filename ILIKE '%'||$2||'%') ORDER BY m.created_at DESC LIMIT 20`, [id, query]);
    return { results: lib.rows.map((r: any) => ({ attachmentId: r.attachment_id, title: r.filename.replace(/\.[^.]+$/, ""), artist: r.uploader, sourceRef: r.storage_key })) };
  });

  // Add to queue: JSON {attachmentId} | {url,title,artist} OR multipart audio file.
  app.post("/api/channels/:id/music", { preHandler: requireAuth }, async (req, reply) => {
    const { id: channelId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    let title = "", artist = "", durationSec = 0, source = "upload", sourceRef = "", thumbKey: string | null = null;
    if (req.isMultipart()) {
      for await (const part of req.parts()) {
        if (part.type === "file") {
          const buf = await part.toBuffer();
          if (buf.length > config.maxUploadBytes) return reply.code(413).send({ error: "Audio file too large" });
          const s = sniff(buf);
          if (!s || s.kind !== "audio") return reply.code(415).send({ error: "Only audio files can be queued" });
          const saved = await saveBuffer(buf, s.ext);
          sourceRef = saved.key; title = part.filename.replace(/\.[^.]+$/, "").slice(0, 120);
        } else if (part.fieldname === "title") title = String((part as any).value ?? "").slice(0, 120);
        else if (part.fieldname === "artist") artist = String((part as any).value ?? "").slice(0, 120);
        else if (part.fieldname === "durationSec") durationSec = Math.max(0, parseInt(String((part as any).value ?? "0"), 10) || 0);
      }
      if (!sourceRef) return reply.code(400).send({ error: "Audio file required" });
    } else {
      const b = z.object({ attachmentId: z.string().uuid().optional(), url: z.string().url().optional(),
        title: z.string().trim().min(1).max(120), artist: z.string().max(120).optional().default(""), durationSec: z.number().int().min(0).max(36000).optional().default(0) }).safeParse(req.body ?? {});
      if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message ?? "Invalid track" });
      title = b.data.title; artist = b.data.artist; durationSec = b.data.durationSec;
      if (b.data.attachmentId) {
        const att = (await q(`SELECT * FROM message_attachments a JOIN messages m ON m.id=a.message_id WHERE a.id=$1 AND m.channel_id=$2 AND a.kind='audio'`, [b.data.attachmentId, channelId])).rows[0];
        if (!att) return reply.code(404).send({ error: "Audio attachment not found in this channel" });
        sourceRef = att.storage_key; source = "upload";
      } else if (b.data.url) {
        const ytId = youtubeId(b.data.url);
        if (ytId) {
          // YouTube: store the video id; clients play it via the official IFrame embed (no audio extraction).
          // Duration is reported back by the playing client once the embed loads (see /duration below).
          sourceRef = ytId; source = "youtube";
          const meta = await youtubeMeta(ytId);
          if (meta) { title = meta.title; artist = meta.artist; }
        } else {
          const url = new URL(b.data.url);
          // SSRF guard: https only, public host, audio-ish path.
          if (url.protocol !== "https:" || /localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\./.test(url.hostname))
            return reply.code(400).send({ error: "Only public https audio URLs are allowed" });
          if (!/\.(mp3|ogg|wav|m4a)(\?|$)/i.test(url.pathname) && !/audio/i.test(url.pathname)) return reply.code(400).send({ error: "URL must point to a direct audio file or a YouTube link" });
          sourceRef = url.toString(); source = "url";
        }
      } else return reply.code(400).send({ error: "Provide an audio file, attachmentId, or url" });
    }
    const pos = (await q<{ n: number }>(`SELECT coalesce(max(position),0)+1 AS n FROM music_queue WHERE channel_id=$1`, [channelId])).rows[0].n;
    const item = (await q(`INSERT INTO music_queue(channel_id,title,artist,duration_sec,source,source_ref,thumb_key,requested_by,position)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [channelId, title, artist, durationSec, source, sourceRef, thumbKey, u.id, pos])).rows[0];
    hub.broadcastChannel(channelId, { type: "notify", kind: "music_add", channelId, userId: u.id, username: u.username, text: `${u.username} queued "${title}"` });
    // Auto-start if idle.
    const playing = await music.getPlaying(channelId);
    if (!playing) { await music.startNext(channelId); }
    music.broadcastMusic(channelId);
    return reply.code(201).send({ item });
  });

  // Music stream for any authenticated user (owner override: audible to everyone, voice or not).
  // Channel access is enforced at queue/read endpoints; stream itself requires login.
  app.get("/api/music/stream/:queueId", async (req, reply) => {
    const u = await getUserFromRequest(req);
    if (!u) return reply.code(401).send({ error: "Not authenticated" });
    const item = (await q(`SELECT * FROM music_queue WHERE id=$1`, [(req.params as any).queueId])).rows[0];
    if (!item) return reply.code(404).send({ error: "Not found" });
    if (item.source === "youtube") return reply.send({ videoId: item.source_ref, url: `https://www.youtube.com/watch?v=${item.source_ref}` });
    if (item.source === "url") return reply.send({ url: item.source_ref }); // client fetches directly (voice-only UI gate)
    const p = uploadPath(item.source_ref);
    if (!fs.existsSync(p)) return reply.code(404).send({ error: "Audio missing" });
    const stat = fs.statSync(p);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      if (m) {
        const start = parseInt(m[1], 10), end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
        reply.code(206).header("Content-Range", `bytes ${start}-${end}/${stat.size}`).header("Accept-Ranges", "bytes")
          .header("Content-Length", String(end - start + 1)).header("Content-Type", "audio/mpeg");
        return reply.send(fs.createReadStream(p, { start, end }));
      }
    }
    reply.header("Content-Type", "audio/mpeg").header("Accept-Ranges", "bytes").header("Content-Length", String(stat.size));
    return reply.send(fs.createReadStream(p));
  });

  // Removing individual queued tracks is disabled: the playing track ends
  // via the skip vote, and staff can still clear the whole queue (/clear).
  app.post("/api/channels/:id/music/:qid/remove", { preHandler: requireAuth }, async (_req: any, reply: any) =>
    reply.code(410).send({ error: "Removing queued songs is disabled — use “Vote to skip” for the playing track" }));

  // A client playing a YouTube embed reports its real duration so progress/auto-advance work for everyone.
  app.post("/api/channels/:id/music/:qid/duration", { preHandler: requireAuth }, async (req, reply) => {
    const { id, qid } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    const b = z.object({ durationSec: z.number().int().min(1).max(36000) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Invalid duration" });
    const item = (await q(`SELECT * FROM music_queue WHERE id=$1 AND channel_id=$2`, [qid, id])).rows[0];
    if (!item) return reply.code(404).send({ error: "Not found" });
    if (item.status !== "playing" && item.status !== "queued") return reply.code(400).send({ error: "Track is over" });
    if (Math.abs((item.duration_sec ?? 0) - b.data.durationSec) <= 1) return { ok: true };
    await q(`UPDATE music_queue SET duration_sec=$3 WHERE id=$1 AND channel_id=$2`, [qid, id, b.data.durationSec]);
    music.broadcastMusic(id); return { ok: true };
  });

  // Skip votes: anyone in the channel can start one; it runs 30s and the option with more votes wins (tie = retain).
  app.post("/api/channels/:id/music/vote/start", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any; const u = currentUser(req);
    if (!(await channelGuard(req, reply, id))) return;
    await music.expirePollIfEnded(id).catch(() => {});
    const playing = await music.getPlaying(id);
    if (!playing) return reply.code(404).send({ error: "Nothing playing" });
    const existing = music.pollSnapshot(id, playing.id);
    if (existing) return reply.code(409).send({ error: "A skip vote is already in progress", poll: existing });
    const poll = music.startSkipPoll(id, playing, u);
    hub.broadcastChannel(id, { type: "notify", kind: "music_vote", channelId: id, userId: u.id, username: u.username, text: `${u.username} started a 30s vote to skip "${playing.title}"` });
    music.broadcastMusic(id);
    return reply.code(201).send({ poll });
  });

  app.post("/api/channels/:id/music/vote", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any; const u = currentUser(req);
    if (!(await channelGuard(req, reply, id))) return;
    const b = z.object({ choice: z.enum(["skip", "retain"]) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Choice must be skip or retain" });
    await music.expirePollIfEnded(id).catch(() => {});
    const playing = await music.getPlaying(id);
    if (!playing || !music.pollSnapshot(id, playing.id)) return reply.code(409).send({ error: "No active vote on the current song" });
    const poll = music.castVote(id, u.id, b.data.choice);
    if (!poll) return reply.code(409).send({ error: "No active vote on the current song" });
    music.broadcastMusic(id);
    return { poll };
  });

  // Direct skip is disabled: skipping requires a vote (see /vote/start). Vote conclusion advances tracks internally.
  app.post("/api/channels/:id/music/skip", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    return reply.code(403).send({ error: "Skipping requires a vote — use “Vote to skip” in Now Playing" });
  });

  // Pause is disabled by design: the now-playing track only plays (volume
  // is a per-client/browser control and never reaches the server). Legacy
  // room-paused rows are auto-resumed by music.advanceIfEnded.
  const pauseDisabled = async (_req: any, reply: any) =>
    reply.code(410).send({ error: "Pausing is disabled — the music only plays. Use the volume slider for your own volume." });
  app.post("/api/channels/:id/music/pause", { preHandler: requireAuth }, pauseDisabled);
  app.post("/api/channels/:id/music/resume", { preHandler: requireAuth }, pauseDisabled);
  app.post("/api/channels/:id/music/clear", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any; const u = currentUser(req);
    if (!isStaff(u)) return reply.code(403).send({ error: "Staff only" });
    await q(`UPDATE music_queue SET status='removed' WHERE channel_id=$1 AND status='queued'`, [id]);
    music.broadcastMusic(id); return { ok: true };
  });
}

export async function stageRoutes(app: FastifyInstance) {
  app.get("/api/channels/:id/stage", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    const [now, queue] = await Promise.all([stage.getPlaying(id), stage.getQueue(id)]);
    return stage.playbackState(now, queue);
  });

  app.post("/api/channels/:id/stage", { preHandler: requireAuth }, async (req, reply) => {
    const { id: channelId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    const b = z.object({ title: z.string().min(1), source: z.enum(["youtube","direct","facebook","twitch"]), source_ref: z.string().min(1), thumb_url: z.string().optional().nullable(), duration_sec: z.number().min(0).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Invalid stage item" });
    const remaining = await stage.deductExp(u.id, 50);
    if (remaining === null) return reply.code(403).send({ error: "Not enough EXP to queue (50 required)" });
    const item = await stage.addToQueue(channelId, b.data.title, b.data.source, b.data.source_ref, b.data.thumb_url ?? null, b.data.duration_sec ?? 0, u.id);
    return { item };
  });

  app.post("/api/channels/:id/stage/control", { preHandler: requireAuth }, async (req, reply) => {
    const { id: channelId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    const b = z.object({ action: z.enum(["play","pause","skip","seek"]), seek_sec: z.number().min(0).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Invalid control" });
    const now = await stage.controlStage(channelId, b.data.action, u.id, b.data.seek_sec, b.data.action === "play");
    return { now };
  });

  app.post("/api/channels/:id/stage/advance", { preHandler: requireAuth }, async (req, reply) => {
    const { id: channelId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    await stage.advanceIfEnded(channelId);
    const next = await stage.startNext(channelId);
    await stage.broadcastStage(channelId);
    return { next };
  });

  app.delete("/api/channels/:id/stage/:queueId", { preHandler: requireAuth }, async (req, reply) => {
    const { id: channelId, queueId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    const item = (await q(`SELECT * FROM stage_queue WHERE id=$1 AND channel_id=$2`, [queueId, channelId])).rows[0];
    if (!item) return reply.code(404).send({ error: "Not in stage queue" });
    const remaining = await stage.deductExp(u.id, 100);
    if (remaining === null) return reply.code(403).send({ error: "Not enough EXP to remove (100 required)" });
    await q(`UPDATE stage_queue SET status='removed' WHERE id=$1 AND channel_id=$2`, [queueId, channelId]);
    stage.broadcastStage(channelId); return { ok: true };
  });
}
