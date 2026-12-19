import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { q, withTx } from "../lib/db.js";
import { requireAuth, currentUser } from "../lib/auth.js";
import { config, classForExp } from "../lib/config.js";
import { awardExp, normalizeContent, userHasChannel, rewards } from "../lib/exp.js";
import { saveBuffer, sniff } from "../lib/storage.js";
import { hub } from "../lib/hub.js";
import { createInviteByUserId } from "../lib/duel.js";

const PAGE = 20;
const buckets = new Map<string, number[]>();
function rateOk(userId: string): boolean {
  const now = Date.now(); const arr = (buckets.get(userId) ?? []).filter((t) => now - t < 10_000);
  if (arr.length >= 12) { buckets.set(userId, arr); return false; }
  arr.push(now); buckets.set(userId, arr); return true;
}

export function serializeMessage(m: any, attachments: any[] = []) {
  return {
    id: m.id, channelId: m.channel_id, userId: m.user_id, username: m.username, role: m.role,
    avatarUrl: m.avatar_key ? `/api/avatars/${m.avatar_key}` : null,
    level: m.level, exp: m.exp, class: classForExp(m.exp ?? 0), content: m.content, createdAt: m.created_at, editedAt: m.edited_at ?? null,
    clientMsgId: m.client_msg_id ?? null,
    kind: m.kind ?? "user", meta: m.meta ?? {},
    attachments: attachments.map((a) => ({
      id: a.id, kind: a.kind, filename: a.filename, mimeType: a.mime_type, sizeBytes: Number(a.size_bytes),
      url: `/api/files/${a.storage_key}`, thumbUrl: a.thumb_key ? `/api/files/thumb/${a.thumb_key}` : null,
      width: a.width, height: a.height,
    })),
  };
}
async function attachFor(messageIds: string[]) {
  if (!messageIds.length) return new Map<string, any[]>();
  const { rows } = await q(`SELECT * FROM message_attachments WHERE message_id = ANY($1) ORDER BY created_at`, [messageIds]);
  const map = new Map<string, any[]>();
  for (const r of rows) { if (!map.has(r.message_id)) map.set(r.message_id, []); map.get(r.message_id)!.push(r); }
  return map;
}
async function channelGuard(req: any, reply: any, channelId: string) {
  const ch = (await q(`SELECT * FROM channels WHERE id=$1`, [channelId])).rows[0];
  if (!ch) { reply.code(404).send({ error: "Channel not found" }); return null; }
  const u = currentUser(req);
  if (!(await userHasChannel(u.id, channelId))) {
    const fresh = (await q<{ exp: number }>(`SELECT exp FROM users WHERE id=$1`, [u.id])).rows[0];
    reply.code(403).send({ error: "Channel locked", requiredExp: ch.required_exp, currentExp: fresh?.exp ?? 0, remainingExp: Math.max(0, ch.required_exp - (fresh?.exp ?? 0)) });
    return null;
  }
  return ch;
}
export { channelGuard };

export async function messageRoutes(app: FastifyInstance) {
  app.get("/api/channels/:id/messages", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    const limit = Math.min(50, Math.max(1, parseInt(((req.query as any).limit as string) ?? "20", 10) || PAGE));
    const before = ((req.query as any).before as string) ?? null;
    let rows: any[];
    if (before) {
      const [ts, mid] = [before.slice(0, before.lastIndexOf("|")), before.slice(before.lastIndexOf("|") + 1)];
      rows = (await q(`SELECT m.*,u.username,u.role,u.level,u.exp,u.avatar_key FROM messages m JOIN users u ON u.id=m.user_id
        WHERE m.channel_id=$1 AND (m.created_at,m.id) < ($2::timestamptz,$3::uuid)
        ORDER BY m.created_at DESC, m.id DESC LIMIT $4`, [id, ts, mid, limit + 1])).rows;
    } else {
      rows = (await q(`SELECT m.*,u.username,u.role,u.level,u.exp,u.avatar_key FROM messages m JOIN users u ON u.id=m.user_id
        WHERE m.channel_id=$1 ORDER BY m.created_at DESC, m.id DESC LIMIT $2`, [id, limit + 1])).rows;
    }
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    const att = await attachFor(page.map((r) => r.id));
    const oldest = page[0];
    return { messages: page.map((m) => serializeMessage(m, att.get(m.id) ?? [])), hasMore,
      nextCursor: hasMore && oldest ? `${new Date(oldest.created_at).toISOString()}|${oldest.id}` : null };
  });

  // Create message. JSON: {content, clientMsgId}. Multipart: fields + files[] (paste/drag-drop/button).
  app.post("/api/channels/:id/messages", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { id: channelId } = req.params as any;
    const u = currentUser(req);
    if (!(await channelGuard(req, reply, channelId))) return;
    if (!rateOk(u.id)) return reply.code(429).send({ error: "You're sending too quickly. Slow down a moment." });

    let content = "", clientMsgId: string | null = null;
    const files: { buf: Buffer; filename: string }[] = [];
    if (req.isMultipart()) {
      for await (const part of req.parts()) {
        if (part.type === "file" && part.fieldname === "files") files.push({ buf: await part.toBuffer(), filename: part.filename });
        else if (part.fieldname === "content") content = String((part as any).value ?? "");
        else if (part.fieldname === "clientMsgId") clientMsgId = String((part as any).value ?? "") || null;
      }
    } else {
      const b = z.object({ content: z.string().max(4000).optional().default(""), clientMsgId: z.string().max(64).optional() }).safeParse(req.body ?? {});
      if (!b.success) return reply.code(400).send({ error: "Invalid message" });
      content = b.data.content; clientMsgId = b.data.clientMsgId ?? null;
    }
    content = content.slice(0, 4000);

    // Parse #duel @username <wager>exp <difficulty> command
    const duelMatch = content.trim().match(/^#duel\s+@([A-Za-z0-9]{3,10})\s+(\d+)(?:exp)?\s+(easy|hard|calamity)$/i);
    if (duelMatch) {
      const [, targetUsername, wagerStr, difficulty] = duelMatch;
      const wager = parseInt(wagerStr, 10);
      const target = (await q(`SELECT id FROM users WHERE username_lower = $1`, [targetUsername.toLowerCase()])).rows[0];
      if (!target) {
        return reply.code(404).send({ error: `User @${targetUsername} not found.` });
      }
      const result = await createInviteByUserId(u.id, u.username, target.id, wager, difficulty);
      if (result && "error" in result) {
        return reply.code(400).send({ error: result.error });
      }
      if (result) {
        // Don't store the command as a regular message; return success with duel info
        return reply.code(200).send({ duel: { id: result.id, wager: result.wager, difficulty: result.difficulty, opponent: result.opponentUsername, expiresAt: result.expiresAt }, command: true });
      }
      return reply.code(500).send({ error: "Failed to create duel invite." });
    }

    const hasText = content.trim().length > 0;
    if (!hasText && files.length === 0) return reply.code(400).send({ error: "Message is empty" });
    if (files.length > 5) return reply.code(400).send({ error: "At most 5 attachments per message" });
    for (const f of files) if (f.buf.length > config.maxUploadBytes || f.buf.length === 0)
      return reply.code(413).send({ error: `File too large (max ${Math.round(config.maxUploadBytes / 1048576)} MB)` });

    // Anti-spam: 4th consecutive identical (normalized) text in same channel is blocked.
    const normalized = normalizeContent(content);
    if (hasText) {
      const last = (await q(`SELECT normalized_content FROM messages WHERE user_id=$1 AND channel_id=$2 AND normalized_content<>'' ORDER BY created_at DESC LIMIT 3`, [u.id, channelId])).rows;
      if (last.length === 3 && last.every((r: any) => r.normalized_content === normalized))
        return reply.code(429).send({ error: "Please change your message before sending it again.", code: "duplicate" });
    }

    // Idempotent retry: same clientMsgId returns existing message.
    if (clientMsgId) {
      const ex = (await q(`SELECT m.*,u.username,u.role,u.level,u.avatar_key FROM messages m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND m.client_msg_id=$2`, [u.id, clientMsgId])).rows[0];
      if (ex) { const att = await attachFor([ex.id]); return reply.code(200).send({ message: serializeMessage(ex, att.get(ex.id) ?? []), duplicate: true }); }
    }

    const savedKinds: string[] = [];
    const message = await withTx(async (c) => {
      const m = (await c.query(`INSERT INTO messages(channel_id,user_id,content,normalized_content,client_msg_id) VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [channelId, u.id, content, normalized, clientMsgId])).rows[0];
      for (const f of files) {
        const s = sniff(f.buf);
        if (!s) throw Object.assign(new Error(`Unsupported file type: ${f.filename}`), { status: 415 });
        const { key, thumbKey, width, height, mime } = await saveBuffer(f.buf, s.ext || "");
        await c.query(`INSERT INTO message_attachments(message_id,kind,filename,mime_type,size_bytes,storage_key,thumb_key,width,height)
                       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [m.id, s.kind, f.filename.slice(0, 120), mime ?? s.mime, f.buf.length, key, thumbKey, width, height]);
        savedKinds.push(s.kind);
      }
      const full = (await c.query(`SELECT m.*,u.username,u.role,u.level,u.avatar_key FROM messages m JOIN users u ON u.id=m.user_id WHERE m.id=$1`, [m.id])).rows[0];
      return full;
    }).catch((e: any) => { throw e; });

    const att = await attachFor([message.id]);
    const payload = serializeMessage(message, att.get(message.id) ?? []);
    hub.broadcastChannel(channelId, { type: "message", channelId, message: payload });
    // Fire-and-forget push notifications to subscribers (excluding sender)
    (async () => {
      try {
        const { rows } = await q(`SELECT endpoint,p256dh,auth FROM push_subscriptions WHERE user_id <> $1`, [u.id]);
        const webpush = await import("web-push");
        webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
        for (const r of rows) {
          webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, JSON.stringify({ title: u.username, body: (content||"").slice(0,80), url: "/" })).catch(()=>{});
        }
      } catch {}
    })();

    // Mentions: notify tagged users (stored so they survive offline, pushed live if connected).
    if (hasText) {
      try {
        const names = [...new Set([...content.matchAll(/(^|[^A-Za-z0-9])@([A-Za-z0-9]{3,10})(?![A-Za-z0-9])/g)].map((m) => m[2].toLowerCase()))]
          .filter((n) => n !== u.username.toLowerCase());
        if (names.length) {
          const targets = (await q(`SELECT id FROM users WHERE username_lower = ANY($1)`, [names])).rows;
          const preview = content.slice(0, 180);
          const chName = (await q(`SELECT display_name FROM channels WHERE id=$1`, [channelId])).rows[0]?.display_name ?? channelId;
          for (const t of targets) {
            const nr = (await q(`INSERT INTO notifications(user_id,actor_id,type,channel_id,message_id,preview) VALUES($1,$2,'mention',$3,$4,$5) RETURNING *`,
              [t.id, u.id, channelId, message.id, preview])).rows[0];
            hub.broadcastUser(t.id, { type: "notification", notification: { id: nr.id, userId: t.id, actorId: u.id, actorUsername: u.username, type: "mention", channelId, channelName: chName, messageId: message.id, preview, createdAt: nr.created_at, readAt: null } });
          }
        }
      } catch (e) { console.error("[mentions]", e); }
    }

    // EXP (server-side, deduped by message id).
    let expResult: any = null;
    if (hasText) expResult = await awardExp(u.id, rewards.textMessage, "message", `msg:${message.id}:text`, { channelId, messageId: message.id });
    if (savedKinds.includes("image")) expResult = await awardExp(u.id, rewards.image, "image", `msg:${message.id}:image`, { channelId, messageId: message.id }) ?? expResult;
    if (savedKinds.includes("file") || savedKinds.includes("audio")) expResult = await awardExp(u.id, rewards.file, "file", `msg:${message.id}:file`, { channelId, messageId: message.id }) ?? expResult;
    if (expResult && expResult.awarded > 0) {
      hub.broadcastUser(u.id, { type: "exp", ...expResult });
      if (expResult.leveledUp) hub.broadcastChannel(channelId, { type: "level_up", channelId, userId: u.id, username: u.username, level: expResult.level });
      if (expResult.unlocked?.length) hub.broadcastUser(u.id, { type: "channels_updated", unlocked: expResult.unlocked });
    }
    q(`INSERT INTO user_activity(user_id,kind,channel_id,meta) VALUES($1,'message',$2,$3)`, [u.id, channelId, JSON.stringify({ files: savedKinds })]).catch(() => {});
    return reply.code(201).send({ message: payload, exp: expResult });
  });

  // Messages are permanent: intentionally no edit/delete endpoints.

  app.get("/api/channels/:id/media", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    if (!(await channelGuard(req, reply, id))) return;
    const { rows } = await q(`SELECT a.*, m.user_id, u.username, m.created_at, m.id AS message_id FROM message_attachments a
      JOIN messages m ON m.id=a.message_id JOIN users u ON u.id=m.user_id WHERE m.channel_id=$1
      ORDER BY m.created_at DESC LIMIT 40`, [id]);
    return { media: rows.map((a: any) => ({ id: a.id, kind: a.kind, filename: a.filename, mimeType: a.mime_type, sizeBytes: Number(a.size_bytes),
      url: `/api/files/${a.storage_key}`, thumbUrl: a.thumb_key ? `/api/files/thumb/${a.thumb_key}` : null, username: a.username, createdAt: a.created_at, messageId: a.message_id })) };
  });
  // Solo Wordsmith EXP. Duel wagers/payouts are server-side only (lib/duel.ts)
  // — there is intentionally no client-callable EXP transfer endpoint.
  app.post("/api/exp/typing", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const { amount, dedupeKey } = req.body as any;
    const amt = Math.max(0, Math.min(500, Number(amount) || 0));
    if (!amt) return { awarded: 0 };
    const key = dedupeKey || `typing:${u.id}:${Date.now()}`;
    const res = await awardExp(u.id, amt, "typing", key);
    return res;
  });
}

