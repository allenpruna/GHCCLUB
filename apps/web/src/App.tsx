import { useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import { api, resolveWsUrl, type Channel, type Message, type MusicState, type Notif, type Settings, type StageState, type Tournament, type User, type VoicePeer, type Member } from "./lib/api";
import { VoiceManager } from "./lib/voice";
import AuthModal from "./components/AuthModal";
import Chat from "./components/Chat";
import LeftSidebar, { LockedNotice } from "./components/LeftSidebar";
import RightSidebar from "./components/RightSidebar";
import SettingsModal from "./components/SettingsModal";
import HomePage from "./components/HomePage";
import TypingGame, { type DuelSignal } from "./components/TypingGame";
import ColorGame, { type ColorGameSignal } from "./components/ColorGame";
import { TopPlayerContext, TopGamblerContext } from "./components/Avatar";
import StagePopup from "./components/StagePopup";
import ProfilePopup from "./components/ProfilePopup";

export interface DuelInvite { duelId: string; fromUserId: string; fromUsername: string; wager: number; difficulty: string; expiresAt: number }
export interface DuelSpectate {
  duelId: string; challengerId: string; challengerUsername: string;
  opponentId: string; opponentUsername: string; wager: number; difficulty: string;
  startedAt: number | null; total: number; challengerCompleted: number; opponentCompleted: number;
  status: "running" | "finished";
  winnerUserId?: string | null; winnerUsername?: string | null; loserUsername?: string | null;
  reason?: string; finishedAt?: number;
}

interface Toast { id: number; text: string; icon: string; key?: string }
const toastIcon: Record<string, string> = { join: "👋", leave: "🚪", voice_join: "🎙", voice_leave: "🔇", music_add: "🎵", music_skip: "⏭", music_vote: "🗳️", level_up: "⭐", notification: "🔔" };

export default function App() {
  const [me, setMe] = useState<User | null>(null);
  const [booted, setBooted] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeId, setActiveId] = useState<string>("class_d");
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [channelUsers, setChannelUsers] = useState<Record<string, { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]>>({});
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [viewUser, setViewUser] = useState<User | null>(null);
  const [topGamblerName, setTopGamblerName] = useState<string | null>(null); // #1 by net game EXP (lowercase username)
  const [voicePeers, setVoicePeers] = useState<VoicePeer[]>([]); // peers in MY voice room (mesh sync + call UI)
  const [channelVoicePeers, setChannelVoicePeers] = useState<VoicePeer[]>([]); // peers in the viewed text channel's voice room
  const [voiceChannelId, setVoiceChannelId] = useState<string | null>(null); // room I'm connected to, wherever I navigate
  const [speakingIds, setSpeakingIds] = useState<string[]>([]);
  const [inVoice, setInVoice] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [music, setMusic] = useState<MusicState>({ nowPlaying: null, queue: [], poll: null });
  const [stage, setStage] = useState<StageState | null>(null);
  const [showStage, setShowStage] = useState(false);
  const [stageMinimized, setStageMinimized] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<Notif[]>([]);
  const [notifUnread, setNotifUnread] = useState(0);
  const [focusMsgId, setFocusMsgId] = useState<string | null>(null);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [showSettings, setShowSettings] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null);
  const [connState, setConnState] = useState<"ok" | "bad" | "connecting">("connecting");
  const [welcome, setWelcome] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [lockedView, setLockedView] = useState<Channel | null>(null);
  const [view, setView] = useState<"home" | "chat">("home"); // everyone starts on Home, in no channel
  const [showGame, setShowGame] = useState(false);
  const [showColorGame, setShowColorGame] = useState(false);
  const [duelInvite, setDuelInvite] = useState<DuelInvite | null>(null);
  const [duelSignal, setDuelSignal] = useState<DuelSignal | null>(null);
  const [acceptedDuelId, setAcceptedDuelId] = useState<string | null>(null);
  const [tournaments, setTournaments] = useState<Record<string, Tournament>>({});
  const [tournamentSignal, setTournamentSignal] = useState<DuelSignal | null>(null);
  const [acceptedTournamentId, setAcceptedTournamentId] = useState<string | null>(null);
  const [colorGameSignal, setColorGameSignal] = useState<ColorGameSignal | null>(null);
  const [acceptedGameId, setAcceptedGameId] = useState<string | null>(null);
  const [spectateList, setSpectateList] = useState<DuelSpectate[]>([]);
  const [dismissedSpectate, setDismissedSpectate] = useState<string[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const wsAttemptRef = useRef(0);
  const voiceRef = useRef<VoiceManager | null>(null);
  const voiceChannelRef = useRef<string | null>(null); // mirror of voiceChannelId for the WS handler closure
  const voiceStartingRef = useRef(false); // ignore toggle clicks while a mic prompt/join is in flight
  const channelVoiceForRef = useRef<string | null>(null); // channel channelVoicePeers belongs to
  const voiceContainerRef = useRef<HTMLDivElement | null>(null);
  const activeIdRef = useRef(activeId); activeIdRef.current = activeId;
  const viewRef = useRef(view); viewRef.current = view;
  const meRef = useRef<User | null>(null); meRef.current = me;
  const desktopNotifyRef = useRef(0);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const msgCacheRef = useRef<Map<string, { messages: Message[]; hasMore: boolean }>>(new Map());
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const showGameRef = useRef(showGame); showGameRef.current = showGame;
  const showColorGameRef = useRef(false); showColorGameRef.current = false;

  const activeChannel = channels.find((c) => c.id === activeId) ?? channels[0];

  const pushToast = useCallback((text: string, kind: string, key?: string) => {
    if (settingsRef.current.messageNotifications === false) return;
    const id = Date.now() + Math.random();
    setToasts((t) => {
      const filtered = key ? t.filter((x) => x.key !== key) : t;
      return [...filtered.slice(-3), { id, text, icon: toastIcon[kind] ?? "🔔", key }];
    });
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000); // exactly 5s
  }, []);

  const refreshChannels = useCallback(async () => {
    const r = await api.channels();
    setChannels(r.channels);
    return r.channels;
  }, []);
  const refreshUsers = useCallback(async () => {
    try { const r = await api.users(); setAllUsers(r.users); } catch {}
    try { const g = await api.gamblers(); setTopGamblerName(g.players?.[0]?.username?.toLowerCase() ?? null); } catch {}
  }, []);
  const refreshMusic = useCallback(async (id?: string) => {
    try { const r = await api.music(id ?? activeIdRef.current); setMusic(r); } catch {}
  }, []);
  const fetchNotifications = useCallback(async () => {
    try { const r = await api.notifications(); setNotifications(r.notifications); setNotifUnread(r.unread); } catch {}
  }, []);

  const connectWS = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState <= 1) return;
    const attempt = ++wsAttemptRef.current;
    void (async () => {
    if (wsRef.current && wsRef.current.readyState <= 1) return;
    let ws: WebSocket;
    try {
      const url = await resolveWsUrl();
      if (attempt !== wsAttemptRef.current) return;
      if (wsRef.current && wsRef.current.readyState <= 1) return;
      ws = new WebSocket(url);
    } catch {
      if (attempt === wsAttemptRef.current) reconnectRef.current = setTimeout(() => connectWS(), 3000);
      return;
    }
    wsRef.current = ws;
    ws.onopen = () => {
      setConnState("ok");
      // Only join a channel while actually inside its chatbox — Home means no membership.
      if (viewRef.current === "chat") ws.send(JSON.stringify({ type: "join_channel", channelId: activeIdRef.current }));
      // Voice persists across navigation (and socket reconnects) until explicit leave:
      // re-join the room on the fresh socket; the mic stream is reused by VoiceManager.
      if (voiceChannelRef.current) void voiceRef.current?.start(voiceChannelRef.current, settingsRef.current.micDeviceId).catch(() => {});
    };
    ws.onmessage = async (ev) => {
      let msg: any; try { msg = JSON.parse(ev.data); } catch { return; }
      switch (msg.type) {
        case "hello": break;
        case "message": {
          const m = msg.message as Message;
          setMessages((p) => {
            if (p.some((x) => x.id === m.id || (m.clientMsgId && x.clientMsgId === m.clientMsgId))) {
              return p.map((x) => (x.id === m.id || (m.clientMsgId && x.clientMsgId === m.clientMsgId) ? { ...x, ...m, pending: false } : x));
            }
            return [...p, m];
          });
          if (m.userId !== meRef.current?.id && msg.channelId === activeIdRef.current) {
            const el = document.querySelector(".messages") as HTMLDivElement | null;
            const near = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 140 : true;
            if (!near) setUnread((n) => n + 1);
            if (settingsRef.current.soundNotifications !== false && document.hidden) blip();
            if (settingsRef.current.desktopNotifications && settingsRef.current.desktopNotificationMode === "all" && document.hidden && m.userId !== meRef.current?.id) {
              desktopNotify(m.username, m.content);
            }
          }
          break;
        }
        case "presence": if (msg.channelId === activeIdRef.current) setMembers(msg.members); break;
        case "channel_presence": setChannelUsers(msg.channels ?? {}); break;
        case "voice_peers": {
          // My room's list drives mesh sync wherever I am (Home included); the viewed
          // channel's list only drives that channel's sidebar voice section.
          if (msg.channelId === voiceChannelRef.current) { setVoicePeers(msg.peers); voiceRef.current?.syncPeers(msg.peers); }
          if (msg.channelId === activeIdRef.current) { channelVoiceForRef.current = msg.channelId; setChannelVoicePeers(msg.peers); }
          break;
        }
        case "signal": void voiceRef.current?.handleSignal(msg.fromUserId, msg); break;
        case "notify": pushToast(msg.text, msg.kind, `${msg.kind}:${msg.userId}`); if (msg.kind.startsWith("voice")) refreshUsers(); break;
        case "music": if (msg.channelId === activeIdRef.current) setMusic({ nowPlaying: msg.nowPlaying, queue: msg.queue, poll: msg.poll ?? null }); break;
        case "stage": if (msg.channelId === activeIdRef.current) setStage({ nowPlaying: msg.nowPlaying, queue: msg.queue ?? [] }); break;
        case "notification": {
          const n = msg.notification as Notif;
          if (n) {
            setNotifications((p) => [n, ...p.filter((x) => x.id !== n.id)].slice(0, 50));
            setNotifUnread((c) => c + 1);
            if (n.channelId !== activeIdRef.current || viewRef.current !== "chat") pushToast(`${n.actorUsername} mentioned you`, "notification");
            if (document.hidden && settingsRef.current.soundNotifications !== false) blip();
            if (settingsRef.current.desktopNotifications && (settingsRef.current.desktopNotificationMode === "mentions" || settingsRef.current.desktopNotificationMode === "all") && document.hidden) {
              desktopNotify(`${n.actorUsername} mentioned you`, n.preview);
            }
          }
          break;
        }
        case "typing": if (msg.channelId === activeIdRef.current) { setTypingUser(msg.username); setTimeout(() => setTypingUser(null), 2500); } break;
        case "exp": {
          const u = meRef.current;
          if (u) setMe({ ...u, exp: msg.exp, level: msg.level });
          break;
        }
        case "level_up": pushToast(`You reached level ${msg.level}!`, "level_up"); if (meRef.current) setMe({ ...meRef.current, level: msg.level, exp: msg.exp ?? meRef.current.exp }); break;
        case "channels_updated": void refreshChannels(); pushToast("A new class unlocked for you!", "level_up"); break;
        case "pong": break;
        case "duel_spectate_start": case "duel_spectate_progress": case "duel_spectate_finish": {
          const myId = meRef.current?.id;
          // Belt-and-braces: the server already excludes duelists, but never spectate your own duel.
          if (myId && (msg.challengerId === myId || msg.opponentId === myId)) break;
          if (msg.type === "duel_spectate_progress") {
            setSpectateList((p) => p.map((d) => {
              if (d.duelId !== msg.duelId || d.status !== "running") return d;
              if (msg.userId === d.challengerId) return { ...d, challengerCompleted: Math.max(d.challengerCompleted, msg.completed ?? 0), total: msg.total ?? d.total };
              if (msg.userId === d.opponentId) return { ...d, opponentCompleted: Math.max(d.opponentCompleted, msg.completed ?? 0), total: msg.total ?? d.total };
              return d;
            }));
          } else if (msg.type === "duel_spectate_start") {
            const incoming: DuelSpectate = {
              duelId: msg.duelId, challengerId: msg.challengerId, challengerUsername: msg.challengerUsername,
              opponentId: msg.opponentId, opponentUsername: msg.opponentUsername, wager: msg.wager,
              difficulty: msg.difficulty, startedAt: msg.startedAt ?? null, total: msg.total ?? 0,
              challengerCompleted: msg.challengerCompleted ?? 0, opponentCompleted: msg.opponentCompleted ?? 0,
              status: "running",
            };
            setSpectateList((p) => {
              const ex = p.find((d) => d.duelId === incoming.duelId);
              if (!ex) return [...p.filter((d) => d.status === "running"), incoming];
              return p.map((d) => d.duelId === incoming.duelId
                ? { ...incoming, challengerCompleted: Math.max(incoming.challengerCompleted, d.challengerCompleted), opponentCompleted: Math.max(incoming.opponentCompleted, d.opponentCompleted) }
                : d);
            });
          } else {
            const incoming: DuelSpectate = {
              duelId: msg.duelId, challengerId: msg.challengerId, challengerUsername: msg.challengerUsername,
              opponentId: msg.opponentId, opponentUsername: msg.opponentUsername, wager: msg.wager,
              difficulty: msg.difficulty, startedAt: msg.startedAt ?? null, total: msg.total ?? 0,
              challengerCompleted: msg.challengerCompleted ?? 0, opponentCompleted: msg.opponentCompleted ?? 0,
              status: "finished", winnerUserId: msg.winnerUserId ?? null, winnerUsername: msg.winnerUsername ?? null,
              loserUsername: msg.loserUsername ?? null, reason: msg.reason, finishedAt: msg.finishedAt ?? Date.now(),
            };
            setSpectateList((p) => {
              const ex = p.find((d) => d.duelId === incoming.duelId);
              if (!ex) return [...p, incoming];
              return p.map((d) => d.duelId === incoming.duelId
                ? { ...incoming, challengerCompleted: Math.max(incoming.challengerCompleted, d.challengerCompleted), opponentCompleted: Math.max(incoming.opponentCompleted, d.opponentCompleted) }
                : d);
            });
            const finishedId = msg.duelId as string;
            setTimeout(() => setSpectateList((p) => p.filter((d) => d.duelId !== finishedId)), 8000);
          }
          break;
        }
        case "tournament_update": {
          const t = msg.tournament as Tournament;
          if (t?.id) setTournaments((p) => ({ ...p, [t.id]: t }));
          break;
        }
        case "tournament_start": {
          setTournamentSignal({ nonce: Date.now() + Math.random(), ...msg });
          // Entrants get the race auto-opened so nobody misses the start.
          setAcceptedTournamentId(msg.tournamentId);
          setShowGame(true);
          break;
        }
        case "tournament_progress": {
          setTournamentSignal({ nonce: Date.now() + Math.random(), ...msg });
          break;
        }
        case "tournament_finish": {
          setTournamentSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showGameRef.current) {
            if (msg.status === "forfeited") pushToast("You forfeited the tournament", "notification");
            else if (msg.winnerId === meRef.current?.id) pushToast(`🏆 You won the tournament (+${msg.pot} EXP)`, "notification");
            else if (msg.winnerId) pushToast(`${msg.winnerUsername} won the tournament`, "notification");
            else pushToast("Tournament timed out — entry fees refunded", "notification");
          }
          break;
        }
        case "tournament_cancelled": {
          setTournamentSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showGameRef.current) pushToast("Tournament cancelled — entry fee refunded", "notification");
          break;
        }
        case "tournament_error": {
          setTournamentSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showGameRef.current && msg.error) pushToast(msg.error, "error");
          break;
        }
        case "color_game_created": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          setAcceptedGameId(msg.gameId);
          setShowColorGame(true);
          break;
        }
        case "color_game_bet_accepted": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          break;
        }
        case "color_game_start": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          break;
        }
        case "color_game_dice": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          break;
        }
        case "color_game_finish": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showColorGameRef.current) {
            if (msg.winnings > 0) pushToast(`🎨 Color Game: You won +${msg.winnings} EXP!`, "notification");
            else if (msg.totalBet > 0) pushToast(`🎨 Color Game: You lost ${msg.totalBet} EXP`, "notification");
            else pushToast("🎨 Color Game finished", "notification");
          }
          break;
        }
        case "color_game_vote_start": case "color_game_vote_update": case "color_game_vote_end":
        case "color_game_new_round": case "color_game_auto_stop": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          break;
        }
        case "color_game_cancelled": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showColorGameRef.current) pushToast("Color Game cancelled", "notification");
          break;
        }
        case "color_game_error": {
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (!showColorGameRef.current && msg.error) pushToast(msg.error, "error");
          break;
        }
        case "color_game_state": {
          // User joined a channel with an active color game - open it.
          // A "results" snapshot is an ended game — don't resurrect its popup.
          setColorGameSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (msg.status !== "results") {
            setAcceptedGameId(msg.gameId);
            setShowColorGame(true);
          }
          break;
        }
        case "duel_invite": {
          setDuelInvite({ duelId: msg.duelId, fromUserId: msg.fromUserId, fromUsername: msg.fromUsername, wager: msg.wager, difficulty: msg.difficulty, expiresAt: msg.expiresAt });
          if (document.hidden && settingsRef.current.soundNotifications !== false) blip();
          break;
        }
        case "duel_invited": case "duel_start": case "duel_declined": case "duel_expired":
        case "duel_cancelled": case "duel_progress": case "duel_finish": case "duel_draw": case "duel_error": {
          setDuelSignal({ nonce: Date.now() + Math.random(), ...msg });
          if (msg.type === "duel_start" || msg.type === "duel_expired" || msg.type === "duel_cancelled")
            setDuelInvite((p) => (p?.duelId === msg.duelId ? null : p));
          // If Wordsmith isn't open, surface the outcome as a toast instead.
          if (!showGameRef.current) {
            if (msg.type === "duel_invited") pushToast(`⚔️ Duel invite sent to ${msg.toUsername} (${msg.wager} EXP, ${msg.difficulty})`, "notification");
            else if (msg.type === "duel_declined") pushToast(`${msg.byUsername} declined your duel invite`, "notification");
            else if (msg.type === "duel_expired") pushToast("Your duel invite expired — no EXP wagered", "notification");
            else if (msg.type === "duel_cancelled") pushToast(`${msg.byUsername} cancelled the duel invite`, "notification");
            else if (msg.type === "duel_finish") pushToast(msg.winnerUserId === meRef.current?.id ? `🏆 You won the duel (+${msg.wager} EXP)` : `${msg.winnerUsername} won the duel (-${msg.wager} EXP)`, "notification");
            else if (msg.type === "duel_draw") pushToast("Duel timed out — wagers refunded", "notification");
            else if (msg.type === "duel_error" && msg.error) pushToast(msg.error, "error");
          }
          break;
        }
        case "error": if (msg.error) pushToast(msg.error, "error"); break;
      }
    };
    ws.onclose = () => {
      if (attempt !== wsAttemptRef.current) return;
      setConnState("bad");
      reconnectRef.current = setTimeout(connectWS, 3000);
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
    })();
  }, [pushToast, refreshChannels, refreshUsers]);

  const sendWS = useCallback((m: any) => { const ws = wsRef.current; if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }, []);

  // Boot: session check.
  useEffect(() => {
    (async () => {
      try {
        const r = await api.me(); setMe(r.user);
      } catch { /* unauthenticated */ } finally { setBooted(true); }
    })();
  }, []);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => document.documentElement.style.setProperty("--vvh", `${vv.height}px`);
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.documentElement.style.removeProperty("--vvh");
    };
  }, []);

  useEffect(() => {
    if (!me) return;
    void refreshChannels();
    void fetchNotifications();
    api.settings().then((r) => setSettings(r.settings)).catch(() => {});
    if (!voiceContainerRef.current) { const d = document.createElement("div"); d.style.display = "none"; document.body.appendChild(d); voiceContainerRef.current = d; }
    connectWS();
    const hb = setInterval(() => sendWS({ type: "ping" }), 20_000);
    const up = setInterval(refreshUsers, 30_000); void refreshUsers();
    // Fallback while the socket is down (e.g. blocked network): REST still
    // works via the /api proxy, so poll the latest page and merge unseen
    // messages instead of leaving other people's messages invisible.
    const poll = setInterval(async () => {
      if (wsRef.current?.readyState === 1 || viewRef.current !== "chat") return;
      const chId = activeIdRef.current;
      try {
        const r = await api.messages(chId);
        setMessages((p) => {
          if (activeIdRef.current !== chId) return p;
          const out = [...p];
          for (const m of r.messages) {
            const idx = out.findIndex((x) => x.id === m.id || (m.clientMsgId && x.clientMsgId === m.clientMsgId));
            if (idx >= 0) out[idx] = { ...out[idx], ...m, pending: false, failed: undefined };
            else out.push(m);
          }
          return out;
        });
      } catch { /* retry next tick */ }
    }, 5000);
    return () => { wsAttemptRef.current++; clearInterval(hb); clearInterval(up); clearInterval(poll); if (reconnectRef.current) clearTimeout(reconnectRef.current); wsRef.current?.close(); wsRef.current = null; };
  }, [me?.id]); // eslint-disable-line

  // Channel switching: preserve cache, fetch newest 20. Runs only inside chat view.
  useEffect(() => {
    if (!me || view !== "chat" || lockedView) return;
    const cached = msgCacheRef.current.get(activeId);
    if (cached) { setMessages(cached.messages); setHasMore(cached.hasMore); }
    if (channelVoiceForRef.current !== activeId) setChannelVoicePeers([]); // stale sidebar list from another channel; join_channel reply refills it
    sendWS({ type: "join_channel", channelId: activeId });
    void refreshMusic(activeId);
    void refreshUsers();
    api.messages(activeId).then((r) => {
      setMessages((prev) => {
        // Merge fresh page below any pending locals.
        const pending = prev.filter((m) => m.pending || m.failed);
        const merged = [...r.messages, ...pending.filter((p) => !r.messages.some((n) => n.clientMsgId === p.clientMsgId))];
        msgCacheRef.current.set(activeId, { messages: merged, hasMore: r.hasMore });
        return merged;
      });
      setHasMore(r.hasMore);
    }).catch((e: any) => {
      if (e.status === 403) { const ch = channels.find((c) => c.id === activeId); if (ch) setLockedView(ch); }
    });
    setUnread(0);
  }, [activeId, me?.id, view]); // eslint-disable-line

  useEffect(() => {
    msgCacheRef.current.set(activeId, { messages, hasMore });
  }, [messages, hasMore, activeId]);

  function blip() {
    try {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = 0.12;
      master.connect(ctx.destination);

      // Soft chime / pluck like Discord or Messenger — quick attack, fast decay.
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const env = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 1800;

      osc1.frequency.setValueAtTime(987.77, ctx.currentTime); // B5
      osc2.frequency.setValueAtTime(1318.51, ctx.currentTime); // E6
      osc1.type = "sine";
      osc2.type = "sine";

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(env);
      env.connect(master);

      env.gain.setValueAtTime(0, ctx.currentTime);
      env.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 0.02);
      env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

      osc1.start(ctx.currentTime);
      osc2.start(ctx.currentTime);
      osc1.stop(ctx.currentTime + 0.4);
      osc2.stop(ctx.currentTime + 0.4);
    } catch {}
  }

  function desktopNotify(title: string, body: string) {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    const now = Date.now();
    if (now - desktopNotifyRef.current < 1500) return; // dedupe mention ws + notification ws
    desktopNotifyRef.current = now;
    try { new Notification(title, { body: body.slice(0, 200), icon: "/favicon.ico" }); } catch {}
  }

  function selectChannel(c: Channel) {
    setLeftOpen(false);
    if (!c.unlocked) { setLockedView(c); return; }
    setLockedView(null);
    if (viewRef.current === "chat" && activeIdRef.current !== c.id)
      sendWS({ type: "leave_channel", channelId: activeIdRef.current });
    setActiveId(c.id);
    setView("chat");
  }
  function goHome() {
    // Voice is app-level: navigating Home leaves the text channel, not the call.
    if (viewRef.current === "chat") sendWS({ type: "leave_channel", channelId: activeIdRef.current });
    setLockedView(null);
    setView("home");
    setLeftOpen(false); setRightOpen(false);
  }

  const ensureVoice = useCallback(async () => {
    if (!voiceRef.current && voiceContainerRef.current && meRef.current) {
      voiceRef.current = new VoiceManager(sendWS, meRef.current.id, voiceContainerRef.current);
      voiceRef.current.onSpeaking = (userId, speaking) => setSpeakingIds((prev) => speaking ? (prev.includes(userId) ? prev : [...prev, userId]) : prev.filter((x) => x !== userId));
      if (settingsRef.current.speakerDeviceId) void voiceRef.current.setSpeaker(settingsRef.current.speakerDeviceId);
    }
    return voiceRef.current!;
  }, [sendWS]);

  async function toggleVoice() {
    setVoiceError("");
    const targetId = activeIdRef.current;
    // Clicking the room I'm already in leaves it; clicking another channel's room
    // moves the call there (mic/peers are re-synced by the voice_peers handler).
    if (voiceStartingRef.current) return;
    if (voiceChannelRef.current === targetId) { leaveVoice(); return; }
    const prevVoiceId = voiceChannelRef.current;
    voiceStartingRef.current = true;
    try {
      const vm = await ensureVoice();
      // Record the target room before starting so the server's voice_peers reply is
      // accepted as mine even if the viewed channel changes during mic capture.
      voiceChannelRef.current = targetId; setVoiceChannelId(targetId);
      await vm.start(targetId, settingsRef.current.micDeviceId);
      setInVoice(true);
      if (!prevVoiceId) {
        if (settingsRef.current.micMutedByDefault) { vm.setMuted(true); setMuted(true); }
      } else {
        // Server resets mute/deafen on (re)join — re-assert the call's current state.
        vm.setDeafened(deafened); vm.setMuted(deafened ? true : muted);
      }
      if (settingsRef.current.speakerDeviceId) await vm.setSpeaker(settingsRef.current.speakerDeviceId);
    } catch (e: any) {
      if (voiceChannelRef.current === targetId) { voiceChannelRef.current = prevVoiceId; setVoiceChannelId(prevVoiceId); }
      const name = e?.name ?? "";
      setVoiceError(
        name === "NotAllowedError" ? "Microphone access was blocked. Allow microphone permission in your browser's site settings, then try again."
        : name === "NotFoundError" ? "No microphone was found. Connect a microphone and try again."
        : name === "OverconstrainedError" ? "Your selected microphone is unavailable. Choose a microphone in Settings, then try again."
        : name === "NotReadableError" ? "Your microphone is busy or in use by another app. Close other apps using it, then try again."
        : name === "NotSupportedError" ? "Microphone access isn't available here. Open the site over HTTPS (or on localhost) in a current browser."
        : `Failed to access the microphone${name ? ` (${name})` : ""}. Please try again.`,
      );
    } finally { voiceStartingRef.current = false; }
  }
  function leaveVoice() { voiceRef.current?.stop(); voiceChannelRef.current = null; setVoiceChannelId(null); setInVoice(false); setMuted(false); setDeafened(false); setVoicePeers([]); setSpeakingIds([]); sendWS({ type: "voice_leave" }); }
  function toggleMute() { const n = !muted; setMuted(n); voiceRef.current?.setMuted(n); }
  function toggleDeafen() { const n = !deafened; setDeafened(n); voiceRef.current?.setDeafened(n); }

  async function handleLogout() {
    leaveVoice();
    wsAttemptRef.current++;
    try { wsRef.current?.close(); } catch {}
    await api.logout().catch(() => {});
    setMe(null); setView("home"); setLockedView(null); setShowSettings(false); setShowProfile(false); setMessages([]); setChannels([]);
    setShowGame(false); setDuelInvite(null); setAcceptedDuelId(null); setDuelSignal(null);
  }
  async function saveSettings(s: Settings) {
    setSettings(s);
    try { await api.saveSettings(s); } catch {}
    if (voiceRef.current && s.speakerDeviceId) void voiceRef.current.setSpeaker(s.speakerDeviceId);
    if (voiceRef.current && s.micDeviceId && inVoice) void voiceRef.current.switchMic(s.micDeviceId).catch(() => {});
  }

  const markNotifRead = useCallback(async (id?: string) => {
    try {
      const r = await api.readNotifications(id);
      setNotifUnread(r.unread);
      setNotifications((p) => p.map((n) => (id && n.id !== id) || n.readAt ? n : { ...n, readAt: new Date().toISOString() }));
    } catch {}
  }, []);
  const openNotification = useCallback((n: Notif) => {
    void markNotifRead(n.id);
    setLockedView(null);
    setActiveId(n.channelId);
    setView("chat");
    setLeftOpen(false);
    setFocusMsgId(n.messageId);
    if (n.messageId) { const mid = n.messageId; setTimeout(() => setFocusMsgId((cur) => (cur === mid ? null : cur)), 5000); }
  }, [markNotifRead]);

  const castPollVote = useCallback(async (choice: "skip" | "retain") => {
    try { await api.voteSkip(activeIdRef.current, choice); void refreshMusic(activeIdRef.current); }
    catch (e: any) { pushToast(e.message ?? "Vote failed", "error"); void refreshMusic(activeIdRef.current); }
  }, [pushToast, refreshMusic]);

  function handleAvatarChange(url: string | null) {
    if (meRef.current) setMe({ ...meRef.current, avatarUrl: url });
    void refreshUsers();
  }

  useEffect(() => { document.documentElement.classList.toggle("compact", !!settings.compact); }, [settings.compact]);
  useEffect(() => { document.documentElement.classList.toggle("reduce-motion", !!settings.reduceMotion); }, [settings.reduceMotion]);

  const openWordsmith = (acceptedId: string | null) => {
    setAcceptedDuelId(acceptedId);
    if (!acceptedId) { setDuelSignal(null); setTournamentSignal(null); setAcceptedTournamentId(null); } // drop stale signals so a fresh mount can't replay them
    setShowGame(true);
  };
  const openColorGame = (acceptedId: string | null) => {
    setAcceptedGameId(acceptedId);
    if (!acceptedId) { setColorGameSignal(null); } // drop stale signals
    setShowColorGame(true);
  };
  const acceptDuelInvite = () => {
    if (!duelInvite) return;
    const id = duelInvite.duelId;
    sendWS({ type: "duel_accept", duelId: id });
    setDuelInvite(null);
    openWordsmith(id); // duel_start (forwarded as a signal) starts the race in TypingGame
  };
  const declineDuelInvite = () => {
    if (!duelInvite) return;
    sendWS({ type: "duel_decline", duelId: duelInvite.duelId });
    setDuelInvite(null); // initiator gets a duel_declined notice/toast server-side
  };

  if (!booted) return <div style={{ display: "grid", placeItems: "center", height: "100vh", color: "var(--muted)" }}>Entering the chatroom…</div>;
  if (!me) return <AuthModal onAuth={(u) => { setMe(u); setWelcome(true); setTimeout(() => setWelcome(false), 6000); }} />;

  const duelInvitePopup = duelInvite ? (
    <DuelInvitePopup invite={duelInvite} myExp={me.exp} onAccept={acceptDuelInvite} onDecline={declineDuelInvite} onExpire={() => setDuelInvite((p) => (p?.duelId === duelInvite.duelId ? null : p))} />
  ) : null;
  const visibleSpectate = spectateList.find((d) => !dismissedSpectate.includes(d.duelId)) ?? null;
  const spectatePopup = visibleSpectate ? (
    <DuelSpectatePopup duel={visibleSpectate} onDismiss={() => setDismissedSpectate((p) => [...p, visibleSpectate.duelId])} />
  ) : null;
  const wordsmith = showGame ? (
    <TypingGame key="wordsmith" me={me} sendWS={sendWS} wsOpen={connState === "ok"}
      duelSignal={duelSignal} acceptedDuelId={acceptedDuelId}
      tournamentSignal={tournamentSignal} acceptedTournamentId={acceptedTournamentId} channelId={activeId}
      onExpChange={(exp, level) => setMe((u) => (u ? { ...u, exp, level } : u))}
      onClose={() => setShowGame(false)} />
  ) : null;
  const colorGame = showColorGame ? (
    <ColorGame key="colorgame" me={me} sendWS={sendWS} wsOpen={connState === "ok"}
      colorGameSignal={colorGameSignal} acceptedGameId={acceptedGameId} channelId={activeId}
      onExpChange={(exp, level) => setMe((u) => (u ? { ...u, exp, level } : u))}
      onClose={() => { setShowColorGame(false); setColorGameSignal(null); setAcceptedGameId(null); }} />
  ) : null;
  // Current #1 player by EXP (creator excluded) — their avatar gets the crown/gold treatment site-wide.
  const topPlayerName = [...allUsers]
    .filter((u) => u.role !== "creator")
    .sort((a, b) => ((b.exp ?? 0) - (a.exp ?? 0)) || String(a.username).localeCompare(String(b.username)))[0]?.username?.toLowerCase() ?? null;

  if (view === "home") {
    return (
      <TopPlayerContext.Provider value={topPlayerName}>
      <TopGamblerContext.Provider value={topGamblerName}>
      <>
        {duelInvitePopup}
        {spectatePopup}
        {wordsmith}
        {lockedView ? (
          <div className="home-shell">
            <div style={{ flex: 1, display: "grid", placeItems: "center" }}>
              <LockedNotice channel={lockedView} me={me} onExplore={() => setLockedView(null)} backLabel="Back to all classes" />
            </div>
          </div>
        ) : (
          <HomePage me={me} channels={channels} channelUsers={channelUsers}
            onEnter={(c) => selectChannel(c)} onLocked={(c) => setLockedView(c)}
            onProfile={() => setShowProfile(true)} onSettings={() => setShowSettings(true)} onLogout={() => void handleLogout()}
            onProfileChange={async () => { const d = await api.me(); setMe(d.user); }}
            onViewUser={(u: User) => setViewUser(u)}
            allUsers={allUsers}
            notifications={notifications} notifUnread={notifUnread} onOpenNotification={openNotification} onMarkAllNotifications={() => void markNotifRead()} />
        )}
        {inVoice && (
          <div className="home-voice-bar" aria-label="Voice controls">
            <span className="vc-status"><span className="dot" />🎙 Voice — {channels.find((c) => c.id === voiceChannelId)?.display_name ?? "connected"} · {voicePeers.length} connected</span>
            <button className={`voice-btn${muted ? " muted" : ""}`} onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"}>{muted ? "🔇" : "🎤"}</button>
            <button className={`voice-btn${deafened ? " deafened" : ""}`} onClick={toggleDeafen} aria-label={deafened ? "Undeafen" : "Deafen"} title={deafened ? "Undeafen" : "Deafen"}>{deafened ? "🔇" : "🔊"}</button>
            <button className="voice-btn leave" onClick={leaveVoice} aria-label="Leave call" title="Leave call">📞</button>
          </div>
        )}
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => <div key={t.id} className="toast"><span className="ticon">{t.icon}</span><span>{t.text}</span></div>)}
        </div>
        {welcome && (
          <div className="toasts" style={{ top: 76, right: 16 }}>
            <div className="toast"><span className="ticon">👋</span><span>Welcome, {me.username}. Pick a classroom below — Class D is open to you.</span></div>
          </div>
        )}
        {showSettings && <SettingsModal me={me} settings={settings} onSave={(s) => void saveSettings(s)} onClose={() => setShowSettings(false)} onLogout={() => void handleLogout()} onAvatarChange={handleAvatarChange} />}
        {showProfile && <SettingsModal me={me} settings={settings} onSave={(s) => void saveSettings(s)} onClose={() => setShowProfile(false)} onLogout={() => void handleLogout()} initialTab="profile" onAvatarChange={handleAvatarChange} />}
      </>
      </TopGamblerContext.Provider>
      </TopPlayerContext.Provider>
    );
  }

  return (
    <TopPlayerContext.Provider value={topPlayerName}>
    <TopGamblerContext.Provider value={topGamblerName}>
    <div className="app">
      {duelInvitePopup}
      {spectatePopup}
      {wordsmith}
      {viewUser && <ProfilePopup key={viewUser.id} open={true} user={viewUser} me={me} onClose={() => setViewUser(null)} />}
      {(leftOpen || rightOpen) && <div className="drawer-backdrop" onClick={() => { setLeftOpen(false); setRightOpen(false); }} />}
      <aside className={`col-left${leftOpen ? " open" : ""}`} aria-label="Channels">
        <LeftSidebar channels={channels} channelUsers={channelUsers} activeId={activeId} me={me} onSelect={(c) => void selectChannel(c)}
          inVoice={inVoice} muted={muted} deafened={deafened}
          onToggleMute={toggleMute} onToggleDeafen={toggleDeafen} onLeaveVoice={leaveVoice}
          onProfile={() => setShowProfile(true)} onSettings={() => setShowSettings(true)} onHome={goHome} isHome={false}
          onProfileChange={async () => { const d = await api.me(); setMe(d.user); }}
          onWordsmith={() => { setLeftOpen(false); openWordsmith(null); }}
          onColorGame={() => { setLeftOpen(false); openColorGame(null); }}
          onStage={() => setShowStage(true)}
          notifications={notifications} notifUnread={notifUnread} onOpenNotification={openNotification} onMarkAllNotifications={() => void markNotifRead()} />
      </aside>

      <main className="col-center">
        <div className="mobile-header mobile-only">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button className="icon-btn mobile-only" aria-label="Open channels" onClick={() => setLeftOpen(true)}>☰</button>
            {activeChannel && <span className="mobile-only" style={{ fontSize: 16, fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, textAlign: "center" }}>{activeChannel.display_name}</span>}
            <button className="icon-btn mobile-only" aria-label="Open members and media" onClick={() => setRightOpen(true)}>👥</button>
          </div>
        </div>
        {inVoice && (
          <div className="mobile-call-controls" style={{ padding: "8px 10px", flexDirection: "column", gap: 8, alignItems: "center" }}>
            <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
              {voicePeers.map((p) => (
                <div key={p.userId} style={{ width: 36, height: 36, borderRadius: "50%", background: "var(--panel)", border: "2px solid var(--bg)", display: "grid", placeItems: "center", fontSize: 14, fontWeight: 700, color: "var(--accent)", overflow: "hidden" }}>
                  {p.avatarUrl ? <img src={p.avatarUrl} alt={p.username} style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "50%" }} /> : p.username[0].toUpperCase()}
                  {p.muted && <span style={{ position: "absolute", bottom: -2, right: -2, background: "var(--danger)", color: "#fff", borderRadius: "50%", width: 14, height: 14, fontSize: 10, display: "grid", placeItems: "center" }}>🔇</span>}
                  {p.deafened && <span style={{ position: "absolute", bottom: -2, left: -2, background: "var(--warn)", color: "#000", borderRadius: "50%", width: 14, height: 14, fontSize: 10, display: "grid", placeItems: "center" }}>🔇</span>}
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 12, justifyContent: "center", width: "100%" }}>
              <button className={`voice-btn${muted ? " muted" : ""}`} onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} style={{ flex: 1, maxWidth: 100 }}>{muted ? "🔇" : "🎤"}</button>
              <button className={`voice-btn${deafened ? " deafened" : ""}`} onClick={toggleDeafen} aria-label={deafened ? "Undeafen" : "Deafen"} style={{ flex: 1, maxWidth: 100 }}>{deafened ? "🔇" : "🔊"}</button>
              <button className="voice-btn leave" onClick={leaveVoice} aria-label="Leave call" style={{ flex: 1, maxWidth: 100 }}>📞</button>
            </div>
          </div>
        )}
        {lockedView ? (
          <LockedNotice channel={lockedView} me={me} onExplore={() => { setLockedView(null); setActiveId("class_d"); }} />
        ) : activeChannel ? (
          <Chat channel={activeChannel} me={me} messages={messages} setMessages={setMessages}
            hasMore={hasMore} setHasMore={setHasMore} unread={unread} setUnread={setUnread}
            typingUser={typingUser} onLightbox={(src, name) => setLightbox({ src, name })} compact={!!settings.compact}
            poll={music.poll ?? null} onVote={(choice) => void castPollVote(choice)} onPollExpire={() => void refreshMusic(activeIdRef.current)} connState={connState}
            tournaments={tournaments}
            onTournamentJoin={(id) => sendWS({ type: "tournament_join", tournamentId: id })}
            onTournamentStart={(id) => sendWS({ type: "tournament_start_now", tournamentId: id })}
            onTournamentCancel={(id) => sendWS({ type: "tournament_cancel", tournamentId: id })}
            users={allUsers} focusMessageId={focusMsgId} onFocusHandled={() => setFocusMsgId(null)}
            onViewUser={(u: User) => setViewUser(u)}
            colorGame={colorGame} />
        ) : <div style={{ padding: 30, color: "var(--muted)" }}>Loading channels…</div>}
      </main>

      <aside className={`col-right${rightOpen ? " open" : ""}`} aria-label="Members, voice and media">
        <div className="right-close" style={{ justifyContent: "flex-end", padding: "8px 10px 0" }}>
          <button className="icon-btn mobile-only" aria-label="Close panel" onClick={() => setRightOpen(false)}>✕</button>
        </div>
        <RightSidebar channelId={activeId} channelName={activeChannel?.display_name ?? ""} me={me}
          members={members} allUsers={allUsers} voicePeers={channelVoicePeers} speakingIds={speakingIds} inVoice={voiceChannelId === activeId}
          onToggleVoice={() => void toggleVoice()} onToggleMute={toggleMute} onToggleDeafen={toggleDeafen} onLeaveVoice={leaveVoice}
          onViewUser={(u: User) => setViewUser(u)}
          voiceError={voiceError} muted={muted} deafened={deafened}
          music={music} refreshMusic={() => void refreshMusic(activeId)} onLightbox={(src, name) => setLightbox({ src, name })} />
      </aside>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast"><span className="ticon">{t.icon}</span><span>{t.text}</span></div>)}
      </div>
      {welcome && (
        <div className="toasts" style={{ top: 110, right: 16 }}>
          <div className="toast"><span className="ticon">👋</span><span>Welcome, {me.username}. You're in Class D — chat, share, and hop into voice to earn EXP.</span></div>
        </div>
      )}

      {showSettings && <SettingsModal me={me} settings={settings} onSave={(s) => void saveSettings(s)} onClose={() => setShowSettings(false)} onLogout={() => void handleLogout()} onAvatarChange={handleAvatarChange} />}
      {showProfile && <SettingsModal me={me} settings={settings} onSave={(s) => void saveSettings(s)} onClose={() => setShowProfile(false)} onLogout={() => void handleLogout()} initialTab="profile" onAvatarChange={handleAvatarChange} />}
      {showStage && <StagePopup stage={stage} open channelId={activeIdRef.current} me={me} minimized={stageMinimized} onClose={() => setShowStage(false)} onMinimize={() => setStageMinimized(true)} />}
      {lightbox && (
        <div className="overlay lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label={`Image ${lightbox.name}`}>
          <figure style={{ margin: 0, textAlign: "center" }}>
            <img src={lightbox.src} alt={lightbox.name} />
            <figcaption style={{ color: "var(--muted)", fontSize: 14, marginTop: 8 }}>{lightbox.name} · click anywhere to close</figcaption>
          </figure>
        </div>
      )}
    </div>
    </TopGamblerContext.Provider>
    </TopPlayerContext.Provider>
  );
}

function DuelInvitePopup({ invite, myExp, onAccept, onDecline, onExpire }: {
  invite: DuelInvite; myExp: number; onAccept: () => void; onDecline: () => void; onExpire: () => void;
}) {
  // Countdown on a local deadline clamped to the known 30s TTL, so a
  // client clock ahead of the server can't make a fresh invite read 0s.
  const deadlineRef = useRef(0);
  if (!deadlineRef.current) {
    const now = Date.now();
    deadlineRef.current = now + Math.min(30_000, Math.max(1_000, invite.expiresAt - now));
  }
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000)));
  useEffect(() => {
    const tick = () => {
      const s = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setLeft(s);
      if (s <= 0) { clearInterval(t); onExpire(); }
    };
    const t = setInterval(tick, 250);
    tick();
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invite.expiresAt, invite.duelId]);
  const diffLabel = invite.difficulty === "easy" ? "Easy" : invite.difficulty === "hard" ? "Hard" : "Calamity";
  const btn: React.CSSProperties = { background: "linear-gradient(180deg,#6b4a2f,#3e2a1a)", border: "1px solid #8b6f47", color: "#fff", padding: "12px", fontSize: 16, borderRadius: 8, cursor: "pointer", flex: 1, fontFamily: "Georgia, serif" };
  return (
    <div className="overlay" role="dialog" aria-label="Duel invite" style={{ zIndex: 60 }}>
      <div className="modal" style={{ maxWidth: 420, background: "#2b1f14", border: "2px solid #8b6f47", color: "#fff", fontFamily: "Georgia, serif" }}>
        <div className="modal-head" style={{ justifyContent: "space-between" }}><h3 style={{ flex: 1, margin: 0 }}>⚔️ Duel Invite ⚔️</h3></div>
        <div className="modal-body" style={{ textAlign: "center" }}>
          <p style={{ color: "#d4b896", fontSize: 17, margin: "0 0 8px" }}>
            <b style={{ color: "#fff" }}>{invite.fromUsername}</b> challenges you to a Wordsmith duel!
          </p>
          <p style={{ color: "#d4b896", fontSize: 15, margin: "0 0 6px" }}>
            Wager: <b style={{ color: "#fff" }}>{invite.wager} EXP</b> · Difficulty: <b style={{ color: "#fff" }}>{diffLabel}</b>
          </p>
          <p style={{ color: "#d4b896", fontSize: 14, margin: "0 0 14px" }}>
            First to finish all the words wins the pot (+{invite.wager} EXP net). Expires in <b style={{ color: "#fff" }}>{left}s</b>.
            {myExp < invite.wager && <span style={{ color: "#f87171", display: "block", marginTop: 6 }}>You only have {myExp} EXP — you can't cover this wager.</span>}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button style={btn} onClick={onDecline}>DECLINE</button>
            <button style={{ ...btn, opacity: myExp < invite.wager ? 0.5 : 1 }} onClick={onAccept} disabled={myExp < invite.wager}>ACCEPT</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function fmtRaceTime(ms: number) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return m > 0 ? `${m}:${sec.toFixed(1).padStart(4, "0")}` : `${sec.toFixed(1)}s`;
}

/** Non-blocking live card for bystanders watching someone else's Wordsmith duel. */
function DuelSpectatePopup({ duel, onDismiss }: { duel: DuelSpectate; onDismiss: () => void }) {
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    if (duel.status !== "running") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [duel.status]);
  const elapsed = duel.startedAt ? (duel.finishedAt ?? Date.now()) - duel.startedAt : 0;
  useEffect(() => { setNow(Date.now()); }, [elapsed > 0]);
  const diffLabel = duel.difficulty === "easy" ? "Easy" : duel.difficulty === "hard" ? "Hard" : "Calamity";
  const total = Math.max(duel.total, duel.challengerCompleted, duel.opponentCompleted);
  const chalAhead = duel.challengerCompleted > duel.opponentCompleted;
  const oppAhead = duel.opponentCompleted > duel.challengerCompleted;
  const bar = (name: string, done: number, ahead: boolean, winner: boolean) => (
    <div className="duel-spec-row">
      <span className="duel-spec-name" title={name}>{winner ? "🏆 " : ""}{name}{ahead ? " ▲" : ""}</span>
      <span className="duel-spec-bar"><span className="duel-spec-fill" style={{ width: total > 0 ? `${Math.min(100, (done / total) * 100)}%` : "0%" }} /></span>
      <span className="duel-spec-count">{done}/{total}</span>
    </div>
  );
  const finished = duel.status === "finished";
  return (
    <div className="duel-spectate" role="status" aria-label="Live duel spectator view">
      <button type="button" className="duel-spec-close" onClick={onDismiss} aria-label="Dismiss duel viewer">✕</button>
      <div className="duel-spec-head">
        <span className={finished ? "duel-spec-badge done" : "duel-spec-badge"}>{finished ? "FINISHED" : "● LIVE"}</span>
        <span className="duel-spec-title">⚔️ Wordsmith Duel</span>
        <span className="duel-spec-time">{fmtRaceTime(elapsed)}</span>
      </div>
      <div className="duel-spec-meta">{duel.wager} EXP wager · {diffLabel}{total > 0 ? ` · ${total} words` : ""}</div>
      {bar(duel.challengerUsername, duel.challengerCompleted, chalAhead && !finished, finished && duel.winnerUserId === duel.challengerId)}
      {bar(duel.opponentUsername, duel.opponentCompleted, oppAhead && !finished, finished && duel.winnerUserId === duel.opponentId)}
      {finished ? (
        <div className="duel-spec-result">
          {duel.winnerUsername
            ? <>🏆 <b>{duel.winnerUsername}</b> won +{duel.wager} EXP{duel.reason === "forfeit" ? " (forfeit)" : ""}</>
            : <>🤝 Draw — wagers refunded</>}
        </div>
      ) : (
        <div className="duel-spec-foot">{chalAhead ? `${duel.challengerUsername} is ahead` : oppAhead ? `${duel.opponentUsername} is ahead` : " neck and neck…"}</div>
      )}
    </div>
  );
}
