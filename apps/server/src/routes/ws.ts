import type { FastifyInstance } from "fastify";
import { hub, type Conn } from "../lib/hub.js";
import { getUserFromRequest } from "../lib/auth.js";
import { userHasChannel } from "../lib/exp.js";
import { q } from "../lib/db.js";
import * as music from "../lib/music.js";

export async function wsRoutes(app: FastifyInstance) {
  app.get("/ws", { websocket: true }, async (socket, req) => {
    // Capture anything a fast client sends right after open, before auth completes.
    const early: Buffer[] = [];
    let ready = false;
    let chain: Promise<void> = Promise.resolve();
    let handler: ((raw: Buffer) => Promise<void>) | null = null;
    socket.on("message", (raw: Buffer) => {
      if (!ready) { early.push(raw); return; }
      if (handler) chain = chain.then(() => handler!(raw)).catch(() => {});
    });
    const user = await getUserFromRequest(req);
    if (!user) { try { socket.send(JSON.stringify({ type: "error", error: "Not authenticated" })); socket.close(4401, "unauthorized"); } catch {} return; }
    const conn: Conn = { ws: socket, userId: user.id, username: user.username, role: user.role, avatarUrl: user.avatarUrl ?? null, channels: new Set(), voiceChannel: null, muted: false, deafened: false, lastSeen: Date.now(), voiceJoinedAt: 0, voiceBucket: 0 };
    hub.add(conn);
    hub.send(conn, { type: "hello", user: { id: user.id, username: user.username } });
    hub.send(conn, { type: "channel_presence", channels: hub.allChannelPresence() });

    const ping = setInterval(() => { try { socket.ping(); } catch {} }, 20_000);

    async function handle(raw: Buffer) {
      let msg: any; try { msg = JSON.parse(raw.toString()); } catch { return; }
      conn.lastSeen = Date.now();
      try {
        switch (msg.type) {
          case "pong": case "ping": hub.send(conn, { type: "pong" }); break;
          case "join_channel": {
            const ch = String(msg.channelId ?? "");
            if (!(await userHasChannel(conn.userId, ch))) { hub.send(conn, { type: "error", error: "Channel locked" }); break; }
            hub.joinChannel(conn, ch);
            hub.send(conn, { type: "presence", channelId: ch, members: hub.channelMembers(ch) });
            hub.send(conn, { type: "voice_peers", channelId: ch, peers: hub.voicePeers(ch) });
            const [now, queue] = await Promise.all([music.getPlaying(ch), music.getQueue(ch)]);
            hub.send(conn, { type: "music", channelId: ch, ...music.playbackState(now, queue) });
            q(`INSERT INTO system_events(channel_id,user_id,kind,payload) VALUES($1,$2,'channel_join','{}')`, [ch, conn.userId]).catch(() => {});
            hub.broadcastChannel(ch, { type: "notify", kind: "join", channelId: ch, userId: conn.userId, username: conn.username, text: `${conn.username} joined the channel` }, conn.userId);
            break;
          }
          case "leave_channel": hub.leaveChannel(conn, String(msg.channelId ?? "")); break;
          case "duel_finish": { const to = String(msg.toUserId ?? ""); hub.broadcastUser(to, { type: "duel_finish", winnerUserId: msg.winnerUserId, wager: msg.wager }); break; }
          case "duel_progress": { const to = String(msg.toUserId ?? ""); hub.broadcastUser(to, { type: "duel_progress", userId: conn.userId, progress: msg.progress }); break; }
          case "voice_join": {
            const ch = String(msg.channelId ?? "");
            if (!(await userHasChannel(conn.userId, ch))) { hub.send(conn, { type: "error", error: "Channel locked" }); break; }
            hub.joinVoice(conn, ch);
            const [now, queue] = await Promise.all([music.getPlaying(ch), music.getQueue(ch)]);
            hub.send(conn, { type: "music", channelId: ch, ...music.playbackState(now, queue) });
            break;
          }
          case "voice_leave": hub.leaveVoice(conn); break;
          case "voice_state": hub.setVoiceState(conn, msg.muted, msg.deafened); break;
          case "signal": hub.signal(conn, String(msg.toUserId ?? ""), { kind: msg.kind, sdp: msg.sdp, candidate: msg.candidate }); break;
      case "duel_invite": {
        const to = String(msg.toUserId ?? "");
        const from = conn.userId;
        (globalThis as any).__duels = (globalThis as any).__duels || new Map();
        (globalThis as any).__duels.set(to, { from, wager: msg.wager, difficulty: msg.difficulty, expires: Date.now() + 30000 });
        hub.broadcastUser(to, { type: "duel_invite", fromUserId: from, fromUsername: conn.username, wager: msg.wager, difficulty: msg.difficulty });
        break;
      }
      case "duel_accept": {
        const to = String(msg.toUserId ?? "");
        const room = (globalThis as any).__duels?.get(conn.userId) || (globalThis as any).__duels?.get(to);
        const words = ["speed","focus","react","kilo"];
        hub.broadcastUser(to, { type: "duel_start", words, duration: 30, opponent: conn.username });
        hub.broadcastUser(conn.userId, { type: "duel_start", words, duration: 30, opponent: (globalThis as any).__duels?.get(conn.userId)?.fromUsername ?? "opponent" });
        break;
      }
      case "duel_decline": {
        const to = String(msg.toUserId ?? "");
        hub.broadcastUser(to, { type: "duel_declined", byUserId: conn.userId, byUsername: conn.username });
        break;
      }
        }
      } catch (e: any) { hub.send(conn, { type: "error", error: e?.message ?? "error" }); }
    }

    // Process buffered early messages (in arrival order) plus all future ones sequentially.
    handler = handle;
    ready = true;
    for (const raw of early.splice(0)) chain = chain.then(() => handle(raw)).catch(() => {});
    socket.on("close", () => { clearInterval(ping); hub.remove(conn); });
    socket.on("error", () => { clearInterval(ping); hub.remove(conn); });
  });
}
