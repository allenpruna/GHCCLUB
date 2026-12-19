import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, fmtSize, fmtTime, type Channel, type Message, type MusicPoll, type Tournament } from "../lib/api";
import Avatar from "./Avatar";
import SkipPollPopup from "./SkipPollPopup";

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 640);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return isMobile;
}

interface Props {
  channel: Channel; me: any; messages: Message[]; setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  hasMore: boolean; setHasMore: (b: boolean) => void; unread: number; setUnread: (n: number | ((p: number) => number)) => void;
  typingUser: string | null; onLightbox: (src: string, name: string) => void; compact?: boolean;
  poll: MusicPoll | null; onVote: (choice: "skip" | "retain") => void; onPollExpire: () => void;
  connState?: "ok" | "bad" | "connecting";
  users?: { id: string; username: string; online?: boolean }[];
  tournaments?: Record<string, Tournament>;
  onTournamentJoin?: (tournamentId: string) => void;
  onTournamentStart?: (tournamentId: string) => void;
  onTournamentCancel?: (tournamentId: string) => void;
  onViewUser?: (u: any) => void;
  focusMessageId?: string | null;
  onFocusHandled?: () => void;
  colorGame?: React.ReactNode;
}

const MessageRow = memo(function MessageRow({ m, me, grouped, continues, onLightbox, onRetry, onImageLoad, flash, presence, tournament, onTournamentJoin, onTournamentStart, onTournamentCancel, onViewUser, users }: {
  m: Message; me: any; grouped?: boolean; continues?: boolean; onLightbox: (src: string, name: string) => void; onRetry: (m: Message) => void; onImageLoad?: () => void; flash?: boolean; presence?: "active" | "online" | "offline";
  tournament?: Tournament; onTournamentJoin?: (id: string) => void; onTournamentStart?: (id: string) => void; onTournamentCancel?: (id: string) => void; onViewUser?: (u: any) => void; users?: { id: string; username: string; online?: boolean }[];
}) {
  const mine = m.userId === me.id;
  const contentParts = m.content ? m.content.split(/(@[A-Za-z0-9]{3,10})/g) : [];
  const viewedUser = mine ? undefined : (m.userId ? users?.find((u: any) => u.id === m.userId) : undefined);
  const onViewUserClick = () => { if (viewedUser) onViewUser?.(viewedUser); };
  return (
    <div id={`msg-${m.id}`} className={`bubble-row${mine ? " mine" : " theirs"}${grouped ? " grouped" : ""}${grouped && !continues ? " last" : ""}${flash ? " flash" : ""}${m.pending ? " pending-msg" : ""}${m.failed ? " failed-msg" : ""}`}>
      {continues ? <span className="bubble-spacer" aria-hidden /> : <div style={{ cursor: viewedUser ? "pointer" : "default" }} onClick={onViewUserClick}><Avatar username={m.username} avatarUrl={m.avatarUrl} presence={presence} rank={m.class} /></div>}
      <div className="bubble-col">
        {!grouped && (
          <div className="msg-head">
            <span className={`msg-user${mine ? " me" : ""}`} style={{ cursor: viewedUser ? "pointer" : "default", textDecoration: viewedUser ? "underline" : "none" }} onClick={onViewUserClick}>{m.username}</span>
            <span className="msg-lvl">Lv {m.level}</span>
            <span className="msg-time">{fmtTime(m.createdAt)}</span>
          </div>
        )}
        <div className="bubble">
          {m.kind === "tournament" && m.meta?.tournamentId ? (
            <TournamentCard tournamentId={m.meta.tournamentId} live={tournament} me={me}
              onJoin={onTournamentJoin} onStartNow={onTournamentStart} onCancel={onTournamentCancel} />
          ) : (<>
          {m.content && <div className="msg-text">{contentParts.map((p, i) => p.startsWith("@")
            ? <span key={i} className={`mention${p.slice(1).toLowerCase() === me.username.toLowerCase() ? " me" : ""}`}>{p}</span>
            : <span key={i}>{p}</span>)}</div>}
          {m.attachments?.map((a) => a.kind === "image" ? (
            <img key={a.id} className="attach-img" src={a.thumbUrl ?? a.url} alt={a.filename} loading="lazy"
              onLoad={onImageLoad} onClick={() => onLightbox(a.url, a.filename)} />
          ) : (
            <a key={a.id} className="attach-card" href={a.url} download={a.filename} target="_blank" rel="noreferrer">
              <span className="aicon">{a.kind === "audio" ? "🎵" : "📎"}</span>
              <span><div className="aname">{a.filename}</div><div className="asize">{fmtSize(a.sizeBytes)} · {a.mimeType}</div></span>
            </a>
          ))}
          {m.pending && <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>Sending…</div>}
          {m.failed && <div style={{ fontSize: 13, color: "var(--danger)", marginTop: 4 }}>{m.failed}<button className="retry-btn" onClick={() => onRetry(m)}>Retry</button></div>}
          </>)}
        </div>
      </div>
    </div>
  );
});

function TournamentCard({ tournamentId, live, me, onJoin, onStartNow, onCancel }: {
  tournamentId: string; live?: Tournament; me: any;
  onJoin?: (id: string) => void; onStartNow?: (id: string) => void; onCancel?: (id: string) => void;
}) {
  const [fetched, setFetched] = useState<Tournament | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let alive = true;
    api.getTournament(tournamentId).then((r) => { if (alive) setFetched(r.tournament); }).catch(() => {});
    return () => { alive = false; };
  }, [tournamentId]);
  const t = live ?? fetched;
  useEffect(() => {
    if (t?.status !== "open") return;
    const iv = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(iv);
  }, [t?.status]);
  if (!t) return <div className="tourney-card"><div className="tourney-title">🏆 Wordsmith Tournament</div><div className="tourney-meta">Loading…</div></div>;
  const isInitiator = t.initiatorId === me.id;
  const joined = t.entrants.some((e) => e.userId === me.id);
  const secsLeft = t.joinEndsAt ? Math.max(0, Math.ceil((t.joinEndsAt - now) / 1000)) : 0;
  const diffLabel = t.difficulty === "easy" ? "Easy" : t.difficulty === "hard" ? "Hard" : "Calamity";
  const statusLine = t.status === "open" ? `Join within ${secsLeft}s`
    : t.status === "running" ? "Race in progress…"
    : t.status === "finished" ? `🏆 ${t.winnerUsername ?? "—"} won the pot`
    : t.status === "draw" ? "Timed out — entry fees refunded"
    : "Cancelled — entry fee refunded";
  const btn = "tourney-btn";
  return (
    <div className="tourney-card" role="status" aria-label="Wordsmith tournament">
      <div className="tourney-title">🏆 Wordsmith Tournament</div>
      <div className="tourney-meta">
        {t.entryFee} EXP entry · {diffLabel} · pot <b style={{ color: "#ffe9bb" }}>{t.pot} EXP</b> · {t.entrants.length}/8 joined
      </div>
      {t.entrants.length > 0 && (
        <div className="tourney-entrants">
          {t.entrants.map((e) => (
            <div key={e.userId} className="tourney-row">
              <Avatar username={e.username} avatarUrl={e.avatarUrl} size={20} />
              <span className="tourney-name">{e.username}{e.userId === me.id ? " (you)" : ""}</span>
              {t.status === "running" || t.status === "finished" || t.status === "draw" ? (
                <>
                  <span className="tourney-bar"><span className="tourney-fill" style={{ width: t.totalWords > 0 ? `${Math.min(100, (e.progress / t.totalWords) * 100)}%` : "0%" }} /></span>
                  <span className="tourney-count">{e.dnf ? "DNF" : `${e.progress}/${t.totalWords}`}</span>
                </>
              ) : <span className="tourney-count">paid ✓</span>}
            </div>
          ))}
        </div>
      )}
      <div className="tourney-status">{statusLine}</div>
      {t.status === "open" && (
        <div className="tourney-actions">
          {isInitiator ? (<>
            <button type="button" className={btn} disabled={t.entrants.length < 2} onClick={() => onStartNow?.(t.id)}>START NOW</button>
            <button type="button" className={btn} disabled={t.entrants.length > 1} onClick={() => onCancel?.(t.id)}>CANCEL</button>
          </>) : joined ? (
            <span className="tourney-joined">✓ You're in — good luck!</span>
          ) : (
            <button type="button" className={btn} disabled={me.exp < t.entryFee} onClick={() => onJoin?.(t.id)}>
              JOIN · {t.entryFee} EXP{me.exp < t.entryFee ? ` (you have ${me.exp})` : ""}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function Chat({ channel, me, messages, setMessages, hasMore, setHasMore, unread, setUnread, typingUser, onLightbox, compact, poll, onVote, onPollExpire, connState = "connecting", users = [], focusMessageId, onFocusHandled, tournaments = {}, onTournamentJoin, onTournamentStart, onTournamentCancel, onViewUser, colorGame }: Props) {
  const isMobile = useIsMobile();
  const [draft, setDraft] = useState("");
  const [staged, setStaged] = useState<File[]>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [flashId, setFlashId] = useState<string | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [duel, setDuel] = useState<{ start: number; query: string; stage: "user" | "wager" | "difficulty" } | null>(null);
  const [duelIdx, setDuelIdx] = useState(0);
  const [attachOpen, setAttachOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadingRef = useRef(false);

  const pinnedRef = useRef(true);
  const pinOnNextRef = useRef(true);
  const progRef = useRef(false);
  const restoreRef = useRef<{ h: number; t: number } | null>(null);
  const progScroll = useCallback((top: number) => {
    const el = listRef.current; if (!el) return;
    progRef.current = true; el.scrollTop = top;
    setTimeout(() => { progRef.current = false; }, 80);
  }, []);
  const scrollBottom = useCallback(() => { const el = listRef.current; if (el) progScroll(el.scrollHeight); }, [progScroll]);
  const handleImgLoad = useCallback(() => { if (pinnedRef.current) scrollBottom(); }, [scrollBottom]);
  const mentionOptions = mention ? users.filter((u) => u.id !== me.id && u.username.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 6) : [];
  const duelOptions = duel ? (() => {
    if (duel.stage === "user") {
      return users.filter((u) => u.id !== me.id && u.username.toLowerCase().includes(duel.query.toLowerCase())).slice(0, 6);
    }
    if (duel.stage === "wager") {
      const suggestions = ["10", "25", "50", "100", "200", "500"];
      return suggestions.filter((w) => w.startsWith(duel.query)).map((w) => ({ username: `${w}exp`, id: `wager-${w}` }));
    }
    if (duel.stage === "difficulty") {
      const difficulties = ["easy", "hard", "calamity"];
      return difficulties.filter((d) => d.startsWith(duel.query.toLowerCase())).map((d) => ({ username: d, id: `diff-${d}` }));
    }
    return [];
  })() : [];
  function syncMention(ta: HTMLTextAreaElement) {
    const pos = ta.selectionStart ?? ta.value.length;
    // The #duel prompt owns @-handling while in use — suppress the mention popup.
    if (/^\s*#duel\b/.test(ta.value.slice(0, pos))) { setMention(null); return; }
    const m = ta.value.slice(0, pos).match(/(^|\s)@([A-Za-z0-9]*)$/);
    if (m) { setMention({ start: pos - m[2].length - 1, query: m[2] }); setMentionIdx(0); }
    else setMention(null);
  }
  function selectMention(username: string) {
    const ta = taRef.current; if (!ta || !mention) return;
    const end = ta.selectionStart ?? draft.length;
    const insert = `@${username} `;
    const next = draft.slice(0, mention.start) + insert + draft.slice(end);
    setDraft(next); setMention(null);
    requestAnimationFrame(() => {
      ta.focus(); const caret = mention.start + insert.length;
      try { ta.setSelectionRange(caret, caret); } catch {}
      ta.style.height = "auto"; ta.style.height = Math.min(130, ta.scrollHeight) + "px";
    });
  }
  function syncDuel(ta: HTMLTextAreaElement) {
    const pos = ta.selectionStart ?? ta.value.length;
    const val = ta.value.slice(0, pos);
    // Check most specific first: difficulty > wager > user
    // Stage 3: #duel @username 10exp eas (the "exp" suffix is optional)
    const match3 = val.match(/^#duel\s+@[A-Za-z0-9]{3,10}\s+\d+(?:exp)?\s+([a-z]*)$/i);
    if (match3) {
      setDuel({ start: pos - match3[1].length, query: match3[1], stage: "difficulty" });
      setDuelIdx(0);
      return;
    }
    // Stage 2: #duel @username [10|10exp] — token may carry a trailing space,
    // so capture it (with the space) to compute the replacement start correctly.
    const match2 = val.match(/^#duel\s+@[A-Za-z0-9]{3,10}\s+(\S*\s*)?$/i);
    if (match2) {
      const token = match2[1] ?? "";
      setDuel({ start: pos - token.length, query: token.trim(), stage: "wager" });
      setDuelIdx(0);
      return;
    }
    // Stage 1: #duel @user (incomplete username, not followed by space)
    const match1 = val.match(/^#duel\s+@([A-Za-z0-9]{0,2})$|^#duel\s+@([A-Za-z0-9]{3,10})(?!\s)/);
    if (match1) {
      const query = match1[1] ?? match1[2] ?? "";
      setDuel({ start: pos - query.length - 1, query, stage: "user" });
      setDuelIdx(0);
      return;
    }
    setDuel(null);
  }
  function selectDuel(option: { username: string; id: string }) {
    const ta = taRef.current; if (!ta || !duel) return;
    const end = ta.selectionStart ?? draft.length;
    let insert = "";
    if (duel.stage === "user") {
      insert = `@${option.username} `;
    } else if (duel.stage === "wager") {
      insert = `${option.username.replace("exp", "")}exp `;
    } else if (duel.stage === "difficulty") {
      insert = `${option.username} `;
    }
    const next = draft.slice(0, duel.start) + insert + draft.slice(end);
    setDraft(next); setDuel(null);
    requestAnimationFrame(() => {
      ta.focus(); const caret = duel.start + insert.length;
      try { ta.setSelectionRange(caret, caret); } catch {}
      ta.style.height = "auto"; ta.style.height = Math.min(130, ta.scrollHeight) + "px";
    });
  }
  // Entering a channel: pin to the bottom; the messages effect scrolls once the new channel's messages render.
  useLayoutEffect(() => { pinnedRef.current = true; pinOnNextRef.current = true; restoreRef.current = null; setUnread(0); }, [channel.id]); // eslint-disable-line
  useLayoutEffect(() => {
    const el = listRef.current; if (!el) return;
    const restore = restoreRef.current;
    if (restore) { restoreRef.current = null; progScroll(restore.t + (el.scrollHeight - restore.h)); return; }
    if (pinnedRef.current || pinOnNextRef.current) {
      progScroll(el.scrollHeight);
      if (pinnedRef.current) setUnread(0);
      requestAnimationFrame(() => { if (pinnedRef.current || pinOnNextRef.current) { const e2 = listRef.current; if (e2) progScroll(e2.scrollHeight); } });
    }
    // Only consume the join-pin once this channel's own list has rendered
    // (on switch the previous channel's list is still passed briefly).
    if (pinOnNextRef.current && messages.length && messages[0].channelId === channel.id) pinOnNextRef.current = false;
  }, [messages, channel.id]); // eslint-disable-line
  // Keep the bottom stuck through late layout shifts (image loads, font
  // swap, composer resize) while pinned or awaiting the join pin.
  useEffect(() => {
    const c = contentRef.current; const el = listRef.current; if (!c || !el) return;
    const ro = new ResizeObserver(() => {
      if (!pinnedRef.current && !pinOnNextRef.current) return;
      if (restoreRef.current) return;
      const e2 = listRef.current; if (!e2) return;
      if (e2.scrollHeight - e2.scrollTop - e2.clientHeight > 2) progScroll(e2.scrollHeight);
    });
    ro.observe(c); ro.observe(el);
    return () => ro.disconnect();
  }, [progScroll]);

  async function loadOlder() {
    if (loadingRef.current || !hasMore || !messages.length) return;
    loadingRef.current = true;
    const el = listRef.current;
    restoreRef.current = { h: el?.scrollHeight ?? 0, t: el?.scrollTop ?? 0 };
    try {
      const oldest = messages[0];
      const cursor = `${new Date(oldest.createdAt).toISOString()}|${oldest.id}`;
      const r = await api.messages(channel.id, cursor);
      setHasMore(r.hasMore);
      if (r.messages.length) setMessages((prev) => [...r.messages, ...prev.filter((p) => !r.messages.some((n) => n.id === p.id))]);
      else restoreRef.current = null;
    } catch { restoreRef.current = null; /* retry next scroll */ } finally { loadingRef.current = false; }
  }
  function onScroll() {
    const el = listRef.current; if (!el) return;
    const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (!progRef.current) {
      if (distBottom < 140) { pinnedRef.current = true; setUnread(0); }
      else if (!restoreRef.current && !pinOnNextRef.current) pinnedRef.current = false;
    }
    if (el.scrollTop < 90) void loadOlder();
  }
  // Jump to a mentioned message (clicked from Notifications): scroll it into view and flash it.
  useEffect(() => {
    if (!focusMessageId) return;
    const el = document.getElementById(`msg-${focusMessageId}`);
    if (!el) return;
    pinnedRef.current = false;
    progRef.current = true;
    setFlashId(focusMessageId);
    el.scrollIntoView({ block: "center" });
    setTimeout(() => { progRef.current = false; }, 80);
    const t = setTimeout(() => { setFlashId(null); onFocusHandled?.(); }, 2200);
    return () => clearTimeout(t);
  }, [focusMessageId, messages]); // eslint-disable-line

  const send = useCallback(async (content: string, files: File[], retryClientId?: string, retryMsg?: Message) => {
    const clientMsgId = retryClientId ?? crypto.randomUUID();
    if (!retryMsg) {
      const optimistic: Message = {
        id: `local-${clientMsgId}`, channelId: channel.id, userId: me.id, username: me.username, role: me.role, avatarUrl: me.avatarUrl ?? null, level: me.level,
        content, createdAt: new Date().toISOString(), clientMsgId, attachments: [], pending: true, localFiles: files,
      };
      setMessages((p) => [...p, optimistic]);
    }
    setUploadPct(files.length ? 0 : null);
    try {
      const r = await api.sendMessage(channel.id, content, clientMsgId, files, setUploadPct);
      // A #duel command is consumed server-side and returns no message:
      // drop the optimistic bubble instead of replacing it with undefined.
      if ((r as any)?.command || !r?.message) {
        setMessages((p) => p.filter((m) => m.clientMsgId !== clientMsgId && m.id !== `local-${clientMsgId}`));
        return r;
      }
      setMessages((p) => p.map((m) => (m.clientMsgId === clientMsgId ? { ...r.message } : m.id === `local-${clientMsgId}` ? r.message : m)));
      // Dedup: server WS echo may already have inserted it.
      setMessages((p) => { const seen = new Set<string>(); return p.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true))); });
      return r;
    } catch (e: any) {
      setMessages((p) => p.map((m) => (m.clientMsgId === clientMsgId ? { ...m, pending: false, failed: e.message ?? "Failed to send" } : m)));
      if (e.data?.code === "duplicate" || /change your message/i.test(e.message ?? "")) setError("Please change your message before sending it again.");
      else if (e.status === 429) setError("Slow down a moment — you're sending too quickly.");
      throw e;
    } finally { setUploadPct(null); }
  }, [channel.id, me, setMessages]);

  async function handleSend() {
    const text = draft.trim();
    if (!text && !staged.length) return;
    setError("");
    const files = staged;
    setDraft(""); setStaged([]);
    if (taRef.current) taRef.current.style.height = "auto";
    pinnedRef.current = true;
    scrollBottom();
    try { await send(text, files); } catch { /* shown inline */ }
  }

  function onRetry(m: Message) {
    setMessages((p) => p.filter((x) => x.id !== m.id));
    void send(m.content, m.localFiles ?? [], m.clientMsgId ?? undefined).catch(() => {});
  }

  function addFiles(list: FileList | File[]) {
    const arr = [...list].slice(0, 5);
    const bad = arr.find((f) => f.size > 20 * 1024 * 1024);
    if (bad) { setError(`"${bad.name}" is over the 20 MB limit`); return; }
    setStaged((p) => [...p, ...arr].slice(0, 5));
  }

  return (
    <div className={`composer${dragging ? " dragging" : ""}`} style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, padding: 0, position: "relative" }}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
      <div className="chat-header desktop-only">
        <div>
          <h2># {channel.display_name}</h2>
          <div className="desc">{channel.description}</div>
        </div>
        <span className="spacer" />
        <span className={`conn-pill${connState === "ok" ? " ok" : connState === "bad" ? " bad" : ""}`}>
          ● {connState === "ok" ? "connected" : connState === "bad" ? "reconnecting…" : "connecting"}
        </span>
      </div>

      {colorGame}

      <div className="messages" ref={listRef} onScroll={onScroll} role="log" aria-live="polite" aria-label={`Messages in ${channel.display_name}`}>
       <div ref={contentRef}>
        {hasMore && messages.length > 0 && <div className="load-older">↑ Scroll up for older messages</div>}
        {!hasMore && messages.length > 0 && <div className="begin-note">— this is where it all began —</div>}
        {messages.length === 0 ? (
          <div className="empty-chat"><div className="big">Welcome to {channel.display_name}.</div>Start a conversation — the city is listening, quietly.</div>
        ) : messages.map((m, i) => {
          const prev = messages[i - 1];
          const grouped = !!prev && prev.userId === m.userId && !m.pending && !prev.pending && !m.failed && !prev.failed
            && Math.abs(+new Date(m.createdAt) - +new Date(prev.createdAt)) < 120_000;
          const next = messages[i + 1];
          const continues = !!next && next.userId === m.userId && !m.pending && !next.pending && !m.failed && !next.failed
            && Math.abs(+new Date(next.createdAt) - +new Date(m.createdAt)) < 120_000;
          return <MessageRow key={m.id} m={m} me={me} grouped={grouped} continues={continues} onLightbox={onLightbox} onRetry={onRetry} onImageLoad={handleImgLoad} flash={m.id === flashId} presence={m.userId === me.id || users.some((u) => u.id === m.userId && u.online) ? "online" : "offline"}
            tournament={m.kind === "tournament" && m.meta?.tournamentId ? tournaments[m.meta.tournamentId] : undefined}
            onTournamentJoin={onTournamentJoin} onTournamentStart={onTournamentStart} onTournamentCancel={onTournamentCancel} onViewUser={onViewUser} users={users} />;
        })}
       </div>
      </div>
      {unread > 0 && <button className="new-pill" onClick={() => { scrollBottom(); setUnread(0); }}>{unread} new message{unread > 1 ? "s" : ""} ↓</button>}
      <div className="typing">{typingUser ? `${typingUser} is typing…` : ""}</div>
      {error && <div style={{ padding: "0 18px 6px", color: "var(--danger)", fontSize: 14.5 }} role="alert">{error}</div>}

      <div className="composer chat-footer" style={{ paddingTop: 0 }}>
        <div className="composer-box">
          {uploadPct !== null && <div className="upload-progress"><i style={{ width: `${uploadPct}%` }} /></div>}
          {staged.length > 0 && (
            <div className="staged">
              {staged.map((f, i) => (
                <span className="staged-chip" key={i}>{f.type.startsWith("image") ? "🖼" : "📎"} {f.name} ({fmtSize(f.size)})
                  <button aria-label={`Remove ${f.name}`} onClick={() => setStaged((p) => p.filter((_, j) => j !== i))}>✕</button></span>
              ))}
            </div>
          )}
          {mention && mentionOptions.length > 0 && (
            <div className="mention-pop" role="listbox" aria-label="Mention a user">
              {mentionOptions.map((u, i) => (
                <button type="button" key={u.id} role="option" aria-selected={i === mentionIdx} className={i === mentionIdx ? "active" : ""}
                  onMouseDown={(e) => { e.preventDefault(); selectMention(u.username); }}>
                  <Avatar username={u.username} size={22} />@{u.username}
                </button>
              ))}
            </div>
          )}
          {duel && duelOptions.length > 0 && (
            <div className="mention-pop" role="listbox" aria-label="Duel options">
              {duelOptions.map((u, i) => (
                <button type="button" key={u.id} role="option" aria-selected={i === duelIdx} className={i === duelIdx ? "active" : ""}
                  onMouseDown={(e) => { e.preventDefault(); selectDuel(u); }}>
                  {u.id.startsWith("wager-") ? "💰" : u.id.startsWith("diff-") ? "⚔️" : <Avatar username={u.username} size={22} />}
                  {u.username}
                </button>
              ))}
            </div>
          )}
          {isMobile ? (
            <div className="composer-row" style={{ alignItems: "flex-end", gap: 8 }}>
              <div className="attach-dropdown" style={{ position: "relative", flexShrink: 0 }}>
                <button className="icon-btn" aria-label="Attach" onClick={() => setAttachOpen(!attachOpen)}>＋</button>
                {attachOpen && (
                  <div style={{ position: "absolute", bottom: "100%", left: 0, marginBottom: "6px", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "10px", boxShadow: "0 8px 24px rgba(0,0,0,.4)", padding: "6px", display: "flex", flexDirection: "column", gap: "4px", zIndex: 20, minWidth: "160px" }}>
                    <button type="button" className="icon-btn" style={{ justifyContent: "flex-start", gap: "10px", width: "auto", padding: "8px 12px" }} onClick={() => { fileRef.current?.click(); }}>📎 File</button>
                    <input ref={fileRef} type="file" multiple hidden accept="image/*,.pdf,.zip,.rar,.mp3,.ogg,.wav,.mp4,.mov,.webm,.txt,.csv,.md,.gif" onChange={(e) => { if (e.target.files) addFiles(e.target.files); setAttachOpen(false); e.target.value = ""; }} />
                    <button type="button" className="icon-btn" style={{ justifyContent: "flex-start", gap: "10px", width: "auto", padding: "8px 12px" }} onClick={() => {
                      const ta = taRef.current; if (!ta) return;
                      const prefix = "#duel @";
                      setDraft(prefix);
                      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(prefix.length, prefix.length); syncDuel(ta); });
                      setAttachOpen(false);
                    }}>⚔️ Wordsmith</button>
                  </div>
                )}
              </div>
              <textarea ref={taRef} rows={1} value={draft} placeholder="Send a message…"
                aria-label={`Message ${channel.display_name}`}
                onChange={(e) => { setDraft(e.target.value); const t = e.target; t.style.height = "auto"; t.style.height = Math.min(130, t.scrollHeight) + "px"; syncMention(t); syncDuel(t); }}
                onClick={(e) => { syncMention(e.currentTarget); syncDuel(e.currentTarget); }}
                onKeyUp={(e) => { if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) { syncMention(e.currentTarget); syncDuel(e.currentTarget); } }}
                onPaste={(e) => { const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/")); if (imgs.length) { e.preventDefault(); addFiles(imgs); } }}
                onKeyDown={(e) => {
                  if (mention && mentionOptions.length) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionOptions.length); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionOptions.length) % mentionOptions.length); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectMention(mentionOptions[mentionIdx].username); return; }
                    if (e.key === "Escape") { setMention(null); return; }
                  }
                  if (duel && duelOptions.length) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setDuelIdx((i) => (i + 1) % duelOptions.length); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setDuelIdx((i) => (i - 1 + duelOptions.length) % duelOptions.length); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectDuel(duelOptions[duelIdx]); return; }
                    if (e.key === "Escape") { setDuel(null); return; }
                  }
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void handleSend(); }
                }}
                style={{ flex: 1, minWidth: 0, background: "transparent", border: 0, resize: "none", outline: "none", fontSize: 16, lineHeight: 1.4, maxHeight: 130, padding: "4px 6px" }} />
                <button className="send-btn" disabled={!draft.trim() && !staged.length} onClick={() => void handleSend()}>Send</button>
            </div>
          ) : (
            <>
              <textarea ref={taRef} rows={1} value={draft} placeholder={`Message ${channel.display_name}…  (paste an image with Ctrl+V)`}
                aria-label={`Message ${channel.display_name}`}
                onChange={(e) => { setDraft(e.target.value); const t = e.target; t.style.height = "auto"; t.style.height = Math.min(130, t.scrollHeight) + "px"; syncMention(t); syncDuel(t); }}
                onClick={(e) => { syncMention(e.currentTarget); syncDuel(e.currentTarget); }}
                onKeyUp={(e) => { if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) { syncMention(e.currentTarget); syncDuel(e.currentTarget); } }}
                onPaste={(e) => { const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/")); if (imgs.length) { e.preventDefault(); addFiles(imgs); } }}
                onKeyDown={(e) => {
                  if (mention && mentionOptions.length) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionOptions.length); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionOptions.length) % mentionOptions.length); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectMention(mentionOptions[mentionIdx].username); return; }
                    if (e.key === "Escape") { setMention(null); return; }
                  }
                  if (duel && duelOptions.length) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setDuelIdx((i) => (i + 1) % duelOptions.length); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setDuelIdx((i) => (i - 1 + mentionOptions.length) % duelOptions.length); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectDuel(duelOptions[duelIdx]); return; }
                    if (e.key === "Escape") { setDuel(null); return; }
                  }
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void handleSend(); }
                }} />
              <div className="composer-row">
                <div className="attach-dropdown" style={{ position: "relative" }}>
                  <button className="icon-btn" aria-label="Attach" onClick={() => setAttachOpen(!attachOpen)}>＋</button>
                  {attachOpen && (
                    <div style={{ position: "absolute", bottom: "100%", left: 0, marginBottom: "6px", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "10px", boxShadow: "0 8px 24px rgba(0,0,0,.4)", padding: "6px", display: "flex", flexDirection: "column", gap: "4px", zIndex: 20, minWidth: "160px" }}>
                      <button type="button" className="icon-btn" style={{ justifyContent: "flex-start", gap: "10px", width: "auto", padding: "8px 12px" }} onClick={() => { fileRef.current?.click(); }}>📎 File</button>
                      <input ref={fileRef} type="file" multiple hidden accept="image/*,.pdf,.zip,.rar,.mp3,.ogg,.wav,.mp4,.mov,.webm,.txt,.csv,.md,.gif" onChange={(e) => { if (e.target.files) addFiles(e.target.files); setAttachOpen(false); e.target.value = ""; }} />
                      <button type="button" className="icon-btn" style={{ justifyContent: "flex-start", gap: "10px", width: "auto", padding: "8px 12px" }} onClick={() => {
                        const ta = taRef.current; if (!ta) return;
                        const prefix = "#duel @";
                        setDraft(prefix);
                        requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(prefix.length, prefix.length); syncDuel(ta); });
                        setAttachOpen(false);
                      }}>⚔️ Wordsmith</button>
                    </div>
                  )}
                </div>
                <span className="composer-hint desktop-only">Enter to send · Shift+Enter new line · drag & drop files</span>
              <button className="send-btn-icon" disabled={!draft.trim() && !staged.length} onClick={() => void handleSend()} aria-label="Send">➤</button>
              </div>
            </>
          )}
        </div>
      </div>
      {poll && <SkipPollPopup poll={poll} myUserId={me.id} onVote={onVote} onExpire={onPollExpire} />}
    </div>
  );
}
