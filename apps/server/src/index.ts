import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import fs from "node:fs/promises";
import { config, assertProdSecrets } from "./lib/config.js";
import { pool } from "./lib/db.js";
import { migrate } from "./migrate.js";
import { authRoutes } from "./routes/auth.js";
import { messageRoutes } from "./routes/messages.js";
import { tournamentRoutes } from "./routes/tournaments.js";
import { notificationRoutes } from "./routes/notifications.js";
import { fileRoutes, musicRoutes, stageRoutes } from "./routes/files.js";
import { wsRoutes } from "./routes/ws.js";

assertProdSecrets();
await fs.mkdir(config.uploadDir, { recursive: true });
await fs.mkdir(config.thumbDir, { recursive: true });
await migrate();

const app = Fastify({ logger: true, trustProxy: config.trustProxy, bodyLimit: config.maxUploadBytes + 1024 * 1024 });
await app.register(helmet, { contentSecurityPolicy: false }); // API + separate static host; CSP set by web server in prod
await app.register(cors, { origin: config.corsOrigin, credentials: true });
await app.register(cookie);
await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute" });
await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 5, fields: 10 } });
await app.register(websocket);

app.setErrorHandler((err: any, req, reply) => {
  if (err.message === "__auth__") return; // requireAuth already replied
  const status = err.statusCode ?? err.status ?? 500;
  if (status >= 500) app.log.error(err);
  reply.code(status).send({ error: status >= 500 ? "Internal error" : err.message });
});

await app.register(authRoutes);
await app.register(messageRoutes);
await app.register(tournamentRoutes);
await app.register(notificationRoutes);
await app.register(fileRoutes);
await app.register(musicRoutes);
await app.register(stageRoutes);
await app.register(wsRoutes);

app.get("/api/health", async () => ({ ok: true, time: new Date().toISOString() }));

await app.listen({ port: config.port, host: config.host });
console.log(`GHC server on http://${config.host}:${config.port} (env=${config.nodeEnv})`);

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, async () => {
  await app.close().catch(() => {}); await pool.end().catch(() => {}); process.exit(0);
});
