export interface User { id: string; username: string; role: string; exp: number; level: number; avatarUrl?: string | null; coverImage?: string | null; bio?: string | null; socialLinks?: Record<string, string> | null; levelProgress?: number; levelCurrentExp?: number; levelNextExp?: number; class?: string; joinedAt?: string | null }
export interface Channel { id: string; display_name: string; description: string; required_exp: number; unlocked: boolean; remainingExp?: number }
export interface Attachment { id: string; kind: "image" | "file" | "audio"; filename: string; mimeType: string; sizeBytes: number; url: string; thumbUrl: string | null; width?: number | null; height?: number | null }
export interface Message { id: string; channelId: string; userId: string; username: string; role: string; avatarUrl?: string | null; level: number; exp?: number; class?: string; content: string; createdAt: string; editedAt?: string | null; clientMsgId?: string | null; attachments: Attachment[]; pending?: boolean; failed?: string; localFiles?: File[]; kind?: string; meta?: { tournamentId?: string } }
export interface TournamentEntrant { userId: string; username: string; avatarUrl?: string | null; progress: number; finishedAt: number | null; dnf: boolean }
export interface Tournament { id: string; channelId: string; messageId: string | null; initiatorId: string; initiatorUsername: string; entryFee: number; difficulty: string; status: "open" | "running" | "finished" | "cancelled" | "draw"; joinEndsAt: number | null; startedAt: number | null; finishedAt: number | null; winnerId: string | null; winnerUsername: string | null; pot: number; totalWords: number; entrants: TournamentEntrant[] }
export interface VoicePeer { userId: string; username: string; avatarUrl?: string | null; muted: boolean; deafened: boolean }
export interface Member { userId: string; username: string; avatarUrl?: string | null; active?: boolean; inVoice?: boolean; muted?: boolean; deafened?: boolean }
export interface QueueItem { id: string; title: string; artist: string; duration_sec: number; source: string; source_ref: string; thumb_key: string | null; requested_by: string; requester?: string; position: number; status: string; started_at: string | null; start_offset_sec: number }
export interface MusicPoll { queueId: string; title: string; requestedBy: string; initiatedBy: string; initiatorName: string; startedAt: string; endsAt: string; durationSec: number; skipVotes: number; retainVotes: number; votes: Record<string, string> }
export interface MusicState { nowPlaying: (QueueItem & { positionSec: number; serverNow: string }) | null; queue: QueueItem[]; poll?: MusicPoll | null }
export interface StageItem { id: string; title: string; source: string; source_ref: string; thumb_url: string | null; duration_sec: number; requested_by: string; requester?: string; position: number; status: string; started_at: string | null; start_offset_sec: number }
export interface StageState { nowPlaying: (StageItem & { positionSec: number; serverNow: string }) | null; queue: StageItem[] }
export interface Settings { micDeviceId?: string; speakerDeviceId?: string; micMutedByDefault?: boolean; outputVolume?: number; inputVolume?: number; accent?: string; compact?: boolean; reduceMotion?: boolean; soundNotifications?: boolean; desktopNotifications?: boolean; desktopNotificationMode?: "mentions" | "all"; messageNotifications?: boolean }
export interface Notif { id: string; userId: string; actorId: string; actorUsername: string; type: string; channelId: string; channelName: string | null; messageId: string | null; preview: string; createdAt: string; readAt: string | null }

async function req<T = any>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as any ?? {}) };
  if (init?.body && !("Content-Type" in headers)) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { credentials: "include", headers, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e: any = new Error(data.error ?? res.statusText); e.status = res.status; e.data = data; throw e; }
  return data;
}
export const api = {
  awardTypingExp: async (amount: number, dedupeKey: string) => {
    const res = await fetch("/api/exp/typing", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount, dedupeKey }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any).error ?? "Could not award EXP");
    return data;
  },
  me: () => req<{ user: User }>("/api/auth/me"),
  register: (b: { username: string; password: string; confirm: string; passcode?: string; referral?: string }) =>
    req<{ user: User }>("/api/auth/register", { method: "POST", body: JSON.stringify(b) }),
  login: (b: { username: string; password: string }) => req<{ user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify(b) }),
  logout: () => req("/api/auth/logout", { method: "POST" }),
  wsTicket: () => req<{ ticket: string; expiresAt: string }>("/api/auth/ws-ticket", { method: "POST", body: "{}" }),
  channels: () => req<{ channels: Channel[]; exp: number }>("/api/channels"),
  messages: (id: string, before?: string | null) =>
    req<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/channels/${id}/messages?limit=20${before ? `&before=${encodeURIComponent(before)}` : ""}`),
  sendMessage: async (id: string, content: string, clientMsgId: string, files: File[], onProgress?: (p: number) => void): Promise<{ message: Message; exp?: any; command?: boolean; duel?: { id: string; wager: number; difficulty: string; opponent: string; expiresAt: number } }> => {
    if (!files.length) return req(`/api/channels/${id}/messages`, { method: "POST", body: JSON.stringify({ content, clientMsgId }) });
    return new Promise((resolve, reject) => {
      const fd = new FormData(); fd.append("content", content); fd.append("clientMsgId", clientMsgId);
      files.forEach((f) => fd.append("files", f, f.name));
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/channels/${id}/messages`); xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => { const d = JSON.parse(xhr.responseText || "{}"); xhr.status >= 200 && xhr.status < 300 ? resolve(d) : reject(Object.assign(new Error(d.error ?? "Upload failed"), { status: xhr.status, data: d })); };
      xhr.onerror = () => reject(new Error("Network error"));
      xhr.send(fd);
    });
  },
  users: () => req<{ users: any[] }>("/api/users"),
  gamblers: () => req<{ players: any[] }>("/api/leaderboard/gamblers"),
  losers: () => req<{ players: any[] }>("/api/leaderboard/losers"),
  getTournament: (id: string) => req<{ tournament: Tournament }>(`/api/tournaments/${id}`),
  createTournament: (channelId: string, entryFee: number, difficulty: string) =>
    req<{ tournament: Tournament }>("/api/tournaments", { method: "POST", body: JSON.stringify({ channelId, entryFee, difficulty }) }),
  notifications: () => req<{ notifications: Notif[]; unread: number }>("/api/notifications"),
  readNotifications: (id?: string) => req<{ ok: boolean; unread: number }>("/api/notifications/read", { method: "POST", body: JSON.stringify(id ? { id } : {}) }),
  settings: () => req<{ settings: Settings }>("/api/me/settings"),
  saveSettings: (settings: Settings) => req("/api/me/settings", { method: "PUT", body: JSON.stringify({ settings }) }),
  profile: () => req("/api/me/profile"),
  uploadAvatar: async (file: File) => {
    const fd = new FormData(); fd.append("file", file, file.name);
    const res = await fetch("/api/me/avatar", { method: "POST", credentials: "include", body: fd });
    const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error ?? "Upload failed"); return d as { avatarUrl: string };
  },
  deleteAvatar: () => req("/api/me/avatar", { method: "DELETE" }),
  updateProfile: (b: { bio?: string | null; socialLinks?: Record<string, string> | null }) => req("/api/me/profile", { method: "PUT", body: JSON.stringify(b) }),
  uploadCover: async (file: File) => {
    const fd = new FormData(); fd.append("file", file, file.name);
    const res = await fetch("/api/me/cover", { method: "POST", credentials: "include", body: fd });
    const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error ?? "Upload failed"); return d as { coverUrl: string };
  },
  deleteCover: () => req("/api/me/cover", { method: "DELETE" }),
  vapidPublicKey: () => req<{ publicKey: string }>("/api/push/vapid-public-key"),
  pushSubscribe: (sub: any) => req("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub) }),
  adminUsers: () => req<{ users: any[] }>("/api/admin/users"),
  createReferral: () => req<{ token: string }>("/api/admin/referral", { method: "POST", body: "{}" }),
  setRole: (id: string, role: string) => req("/api/admin/users/"+id+"/role", { method: "PUT", body: JSON.stringify({ role }) }),
  music: (id: string) => req<MusicState>(`/api/channels/${id}/music`),
  musicSearch: (id: string, q: string) => req<{ results: any[] }>(`/api/channels/${id}/music/search?q=${encodeURIComponent(q)}`),
  queueTrack: (id: string, b: any) => req(`/api/channels/${id}/music`, { method: "POST", body: JSON.stringify(b) }),
  queueFile: async (id: string, file: File, title: string, artist: string, durationSec: number) => {
    const fd = new FormData(); fd.append("file", file, file.name); fd.append("title", title); fd.append("artist", artist); fd.append("durationSec", String(durationSec));
    const res = await fetch(`/api/channels/${id}/music`, { method: "POST", credentials: "include", body: fd });
    const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error ?? "Could not queue track"); return d;
  },
  musicStreamUrl: (queueId: string) => req<{ url: string }>(`/api/music/stream/${queueId}`),
  skipTrack: (ch: string) => req(`/api/channels/${ch}/music/skip`, { method: "POST" }),
  clearQueue: (ch: string) => req(`/api/channels/${ch}/music/clear`, { method: "POST" }),
  reportDuration: (ch: string, qid: string, durationSec: number) => req(`/api/channels/${ch}/music/${qid}/duration`, { method: "POST", body: JSON.stringify({ durationSec }) }),
  startSkipVote: (ch: string) => req<{ poll: MusicPoll }>(`/api/channels/${ch}/music/vote/start`, { method: "POST", body: "{}" }),
  voteSkip: (ch: string, choice: "skip" | "retain") => req<{ poll: MusicPoll }>(`/api/channels/${ch}/music/vote`, { method: "POST", body: JSON.stringify({ choice }) }),
  stage: (id: string) => req<StageState>(`/api/channels/${id}/stage`),
  queueStage: (id: string, b: any) => req(`/api/channels/${id}/stage`, { method: "POST", body: JSON.stringify(b) }),
  stageControl: (id: string, b: any) => req(`/api/channels/${id}/stage/control`, { method: "POST", body: JSON.stringify(b) }),
  removeStage: (id: string, queueId: string) => req(`/api/channels/${id}/stage/${queueId}`, { method: "DELETE" }),
  stageAdvance: (id: string) => req(`/api/channels/${id}/stage/advance`, { method: "POST" }),
};
export const fmtSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

// WebSockets cannot ride the Vercel /api rewrite (Vercel static hosting
// answers wss://<vercel-domain>/ws with 404), so in production the socket
// connects straight to the Render API host. The HttpOnly session cookie is
// scoped to the Vercel domain (set via the /api proxy), so a cross-domain
// socket authenticates with a short-lived ticket instead. Local dev keeps
// the same-origin Vite proxy (/ws -> localhost:8787) and its cookie.
// Override with VITE_WS_URL (e.g. wss://api.example.com or "same").
export async function resolveWsUrl(): Promise<string> {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const envUrl = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  const isLocal = ["localhost", "127.0.0.1", "::1", ""].includes(location.hostname);
  let base: string;
  if (envUrl === "same") base = `${proto}//${location.host}/ws`;
  else if (envUrl) base = envUrl.endsWith("/ws") ? envUrl : `${envUrl.replace(/\/$/, "")}/ws`;
  else if (isLocal || location.protocol !== "https:") base = `${proto}//${location.host}/ws`;
  else base = "wss://ghcclub.onrender.com/ws";
  try {
    const url = new URL(base);
    if (url.host !== location.host) {
      const { ticket } = await api.wsTicket();
      url.searchParams.set("ticket", ticket);
      return url.toString();
    }
  } catch { /* fall through to the raw base URL */ }
  return base;
}
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const initials = (name: string) => name.slice(0, 2).toUpperCase();
export const avatarColor = (name: string) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 45% 42%)`; };

const CLASS_THRESHOLDS: { label: string; requiredExp: number }[] = [
  { label: "S", requiredExp: 3000 }, { label: "A", requiredExp: 1500 }, { label: "B", requiredExp: 750 }, { label: "C", requiredExp: 250 }, { label: "D", requiredExp: 0 },
];
export const userClass = (exp: number): string => {
  for (const c of CLASS_THRESHOLDS) if (exp >= c.requiredExp) return c.label;
  return "D";
};
