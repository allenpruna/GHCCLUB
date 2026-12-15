import { useCallback, useEffect, useRef, useState } from "react";
import { api, resolveWsUrl, type Channel, type Message, type MusicState, type Notif, type Settings, type User, type VoicePeer, type Member } from "./lib/api";
import { VoiceManager } from "./lib/voice";
import AuthModal from "./components/AuthModal";
import Chat from "./components/Chat";
import LeftSidebar, { LockedNotice } from "./components/LeftSidebar";
import RightSidebar from "./components/RightSidebar";
import SettingsModal from "./components/SettingsModal";
import HomePage from "./components/HomePage";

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
  const [voicePeers, setVoicePeers] = useState<VoicePeer[]>([]);
  const [inVoice, setInVoice] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [music, setMusic] = useState<MusicState>({ nowPlaying: null, queue: [], poll: null });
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

  const wsRef = useRef<WebSocket | null>(null);
  const wsAttemptRef = useRef(0);
  const voiceRef = useRef<VoiceManager | null>(null);
  const voiceContainerRef = useRef<HTMLDivElement | null>(null);
  const activeIdRef = useRef(activeId); activeIdRef.current = activeId;
  const viewRef = useRef(view); viewRef.current = view;
  const meRef = useRef<User | null>(null); meRef.current = me;
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const msgCacheRef = useRef<Map<string, { messages: Message[]; hasMore: boolean }>>(new Map());
  const settingsRef = useRef(settings); settingsRef.current = settings;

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
  const refreshUsers = useCallback(async () => { try { const r = await api.users(); setAllUsers(r.users); } catch {} }, []);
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
          }
          break;
        }
        case "presence": if (msg.channelId === activeIdRef.current) setMembers(msg.members); break;
        case "channel_presence": setChannelUsers(msg.channels ?? {}); break;
        case "voice_peers": if (msg.channelId === activeIdRef.current) { setVoicePeers(msg.peers); voiceRef.current?.syncPeers(msg.peers); } break;
        case "signal": void voiceRef.current?.handleSignal(msg.fromUserId, msg); break;
        case "notify": pushToast(msg.text, msg.kind, `${msg.kind}:${msg.userId}`); if (msg.kind.startsWith("voice")) refreshUsers(); break;
        case "music": if (msg.channelId === activeIdRef.current) setMusic({ nowPlaying: msg.nowPlaying, queue: msg.queue, poll: msg.poll ?? null }); break;
        case "notification": {
          const n = msg.notification as Notif;
          if (n) {
            setNotifications((p) => [n, ...p.filter((x) => x.id !== n.id)].slice(0, 50));
            setNotifUnread((c) => c + 1);
            if (n.channelId !== activeIdRef.current || viewRef.current !== "chat") pushToast(`${n.actorUsername} mentioned you`, "notification");
            if (document.hidden && settingsRef.current.soundNotifications !== false) blip();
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
      const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.04; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.08);
    } catch {}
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
    if (inVoice) leaveVoice();
    if (viewRef.current === "chat") sendWS({ type: "leave_channel", channelId: activeIdRef.current });
    setLockedView(null);
    setView("home");
    setLeftOpen(false); setRightOpen(false);
  }

  const ensureVoice = useCallback(async () => {
    if (!voiceRef.current && voiceContainerRef.current && meRef.current) {
      voiceRef.current = new VoiceManager(sendWS, meRef.current.id, voiceContainerRef.current);
      if (settingsRef.current.speakerDeviceId) void voiceRef.current.setSpeaker(settingsRef.current.speakerDeviceId);
    }
    return voiceRef.current!;
  }, [sendWS]);

  async function toggleVoice() {
    setVoiceError("");
    if (inVoice) { leaveVoice(); return; }
    const vm = await ensureVoice();
    try {
      await vm.start(activeId, settingsRef.current.micDeviceId);
      setInVoice(true);
      if (settingsRef.current.micMutedByDefault) { vm.setMuted(true); setMuted(true); }
      if (settingsRef.current.speakerDeviceId) await vm.setSpeaker(settingsRef.current.speakerDeviceId);
    } catch (e: any) {
      setVoiceError("Microphone access was blocked. Allow microphone permission in your browser's site settings, then try again.");
    }
  }
  function leaveVoice() { voiceRef.current?.stop(); setInVoice(false); setMuted(false); setDeafened(false); setVoicePeers([]); sendWS({ type: "voice_leave" }); }
  function toggleMute() { const n = !muted; setMuted(n); voiceRef.current?.setMuted(n); }
  function toggleDeafen() { const n = !deafened; setDeafened(n); voiceRef.current?.setDeafened(n); if (n) setMuted(true); }

  async function handleLogout() {
    leaveVoice();
    wsAttemptRef.current++;
    try { wsRef.current?.close(); } catch {}
    await api.logout().catch(() => {});
    setMe(null); setView("home"); setLockedView(null); setShowSettings(false); setShowProfile(false); setMessages([]); setChannels([]);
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

  if (!booted) return <div style={{ display: "grid", placeItems: "center", height: "100vh", color: "var(--muted)" }}>Entering the chatroom…</div>;
  if (!me) return <AuthModal onAuth={(u) => { setMe(u); setWelcome(true); setTimeout(() => setWelcome(false), 6000); }} />;

  if (view === "home") {
    return (
      <>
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
            notifications={notifications} notifUnread={notifUnread} onOpenNotification={openNotification} onMarkAllNotifications={() => void markNotifRead()} />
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
    );
  }

  return (
    <div className="app">
      {(leftOpen || rightOpen) && <div className="drawer-backdrop" onClick={() => { setLeftOpen(false); setRightOpen(false); }} />}
      <aside className={`col-left${leftOpen ? " open" : ""}`} aria-label="Channels">
        <LeftSidebar channels={channels} channelUsers={channelUsers} activeId={activeId} me={me} onSelect={(c) => void selectChannel(c)}
          inVoice={inVoice} muted={muted} deafened={deafened}
          onToggleMute={toggleMute} onToggleDeafen={toggleDeafen} onLeaveVoice={leaveVoice}
          onProfile={() => setShowProfile(true)} onSettings={() => setShowSettings(true)} onHome={goHome} isHome={false}
          notifications={notifications} notifUnread={notifUnread} onOpenNotification={openNotification} onMarkAllNotifications={() => void markNotifRead()} />
      </aside>

      <main className="col-center">
        <div style={{ display: "flex", gap: 8, padding: "8px 10px 0", alignItems: "center" }}>
          <button className="icon-btn mobile-only" aria-label="Open channels" onClick={() => setLeftOpen(true)}>☰</button>
          <button className="mini-btn mobile-only" onClick={goHome}>⌂ Home</button>
          <span style={{ flex: 1 }} />
          <button className="mini-btn mobile-only" aria-label="Open members and media" onClick={() => setRightOpen(true)}>Members</button>
        </div>
        {lockedView ? (
          <LockedNotice channel={lockedView} me={me} onExplore={() => { setLockedView(null); setActiveId("class_d"); }} />
        ) : activeChannel ? (
          <Chat channel={activeChannel} me={me} messages={messages} setMessages={setMessages}
            hasMore={hasMore} setHasMore={setHasMore} unread={unread} setUnread={setUnread}
            typingUser={typingUser} onLightbox={(src, name) => setLightbox({ src, name })} compact={!!settings.compact}
            poll={music.poll ?? null} onVote={(choice) => void castPollVote(choice)} onPollExpire={() => void refreshMusic(activeIdRef.current)} connState={connState}
            users={allUsers} focusMessageId={focusMsgId} onFocusHandled={() => setFocusMsgId(null)} />
        ) : <div style={{ padding: 30, color: "var(--muted)" }}>Loading channels…</div>}
      </main>

      <aside className={`col-right${rightOpen ? " open" : ""}`} aria-label="Members, voice and media">
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "8px 10px 0" }}>
          <button className="icon-btn mobile-only" aria-label="Close panel" onClick={() => setRightOpen(false)}>✕</button>
        </div>
        <RightSidebar channelId={activeId} channelName={activeChannel?.display_name ?? ""} me={me}
          members={members} allUsers={allUsers} voicePeers={voicePeers} inVoice={inVoice}
          onToggleVoice={() => void toggleVoice()} voiceError={voiceError}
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
      {lightbox && (
        <div className="overlay lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label={`Image ${lightbox.name}`}>
          <figure style={{ margin: 0, textAlign: "center" }}>
            <img src={lightbox.src} alt={lightbox.name} />
            <figcaption style={{ color: "var(--muted)", fontSize: 14, marginTop: 8 }}>{lightbox.name} · click anywhere to close</figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}
