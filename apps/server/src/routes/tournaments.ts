import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, currentUser } from "../lib/auth.js";
import { channelGuard } from "./messages.js";
import { createTournament, getTournamentSnapshot } from "../lib/tournament.js";

export async function tournamentRoutes(app: FastifyInstance) {
  // Create a tournament: escrows the initiator's entry fee and posts the
  // joinable card (kind='tournament' message) into the channel.
  app.post("/api/tournaments", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const u = currentUser(req);
    const b = z.object({
      channelId: z.string().min(1).max(64),
      entryFee: z.number().int().min(1).max(500),
      difficulty: z.enum(["easy", "hard", "calamity"]),
    }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Pick an entry fee (1–500 EXP) and a difficulty." });
    if (!(await channelGuard(req, reply, b.data.channelId))) return;
    const result = await createTournament(u, b.data.channelId, b.data.entryFee, b.data.difficulty);
    if ("error" in result) return reply.code(400).send({ error: result.error });
    return reply.code(201).send({ tournament: result.tournament });
  });

  app.get("/api/tournaments/:id", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as any;
    const snap = await getTournamentSnapshot(String(id));
    if (!snap) return reply.code(404).send({ error: "Tournament not found" });
    return { tournament: snap };
  });
}
