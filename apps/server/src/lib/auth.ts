import argon2 from "argon2";
import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config.js";
import { q } from "./db.js";

export const SESSION_COOKIE = "ghc_session";
const SESSION_MS = 30 * 24 * 3600 * 1000;

export const hashPassword = (pw: string) =>
  argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw).catch(() => false);

const tokenHash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
export function timingSafeEqualStr(a: string, b: string) {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
export function checkClubPasscode(input: string): boolean {
  // Server-side constant-time compare against env var. Never sent to/logged by client.
  // Hyphens are cosmetic (GHC-CLUB == GHCCLUB) and stripped from both sides.
  const norm = (s: string) => s.replace(/-/g, "").toUpperCase();
  return !!config.clubPasscode && timingSafeEqualStr(norm(input), norm(config.clubPasscode));
}

export interface SessionUser { id: string; username: string; role: string; exp: number; level: number; avatarUrl?: string | null }

export async function createSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
  const raw = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_MS);
  await q(`INSERT INTO user_sessions(user_id,token_hash,user_agent,ip,expires_at) VALUES($1,$2,$3,$4,$5)`,
    [userId, tokenHash(raw), req.headers["user-agent"] ?? null, req.ip, expires]);
  reply.setCookie(SESSION_COOKIE, raw, {
    httpOnly: true, sameSite: "lax", secure: config.nodeEnv === "production",
    path: "/", domain: config.cookieDomain, expires,
  });
  return raw;
}

export async function getUserFromRequest(req: FastifyRequest): Promise<SessionUser | null> {
  const raw = (req as any).cookies?.[SESSION_COOKIE] as string | undefined;
  if (!raw) return null;
  const { rows } = await q<SessionUser & { expires_at: string; avatar_key: string | null }>(
    `SELECT u.id,u.username,u.role,u.exp,u.level,u.avatar_key,s.expires_at FROM user_sessions s
     JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1`, [tokenHash(raw)]);
  const row = rows[0];
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return null;
  return { id: row.id, username: row.username, role: row.role, exp: row.exp, level: row.level, avatarUrl: row.avatar_key ? `/api/avatars/${row.avatar_key}` : null };
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const user = await getUserFromRequest(req);
  if (!user) { reply.code(401).send({ error: "Not authenticated" }); throw new Error("__auth__"); }
  (req as any).user = user;
  return user;
}
export const currentUser = (req: FastifyRequest): SessionUser => (req as any).user;
export const isStaff = (u: SessionUser) => u.role === "admin" || u.role === "moderator";

export async function destroySession(req: FastifyRequest, reply: FastifyReply) {
  const raw = (req as any).cookies?.[SESSION_COOKIE] as string | undefined;
  if (raw) await q(`DELETE FROM user_sessions WHERE token_hash=$1`, [tokenHash(raw)]).catch(() => {});
  reply.clearCookie(SESSION_COOKIE, { path: "/", domain: config.cookieDomain });
}
