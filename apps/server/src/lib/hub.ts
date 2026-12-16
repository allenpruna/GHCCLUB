import type { WebSocket } from "@fastify/websocket";
import { q } from "./db.js";
import { awardExp } from "./exp.js";
import { EXP_REWARDS } from "./config.js";

export interface Conn {
  ws: WebSocket; userId: string; username: string; role: string; avatarUrl?: string | null;
  channels: Set<string>; voiceChannel: string | null; muted: boolean; deafened: boolean;
  lastSeen: number; voiceJoinedAt: number; voiceBucket: number;
}

export interface VoicePeer { userId: string; username: string; avatarUrl?: string | null; muted: boolean; deafened: boolean; speaking?: boolean }

/** Single in-memory realtime hub: chat channels, presence, WebRTC mesh signaling, music sync. */
class Hub {
  conns = new Map<WebSocket, Conn>();
  byUser = new Map<string, Set<Conn>>();
  // channelId -> voice participants (one conn per user per room; extra tabs share presence)
  voice = new Map<string, Map<string, VoicePeer>>();
  voiceTicker: NodeJS.Timeout;

  constructor() {
    // Voice EXP ticker: every 30s scan; award per completed 10-min bucket while genuinely connected.
    this.voiceTicker = setInterval(() => this.voiceExpTick().catch(() => {}), 30_000);
    this.voiceTicker.unref?.();
  }

  add(conn: Conn) {
    this.conns.set(conn.ws, conn);
    if (!this.byUser.has(conn.userId)) this.byUser.set(conn.userId, new Set());
    this.byUser.get(conn.userId)!.add(conn);
    q(`UPDATE users SET last_seen_at=now() WHERE id=$1`, [conn.userId]).catch(() => {});
  }
  remove(conn: Conn) {
    this.conns.delete(conn.ws);
    this.byUser.get(conn.userId)?.delete(conn);
    if (this.byUser.get(conn.userId)?.size === 0) this.byUser.delete(conn.userId);
    if (conn.voiceChannel) this.leaveVoice(conn, false);
    for (const ch of conn.channels) this.broadcastChannel(ch, { type: "presence", channelId: ch, members: this.channelMembers(ch) }, conn.userId);
    this.broadcastChannelPresence();
  }
  send(conn: Conn, data: any) { try { if (conn.ws.readyState === 1) conn.ws.send(JSON.stringify(data)); } catch {} }
  broadcastChannel(channelId: string, data: any, exceptUserId?: string) {
    for (const c of this.conns.values()) if (c.channels.has(channelId) && c.userId !== exceptUserId) this.send(c, data);
  }
  broadcastUser(userId: string, data: any) { for (const c of this.byUser.get(userId) ?? []) this.send(c, data); }
  /** voice_peers goes to text-channel members AND voice-room participants — the
   *  latter may have navigated Home / to another channel without leaving the call. */
  broadcastVoicePeers(channelId: string) {
    const data = { type: "voice_peers", channelId, peers: this.voicePeers(channelId) };
    for (const c of this.conns.values()) if (c.channels.has(channelId) || c.voiceChannel === channelId) this.send(c, data);
  }
  broadcastAll(data: any, exceptUserId?: string) { for (const c of this.conns.values()) if (c.userId !== exceptUserId) this.send(c, data); }

  channelMembers(channelId: string) {
    const seen = new Map<string, any>();
    for (const c of this.conns.values()) if (c.channels.has(channelId) && !seen.has(c.userId))
      seen.set(c.userId, { userId: c.userId, username: c.username, avatarUrl: c.avatarUrl ?? null, active: true, inVoice: c.voiceChannel === channelId, muted: c.muted, deafened: c.deafened });
    return [...seen.values()];
  }
  onlineUsers() {
    const seen = new Map<string, any>();
    for (const c of this.conns.values()) if (!seen.has(c.userId)) seen.set(c.userId, { userId: c.userId, username: c.username });
    return [...seen.values()];
  }
  isInVoice(userId: string, channelId: string) { return this.voice.get(channelId)?.has(userId) ?? false; }
  voicePeers(channelId: string) { return [...(this.voice.get(channelId)?.values() ?? [])]; }

  /** Presence for every channel (for the sidebar avatar stacks). */
  allChannelPresence() {
    const map: Record<string, { userId: string; username: string; avatarUrl: string | null; inVoice: boolean; muted: boolean }[]> = {};
    for (const c of this.conns.values()) for (const ch of c.channels) {
      (map[ch] ??= []);
      const entry = { userId: c.userId, username: c.username, avatarUrl: c.avatarUrl ?? null, inVoice: c.voiceChannel === ch, muted: c.muted };
      const existing = map[ch].find((m) => m.userId === c.userId);
      if (!existing) map[ch].push(entry);
      else if (entry.inVoice && !existing.inVoice) map[ch][map[ch].indexOf(existing)] = entry; // prefer the tab that's in voice
    }
    return map;
  }
  broadcastChannelPresence() {
    this.broadcastAll({ type: "channel_presence", channels: this.allChannelPresence() });
  }
  joinChannel(conn: Conn, channelId: string) {
    conn.channels.add(channelId);
    this.broadcastChannel(channelId, { type: "presence", channelId, members: this.channelMembers(channelId) });
    this.broadcastChannelPresence();
  }
  leaveChannel(conn: Conn, channelId: string) {
    conn.channels.delete(channelId);
    this.broadcastChannel(channelId, { type: "presence", channelId, members: this.channelMembers(channelId) });
    this.broadcastChannelPresence();
  }

  joinVoice(conn: Conn, channelId: string) {
    if (conn.voiceChannel && conn.voiceChannel !== channelId) this.leaveVoice(conn, false);
    conn.voiceChannel = channelId; conn.muted = false; conn.deafened = false;
    conn.voiceJoinedAt = Date.now(); conn.voiceBucket = 0;
    if (!this.voice.has(channelId)) this.voice.set(channelId, new Map());
    const first = !this.voice.get(channelId)!.has(conn.userId);
    this.voice.get(channelId)!.set(conn.userId, { userId: conn.userId, username: conn.username, avatarUrl: conn.avatarUrl ?? null, muted: false, deafened: false });
    q(`INSERT INTO voice_sessions(channel_id,user_id) VALUES($1,$2)
       ON CONFLICT(channel_id,user_id) DO UPDATE SET joined_at=now(),left_at=NULL`,
      [channelId, conn.userId]).catch(() => {});
    if (first) {
      this.broadcastChannel(channelId, { type: "notify", kind: "voice_join", channelId, userId: conn.userId, username: conn.username, text: `${conn.username} joined voice chat` });
      q(`INSERT INTO system_events(channel_id,user_id,kind,payload) VALUES($1,$2,'voice_join','{}')`, [channelId, conn.userId]).catch(() => {});
    }
    this.broadcastVoicePeers(channelId);
    this.broadcastChannelPresence();
    return this.voicePeers(channelId);
  }
  leaveVoice(conn: Conn, notify = true) {
    const ch = conn.voiceChannel; if (!ch) return;
    const wasFirst = this.voice.get(ch)?.has(conn.userId);
    this.voice.get(ch)?.delete(conn.userId);
    conn.voiceChannel = null; conn.muted = false; conn.deafened = false;
    q(`UPDATE voice_sessions SET left_at=now() WHERE channel_id=$1 AND user_id=$2 AND left_at IS NULL`, [ch, conn.userId]).catch(() => {});
    if (wasFirst && notify) this.broadcastChannel(ch, { type: "notify", kind: "voice_leave", channelId: ch, userId: conn.userId, username: conn.username, text: `${conn.username} left voice chat` });
    this.broadcastVoicePeers(ch);
    this.broadcastChannelPresence();
  }
  setVoiceState(conn: Conn, muted?: boolean, deafened?: boolean) {
    if (!conn.voiceChannel) return;
    if (muted !== undefined) conn.muted = muted;
    if (deafened !== undefined) conn.deafened = deafened;
    const room = this.voice.get(conn.voiceChannel);
    if (room?.has(conn.userId)) room.set(conn.userId, { ...room.get(conn.userId)!, muted: conn.muted, deafened: conn.deafened });
    this.broadcastVoicePeers(conn.voiceChannel);
    this.broadcastChannelPresence();
  }
  /** Forward WebRTC signaling (offer/answer/ice) to the target peer only. */
  signal(from: Conn, toUserId: string, payload: any) {
    // Target must share the voice room.
    if (!from.voiceChannel || !this.isInVoice(toUserId, from.voiceChannel)) return;
    this.broadcastUser(toUserId, { type: "signal", channelId: from.voiceChannel, fromUserId: from.userId, fromUsername: from.username, ...payload });
  }
  /** Forward authoritative music audio readiness: called by HTTP layer on join/leave. */
  async voiceExpTick() {
    const now = Date.now();
    for (const conn of this.conns.values()) {
      if (!conn.voiceChannel) continue;
      const elapsedMin = Math.floor((now - conn.voiceJoinedAt) / 60000);
      const bucketsDue = Math.floor(elapsedMin / 10);
      while (conn.voiceBucket < bucketsDue) {
        const bucket = conn.voiceBucket++;
        const bucketKey = `${conn.userId}:voice:${conn.voiceJoinedAt}:${bucket}`;
        const r1 = await awardExp(conn.userId, EXP_REWARDS.voiceJoinPer10Min, "voice_join_10min", `${bucketKey}:join`, { channelId: conn.voiceChannel }).catch(() => null);
        const r2 = await awardExp(conn.userId, EXP_REWARDS.voiceActivePer10Min, "voice_active_10min", `${bucketKey}:active`, { channelId: conn.voiceChannel }).catch(() => null);
        const r = r2 ?? r1;
        if (r && r.awarded > 0) {
          this.broadcastUser(conn.userId, { type: "exp", ...r });
          if (r.leveledUp) this.send(conn, { type: "level_up", level: r.level, exp: r.exp });
        }
      }
    }
  }
}

export const hub = new Hub();
