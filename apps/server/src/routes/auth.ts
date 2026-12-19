import type { FastifyInstance } from "fastify";
import { z } from "zod";
import crypto from "node:crypto";
import sharp from "sharp";
import { q, withTx } from "../lib/db.js";
import { hashPassword, verifyPassword, checkClubPasscode, createSession, destroySession, getUserFromRequest, currentUser, requireAuth, createWsTicket } from "../lib/auth.js";
import { config, levelForExp, classForExp } from "../lib/config.js";
import { sniff, isHeic, heicToJpeg } from "../lib/storage.js";
import { getChannelsForUser } from "../lib/exp.js";

const usernameSchema = z.string().trim().min(3).max(10).regex(/^[A-Za-z0-9]+$/, "Letters and numbers only");
const passwordSchema = z.string().min(8).max(128)
  .regex(/[A-Za-z]/, "Password needs a letter").regex(/\d/, "Password needs a number");

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/auth/register", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ username: usernameSchema, password: passwordSchema, confirm: z.string().min(1),
      passcode: z.string().max(32).optional(), referral: z.string().max(128).optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid input" });
    const { username, password, confirm, passcode, referral } = body.data;
    if (password !== confirm) return reply.code(400).send({ error: "Passwords do not match", field: "confirm" });
    let referralId: string | null = null;
    if (referral) {
      const h = crypto.createHash("sha256").update(referral).digest("hex");
      const rows = (await q(`SELECT id FROM referral_tokens WHERE token_hash=$1`, [h])).rows;
      if (!rows.length) return reply.code(403).send({ error: "This referral link is invalid", field: "referral" });
    } else if (!passcode || !checkClubPasscode(passcode)) {
      return reply.code(403).send({ error: "Incorrect club passcode", field: "passcode" });
    }
    const lower = username.toLowerCase();
    const exists = await q(`SELECT 1 FROM users WHERE username_lower=$1`, [lower]);
    if (exists.rows.length) return reply.code(409).send({ error: "That username is taken", field: "username" });
    const hash = await hashPassword(password);
    const role = config.adminUsername && lower === config.adminUsername ? "admin" : "member";
    let user: any;
    try {
      user = await withTx(async (c) => {
        const r = await c.query(`INSERT INTO users(username,username_lower,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,username,role,exp,level,joined_at`,
          [username, lower, hash, role]);
        await c.query(`INSERT INTO channel_memberships(user_id,channel_id) VALUES($1,'class_d') ON CONFLICT DO NOTHING`, [r.rows[0].id]);
        await c.query(`INSERT INTO user_settings(user_id,settings) VALUES($1,'{}') ON CONFLICT DO NOTHING`, [r.rows[0].id]);
        return r.rows[0];
      });
    } catch (e: any) {
      throw e;
    }
    await createSession(req, reply, user.id);
    return reply.code(201).send({ user: publicUser(user) });
  });

  app.post("/api/auth/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ username: z.string().trim().min(1).max(32), password: z.string().min(1).max(128) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Username and password required" });
    const { username, password } = body.data;
    const { rows } = await q(`SELECT * FROM users WHERE username_lower=$1`, [username.toLowerCase()]);
    const u = rows[0];
    // Generic error: don't reveal which field failed.
    if (!u || !(await verifyPassword(u.password_hash, password))) return reply.code(401).send({ error: "Invalid username or password" });
    await q(`UPDATE users SET last_seen_at=now() WHERE id=$1`, [u.id]);
    await createSession(req, reply, u.id);
    return reply.send({ user: publicUser(u) });
  });

  app.post("/api/auth/logout", async (req, reply) => { await destroySession(req, reply); return { ok: true }; });

  app.post("/api/auth/ws-ticket", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    return createWsTicket(currentUser(req).id);
  });

  app.get("/api/auth/me", async (req, reply) => {
    const u = await getUserFromRequest(req);
    if (!u) return reply.code(401).send({ error: "Not authenticated" });
    const fresh = await q(`SELECT * FROM users WHERE id=$1`, [u.id]);
    return { user: publicUser(fresh.rows[0]) };
  });

  app.get("/api/channels", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const { exp } = (await q<{ exp: number }>(`SELECT exp FROM users WHERE id=$1`, [u.id])).rows[0] ?? { exp: u.exp };
    const staff = ["creator","admin","moderator","hunter"].includes(u.role);
    const channels = await getChannelsForUser(u.id, staff ? 999999999 : exp ?? 0);
    return { channels: channels.map((c: any) => ({ ...c, remainingExp: Math.max(0, c.required_exp - exp) })), exp };
  });

  app.post("/api/me/avatar", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    if (!req.isMultipart()) return reply.code(400).send({ error: "Upload an image file" });
    let buf: Buffer | null = null;
    for await (const part of req.parts()) {
      if (part.type === "file" && (part.fieldname === "file" || part.fieldname === "avatar")) buf = await part.toBuffer();
    }
    if (!buf || !buf.length) return reply.code(400).send({ error: "No image received" });
    if (buf.length > config.maxUploadBytes) return reply.code(413).send({ error: "Profile image must be 25 MB or smaller" });
    const s = sniff(buf);
    if (!s || s.kind !== "image") return reply.code(415).send({ error: "Only PNG, JPEG, GIF, WebP, HEIC or AVIF images are allowed" });
    const key = `${crypto.randomUUID()}.webp`;
    let data: Buffer;
    try {
      const src = isHeic(buf) ? await heicToJpeg(buf) : buf;
      data = await sharp(src).rotate().resize(256, 256, { fit: "cover", position: "centre" }).webp({ quality: 82 }).toBuffer();
    } catch { return reply.code(415).send({ error: "Could not read that image" }); }
    await q(`UPDATE users SET avatar_key=$2, avatar_data=$3, updated_at=now() WHERE id=$1`, [u.id, key, data]);
    return { avatarUrl: `/api/avatars/${key}` };
  });

  app.delete("/api/me/avatar", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    await q(`UPDATE users SET avatar_key=NULL, avatar_data=NULL, updated_at=now() WHERE id=$1`, [u.id]);
    return { ok: true };
  });

  app.get("/api/me/settings", { preHandler: requireAuth }, async (req) => {
    const u = currentUser(req);
    const { rows } = await q(`SELECT settings FROM user_settings WHERE user_id=$1`, [u.id]);
    return { settings: rows[0]?.settings ?? {} };
  });
  app.put("/api/me/settings", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const body = z.object({ settings: z.record(z.any()) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid settings" });
    const allowed = ["micDeviceId","speakerDeviceId","micMutedByDefault","outputVolume","inputVolume","accent","compact","reduceMotion","soundNotifications","desktopNotifications","desktopNotificationMode","messageNotifications"];
    const clean: Record<string, any> = {};
    for (const k of allowed) if (k in body.data.settings) clean[k] = body.data.settings[k];
    await q(`INSERT INTO user_settings(user_id,settings) VALUES($1,$2) ON CONFLICT(user_id)
             DO UPDATE SET settings=user_settings.settings || $2, updated_at=now()`, [u.id, JSON.stringify(clean)]);
    return { settings: clean };
  });

  app.put("/api/me/profile", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const body = z.object({ bio: z.string().max(500).optional().nullable(), socialLinks: z.record(z.string()).optional().nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid profile" });
    const { bio, socialLinks } = body.data;
    const updates: string[] = [];
    const vals: any[] = [];
    if (bio !== undefined) { updates.push(`bio=$${updates.length + 1}`); vals.push(bio); }
    if (socialLinks !== undefined) { updates.push(`social_links=$${updates.length + 1}`); vals.push(JSON.stringify(socialLinks)); }
    if (updates.length === 0) return reply.code(400).send({ error: "Nothing to update" });
    vals.push(u.id);
    await q(`UPDATE users SET ${updates.join(",")}, updated_at=now() WHERE id=$${updates.length + 1}`, vals);
    return { ok: true };
  });

  app.post("/api/me/cover", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    if (!req.isMultipart()) return reply.code(400).send({ error: "Upload an image file" });
    let buf: Buffer | null = null;
    for await (const part of req.parts()) {
      if (part.type === "file" && (part.fieldname === "file" || part.fieldname === "cover")) buf = await part.toBuffer();
    }
    if (!buf || !buf.length) return reply.code(400).send({ error: "No image received" });
    if (buf.length > config.maxUploadBytes) return reply.code(413).send({ error: "Cover image must be 25 MB or smaller" });
    const s = sniff(buf);
    if (!s || s.kind !== "image") return reply.code(415).send({ error: "Only PNG, JPEG, GIF, WebP images are allowed" });
    const key = `${crypto.randomUUID()}.webp`;
    let data: Buffer;
    try {
      const src = isHeic(buf) ? await heicToJpeg(buf) : buf;
      data = await sharp(src).rotate().resize(1200, 400, { fit: "cover", position: "centre" }).webp({ quality: 82 }).toBuffer();
    } catch { return reply.code(415).send({ error: "Could not read that image" }); }
    await q(`UPDATE users SET cover_image_key=$2, cover_image_data=$3, updated_at=now() WHERE id=$1`, [u.id, key, data]);
    return { coverUrl: `/api/covers/${key}` };
  });

  app.delete("/api/me/cover", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    await q(`UPDATE users SET cover_image_key=NULL, cover_image_data=NULL, updated_at=now() WHERE id=$1`, [u.id]);
    return { ok: true };
  });

  app.get("/api/me/profile", { preHandler: requireAuth }, async (req) => {
    const u = currentUser(req);
    const usr = (await q(`SELECT id,username,role,exp,level,joined_at,bio,cover_image_key,social_links FROM users WHERE id=$1`, [u.id])).rows[0];
    const stats = (await q(`SELECT
        (SELECT count(*) FROM messages WHERE user_id=$1) AS messages,
        (SELECT coalesce(sum(extract(epoch FROM (coalesce(left_at,now())-joined_at))),0) FROM voice_sessions WHERE user_id=$1) AS voice_seconds,
        (SELECT count(*) FROM experience_transactions WHERE user_id=$1) AS exp_events`, [u.id])).rows[0];
    const staff = ["creator","admin","moderator","hunter"].includes(usr.role);
    const channels = await getChannelsForUser(u.id, staff ? Infinity : usr.exp ?? 0);
    const currentClass = [...channels].reverse().find((c: any) => c.unlocked)?.display_name ?? "Class D";
    return { user: publicUser(usr), currentClass, stats: { messages: Number(stats.messages), voiceMinutes: Math.round(Number(stats.voice_seconds) / 60), expEvents: Number(stats.exp_events) } };
  });
  app.post("/api/admin/referral", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const u = currentUser(req);
    if (u.role !== "creator") return reply.code(403).send({ error: "Forbidden" });
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await q(`INSERT INTO referral_tokens(token_hash,created_by) VALUES($1,$2)`, [tokenHash, u.id]);
    return { token };
  });
  app.get("/api/admin/users", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    if (u.role !== "creator") return reply.code(403).send({ error: "Forbidden" });
    const { rows } = await q(`SELECT id,username,role,exp,level,joined_at FROM users ORDER BY joined_at ASC`);
    return { users: rows.map((r: any) => ({ ...r, class: classForExp(r.exp ?? 0) })) };
  });
  app.put("/api/admin/users/:id/role", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    if (u.role !== "creator") return reply.code(403).send({ error: "Forbidden" });
    const id = (req.params as any).id;
    const body = z.object({ role: z.enum(["member","moderator","admin","hunter","mercenary"]) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid role" });
    const newRole = body.data.role;
    const target = (await q(`SELECT id,username,role,exp FROM users WHERE id=$1`, [id])).rows[0];
    if (!target) return reply.code(404).send({ error: "User not found" });
    let newExp = target.exp;
    if (newRole === "hunter") newExp = Math.max(target.exp, 750);
    else if (newRole === "mercenary") newExp = Math.max(target.exp, 3000);
    const { levelForExp } = await import("../lib/config.js");
    const lvl = levelForExp(newExp);
    await q(`UPDATE users SET role=$2, exp=$3, level=$4, updated_at=now() WHERE id=$1`, [id, newRole, newExp, lvl.level]);
    await q(`INSERT INTO channel_memberships(user_id,channel_id) SELECT $1,id FROM channels WHERE required_exp<=$2 ON CONFLICT DO NOTHING`, [id, newExp]);
    return { ok: true, newExp, newLevel: lvl.level };
  });

  app.post("/api/push/subscribe", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const body = z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid subscription" });
    await q(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES($1,$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET user_id=$1,p256dh=$3,auth=$4`,
      [u.id, body.data.endpoint, body.data.keys.p256dh, body.data.keys.auth]);
    return { ok: true };
  });
  app.get("/api/push/vapid-public-key", async () => ({ publicKey: config.vapidPublicKey }));
}

export function publicUser(u: any) {
  const lvl = levelForExp(u.exp ?? 0);
  return { id: u.id, username: u.username, role: u.role, exp: u.exp, level: u.level ?? lvl.level,
    avatarUrl: u.avatar_key ? `/api/avatars/${u.avatar_key}` : (u.avatarUrl ?? null),
    coverImage: u.cover_image_key ? `/api/covers/${u.cover_image_key}` : null,
    bio: u.bio ?? null,
    socialLinks: u.social_links ?? {},
    levelProgress: lvl.progress, levelCurrentExp: lvl.currentExp, levelNextExp: lvl.nextLevelExp,
    class: classForExp(u.exp ?? 0), joinedAt: u.joined_at ?? u.joinedAt ?? null };
}
