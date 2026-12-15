import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { q } from "../lib/db.js";
import { requireAuth, currentUser } from "../lib/auth.js";

export function serializeNotification(n: any) {
  return {
    id: n.id, userId: n.user_id, actorId: n.actor_id, actorUsername: n.actor_username,
    type: n.type, channelId: n.channel_id, channelName: n.channel_name ?? null,
    messageId: n.message_id, preview: n.preview, createdAt: n.created_at, readAt: n.read_at ?? null,
  };
}

async function unreadCount(userId: string): Promise<number> {
  return (await q(`SELECT count(*)::int AS c FROM notifications WHERE user_id=$1 AND read_at IS NULL`, [userId])).rows[0].c;
}

export async function notificationRoutes(app: FastifyInstance) {
  app.get("/api/notifications", { preHandler: requireAuth }, async (req) => {
    const u = currentUser(req);
    const limit = Math.min(50, Math.max(1, parseInt(((req.query as any).limit as string) ?? "30", 10) || 30));
    const { rows } = await q(`SELECT n.*, au.username AS actor_username, c.display_name AS channel_name
      FROM notifications n JOIN users au ON au.id = n.actor_id LEFT JOIN channels c ON c.id = n.channel_id
      WHERE n.user_id=$1 ORDER BY n.created_at DESC LIMIT $2`, [u.id, limit]);
    return { notifications: rows.map(serializeNotification), unread: await unreadCount(u.id) };
  });

  // Body { id } marks one read; {} marks all read.
  app.post("/api/notifications/read", { preHandler: requireAuth }, async (req, reply) => {
    const u = currentUser(req);
    const b = z.object({ id: z.string().uuid().optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Invalid request" });
    if (b.data.id) await q(`UPDATE notifications SET read_at=now() WHERE id=$1 AND user_id=$2 AND read_at IS NULL`, [b.data.id, u.id]);
    else await q(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL`, [u.id]);
    return { ok: true, unread: await unreadCount(u.id) };
  });
}
