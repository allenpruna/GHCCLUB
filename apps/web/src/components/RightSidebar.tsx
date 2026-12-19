import { useEffect, useRef, useState } from "react";
import { api, fmtDur, type Member, type MusicState, type VoicePeer, type QueueItem } from "../lib/api";
import Avatar from "./Avatar";

interface Props {
  channelId: string; channelName: string; me: any;
  members: Member[]; allUsers: any[]; voicePeers: VoicePeer[]; speakingIds?: string[]; inVoice: boolean;
  onToggleVoice: () => void; onToggleMute: () => void; onToggleDeafen: () => void; onLeaveVoice: () => void;
  voiceError: string; muted: boolean; deafened: boolean;
  music: MusicState; refreshMusic: () => void; onLightbox: (src: string, name: string) => void;
  onViewUser?: (u: any) => void;
}

export function youtubeId(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else { const seg = url.pathname.split("/").filter(Boolean); if (["shorts", "live", "embed", "v"].includes(seg[0] ?? "")) id = seg[1] ?? null; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

let ytApiPromise: Promise<any> | null = null;
function loadYouTubeApi(): Promise<any> {
  const w = window as any;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("YouTube player timed out")), 10000);
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { clearTimeout(timer); try { prev?.(); } catch {} resolve(w.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => { clearTimeout(timer); reject(new Error("YouTube player failed to load")); };
    document.head.appendChild(s);
  });
  return ytApiPromise;
}

export default function RightSidebar(p: Props) {
  const [urlInput, setUrlInput] = useState("");
  const [localErr, setLocalErr] = useState("");
  const [posSec, setPosSec] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [volume, setVolume] = useState<number>(() => {
    try { const v = Number(localStorage.getItem("ghc.musicVolume")); return v >= 0 && v <= 1 && localStorage.getItem("ghc.musicVolume") !== null ? v : 0.7; } catch { return 0.7; }
  });
  const [muted, setMuted] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const loadedForRef = useRef<string | null>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytLoadedForRef = useRef<string | null>(null);
  const reportedDurRef = useRef<string | null>(null);
  const isStaff = p.me.role === "admin" || p.me.role === "moderator";
  const np = p.music.nowPlaying;

  // Latest-value refs for player callbacks/effects that must not re-subscribe.
  const npRef = useRef(np); npRef.current = np;
  const posRef = useRef(0);
  const volumeRef = useRef(volume); volumeRef.current = volume;
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const resumeAtRef = useRef(0);
  const channelIdRef = useRef(p.channelId); channelIdRef.current = p.channelId;

  useEffect(() => {
    if (!np) return;
    const base = np.positionSec; const started = np.started_at ? Date.now() : null;
    const tick = () => { const v = started ? base + (Date.now() - started) / 1000 : base; posRef.current = v; setPosSec(v); };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [np?.id, np?.started_at, np?.positionSec]);

  // New track: playback-blocked state resets.
  useEffect(() => {
    setBlocked(false);
    loadedForRef.current = null;
  }, [np?.id]);

  function applyYtVolume(player: any) {
    try {
      player.setVolume(Math.round((mutedRef.current ? 0 : volumeRef.current) * 100));
      if (mutedRef.current) player.mute(); else player.unMute();
    } catch {}
  }

  function reportDuration(player: any, item: QueueItem) {
    try {
      const d = Math.round(player.getDuration() || 0);
      const key = `${item.id}:${d}`;
      if (d > 1 && reportedDurRef.current !== key) {
        reportedDurRef.current = key;
        api.reportDuration(channelIdRef.current, item.id, d).catch(() => {});
      }
    } catch {}
  }

  function syncYtToRoom(player: any, item: QueueItem & { positionSec: number }) {
    try {
      const pos = posRef.current || item.positionSec || 0;
      const wantPlay = !!item.started_at;
      if (ytLoadedForRef.current !== item.id) {
        ytLoadedForRef.current = item.id;
        if (wantPlay) player.loadVideoById({ videoId: item.source_ref, startSeconds: pos });
        else player.cueVideoById({ videoId: item.source_ref, startSeconds: pos });
      } else {
        const cur = player.getCurrentTime?.() || 0;
        if (Math.abs(cur - pos) > 2.5) player.seekTo(pos, true);
      }
      if (wantPlay) player.playVideo();
    } catch {}
  }

  // YouTube embed player (official IFrame API), driven by the same server clock as uploads.
  useEffect(() => {
    const item = np;
    if (!item || item.source !== "youtube") {
      if (ytPlayerRef.current) { try { ytPlayerRef.current.stopVideo(); } catch {} ytLoadedForRef.current = null; }
      return;
    }
    if (!ytHostRef.current) return;
    let cancelled = false;
    loadYouTubeApi().then((YT: any) => {
      if (cancelled || !ytHostRef.current) return;
      if (ytPlayerRef.current) { applyYtVolume(ytPlayerRef.current); syncYtToRoom(ytPlayerRef.current, item); reportDuration(ytPlayerRef.current, item); return; }
      const host = document.createElement("div");
      ytHostRef.current.appendChild(host);
      ytPlayerRef.current = new YT.Player(host, {
        width: "100%", height: "100%",
        videoId: item.source_ref,
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: (e: any) => {
            const cur = npRef.current;
            if (cur?.source === "youtube") { applyYtVolume(e.target); syncYtToRoom(e.target, cur); reportDuration(e.target, cur); }
          },
          onStateChange: (e: any) => {
            const cur = npRef.current;
            if (cur?.source !== "youtube") return;
            if (e.data === 1) { setBlocked(false); reportDuration(e.target, cur); }
            else if (e.data === 0) { /* ended: server clock advances the queue */ }
            else if (e.data === 2 && cur.started_at) {
              // No pause: if the embed pauses itself (autoplay policy,
              // buffering stall, background tab), resume it in sync —
              // throttled so a stubborn embed can't spin a resume loop.
              const nowMs = Date.now();
              if (nowMs - resumeAtRef.current > 1500) {
                resumeAtRef.current = nowMs;
                try {
                  const t = e.target.getCurrentTime?.() || 0;
                  if (Math.abs(t - posRef.current) > 1) e.target.seekTo(posRef.current, true);
                  e.target.playVideo();
                } catch {}
              }
              setBlocked(true);
            }
          },
          onError: () => { if (npRef.current?.source === "youtube") setLocalErr("This YouTube video can't be embedded/played here (owner or region restriction). Try another link."); },
        },
      });
    }).catch((e: any) => { if (!cancelled) setLocalErr(e?.message ?? "YouTube player failed to load"); });
    return () => { cancelled = true; };
  }, [np?.id, np?.source, np?.source_ref]);

  // Sync the active source to the server clock. Playback always plays
  // (there is no pause); the only exception is a browser autoplay block,
  // handled by the "Tap to listen" button below.
  useEffect(() => {
    const item = np; if (!item) { audioRef.current?.pause(); return; }
    if (item.source === "youtube") {
      audioRef.current?.pause();
      if (ytPlayerRef.current) syncYtToRoom(ytPlayerRef.current, item);
      return;
    }
    const audio = audioRef.current; if (!audio) return;
    let cancelled = false;
    (async () => {
      const key = `${item.id}:${item.source}`;
      if (loadedForRef.current !== key) {
        loadedForRef.current = key;
        if (item.source === "url") {
          try { const r = await api.musicStreamUrl(item.id); if (!cancelled) { audio.src = r.url; } }
          catch { audio.removeAttribute("src"); }
        } else audio.src = `/api/music/stream/${item.id}`;
      }
      const pos = posRef.current;
      const drift = Math.abs((audio.currentTime || 0) - pos);
      if (drift > 2.5 && audio.duration) { try { audio.currentTime = Math.min(pos, (audio.duration || pos) - 0.1); } catch {} }
      audio.volume = mutedRef.current ? 0 : volumeRef.current;
      if (item.started_at) { audio.play().then(() => setBlocked(false)).catch(() => setBlocked(true)); } else audio.pause();
    })();
    return () => { cancelled = true; };
  }, [np?.id, np?.started_at, np?.positionSec]);

  // YouTube drift correction while playing (server clock is authoritative).
  useEffect(() => {
    if (!np || np.source !== "youtube") return;
    const t = setInterval(() => {
      const item = npRef.current; const player = ytPlayerRef.current;
      if (!item || item.source !== "youtube" || !player || !item.started_at) return;
      try {
        if (player.getPlayerState?.() !== 1) return;
        const cur = player.getCurrentTime?.() || 0;
        if (Math.abs(cur - posRef.current) > 2.5) player.seekTo(posRef.current, true);
        reportDuration(player, item);
      } catch {}
    }, 2500);
    return () => clearInterval(t);
  }, [np?.id, np?.started_at]);

  // Volume/mute apply to whichever source is active.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = muted ? 0 : volume;
    if (ytPlayerRef.current) applyYtVolume(ytPlayerRef.current);
  }, [volume, muted]);

  const memberRows = (() => {
    const byId = new Map<string, any>();
    for (const u of p.allUsers) byId.set(u.id, { userId: u.id, username: u.username, avatarUrl: u.avatarUrl, level: u.level, exp: u.exp, class: u.class, online: u.online, active: false, inVoice: u.voiceChannel === p.channelId });
    for (const m of p.members) { const ex = byId.get(m.userId); byId.set(m.userId, { ...(ex ?? {}), ...m, level: ex?.level, online: true, active: true }); }
    return [...byId.values()].sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || a.username.localeCompare(b.username));
  })();

  async function addUrl() {
    setLocalErr("");
    const url = urlInput.trim();
    if (!url) return;
    try {
      let title: string;
      if (youtubeId(url)) title = "YouTube video"; // server replaces with the real title via oEmbed
      else {
        const raw = url.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "Track";
        try { title = decodeURIComponent(raw); } catch { title = raw; }
      }
      await api.queueTrack(p.channelId, { url, title: title.slice(0, 120), durationSec: 0 });
      setUrlInput("");
      p.refreshMusic();
    } catch (e: any) { setLocalErr(e.message); }
  }

  async function act(fn: () => Promise<any>) { try { await fn(); p.refreshMusic(); } catch (e: any) { setLocalErr(e.message); } }

  // Play-only: used by "Tap to listen" when the browser blocked autoplay.
  // There is deliberately no pause at any level — local or room-wide.
  function playLocal() {
    const item = npRef.current; if (!item) return;
    if (item.source === "youtube") {
      const player = ytPlayerRef.current; if (!player) return;
      try {
        const cur = player.getCurrentTime?.() || 0;
        if (Math.abs(cur - posRef.current) > 1) player.seekTo(posRef.current, true);
        applyYtVolume(player);
        player.playVideo();
        setBlocked(false);
      } catch {}
    } else {
      const audio = audioRef.current; if (!audio) return;
      if (audio.duration && Math.abs((audio.currentTime || 0) - posRef.current) > 1) { try { audio.currentTime = Math.min(posRef.current, audio.duration - 0.1); } catch {} }
      audio.volume = mutedRef.current ? 0 : volumeRef.current;
      audio.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    }
  }

  function changeVolume(v: number) {
    const pct = Math.max(0, Math.min(100, v));
    const vol = Math.pow(pct / 100, 3);
    const nextMuted = pct === 0;
    volumeRef.current = vol; setVolume(vol);
    mutedRef.current = nextMuted; setMuted(nextMuted);
    try { localStorage.setItem("ghc.musicVolume", String(vol)); } catch {}
    const audio = audioRef.current; if (audio) audio.volume = nextMuted ? 0 : vol;
    if (ytPlayerRef.current) { try { if (nextMuted) ytPlayerRef.current.mute(); else { ytPlayerRef.current.setVolume(Math.round(vol * 100)); ytPlayerRef.current.unMute(); } } catch {} }
  }

  function toggleMute() {
    const next = !mutedRef.current;
    mutedRef.current = next; setMuted(next);
    const audio = audioRef.current; if (audio) audio.volume = next ? 0 : volumeRef.current;
    if (ytPlayerRef.current) applyYtVolume(ytPlayerRef.current);
  }

  const queued = p.music.queue.filter((q) => q.status === "queued");
  const pollActive = !!np && !!p.music.poll && p.music.poll.queueId === np.id;
  const pollSecsLeft = pollActive ? Math.max(0, Math.ceil((new Date(p.music.poll!.endsAt).getTime() - Date.now()) / 1000)) : 0;
  const volPct = muted ? 0 : Math.round(Math.cbrt(volume) * 100);

  return (
    <div className="right-col">
      <div className="right-top">
        <section className="right-half" aria-label="Members">
          <div className="section-label">Members — {p.channelName}</div>
          <div className="half-scroll">
            {memberRows.map((m: any) => {
              const fullUser = p.allUsers?.find((a: any) => a.id === m.userId) ?? m;
              const handleView = () => p.onViewUser?.(fullUser);
              return (
                <div key={m.userId} className="member-row" title={m.online ? (m.active ? "Active here" : "Online") : "Offline"} style={{ cursor: "pointer" }} onClick={handleView}>
                  <div style={{ cursor: "pointer" }} onClick={(e: React.MouseEvent) => { e.stopPropagation(); handleView(); }}><Avatar username={m.username} avatarUrl={(m as any).avatarUrl} size={26} presence={m.active ? "active" : m.online ? "online" : "offline"} rank={m.class} /></div>
                  <span className="mname" style={{ cursor: "pointer" }} onClick={handleView}>{m.username}{m.userId === p.me.id ? " (you)" : ""}</span>
                  {m.inVoice && <span title="In voice" aria-label="In voice">🎙</span>}
                  <span className="mlvl">Lv {m.level ?? "?"}</span>
                </div>
              );
            })}
            {memberRows.length === 0 && <div style={{ color: "var(--muted)", fontSize: 14, padding: "4px 8px" }}>No one around yet.</div>}
          </div>
        </section>

        <section className="right-half voice-room" role="button" tabIndex={0}
          aria-label={p.inVoice ? "Leave voice chat" : "Join voice chat"}
          onClick={p.onToggleVoice}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); p.onToggleVoice(); } }}>
          <div className="section-label">Voice — {p.voicePeers.length} connected · {p.inVoice ? "click to leave" : "click to join"}</div>
          <div className="half-scroll">
            {p.voicePeers.length === 0 && (
              <div className="voice-empty">
                <div className="voice-empty-icon" aria-hidden>🎙️</div>
                <div className="voice-empty-title">{p.inVoice ? "You're in voice alone" : "It's quiet in here..."}</div>
                <div className="voice-empty-sub">{p.inVoice ? "Waiting for others — anyone who joins will show up here." : "No one is in voice right now. Click to be the first to join."}</div>
              </div>
            )}
            {p.voicePeers.map((v) => {
              const fullUser = p.allUsers?.find((a: any) => a.id === v.userId) ?? v;
              const handleView = () => p.onViewUser?.(fullUser);
              return (
                <div key={v.userId} className="voice-peer" style={{ cursor: "pointer" }} onClick={handleView}>
                  <div style={{ cursor: "pointer" }} onClick={(e: React.MouseEvent) => { e.stopPropagation(); handleView(); }}><Avatar username={v.username} avatarUrl={v.avatarUrl} size={28} presence="active" /></div>
                  <span style={{ cursor: "pointer" }} onClick={handleView}>{v.username}</span>
                  {p.speakingIds?.includes(v.userId) && <span className="speaking-tag">speaking...</span>}
                  <span className="vstate">{v.muted ? "🔇 muted" : "🎙 live"}{v.deafened ? " · deafened" : ""}</span>
                </div>
              );
            })}
            {p.voiceError && <div className="field-error" style={{ marginTop: 8 }}>{p.voiceError}</div>}
          </div>
        </section>
      </div>

      <audio ref={audioRef} preload="none" style={{ display: "none" }}
        onPlay={() => { if (npRef.current?.source !== "youtube") setBlocked(false); }}
        onPause={() => {
          // Play-only, same as the YouTube embed: if the (hidden, control-less)
          // audio element pauses itself, resume in sync — throttled, and never
          // when the track ended, switched to YouTube, or stopped entirely.
          const item = npRef.current; const audio = audioRef.current;
          if (!item || item.source === "youtube" || !item.started_at || !audio || audio.ended || !audio.getAttribute("src")) return;
          const nowMs = Date.now();
          if (nowMs - resumeAtRef.current <= 1500) return;
          resumeAtRef.current = nowMs;
          if (audio.duration && Math.abs((audio.currentTime || 0) - posRef.current) > 1) { try { audio.currentTime = Math.min(posRef.current, audio.duration - 0.1); } catch {} }
          audio.play().catch(() => setBlocked(true));
        }}
        onLoadedMetadata={() => {
          const item = npRef.current; const audio = audioRef.current;
          if (item && audio && Number.isFinite(audio.duration) && audio.duration > 1 && Math.round(audio.duration) !== item.duration_sec)
            api.reportDuration(channelIdRef.current, item.id, Math.round(audio.duration)).catch(() => {});
        }} />
      <section className="media-fixed" aria-label="Now playing">
        <div className="section-label media-label" style={{ paddingLeft: 0 }}>NOW PLAYING</div>
        <div className="media-body">
          <div className="yt-wrap" style={{ display: np?.source === "youtube" ? "block" : "none" }} aria-hidden={np?.source !== "youtube"}>
            <div ref={ytHostRef} />
          </div>
          {np ? (
            <>
              <div className="now-playing" style={{ flex: "none" }}>
                <div className="np-top">
                  <div className="np-art" aria-hidden>
                    {np.source === "youtube"
                      ? <img src={`https://i.ytimg.com/vi/${np.source_ref}/hqdefault.jpg`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 8 }} onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
                      : np.thumb_key ? <img src={`/api/files/thumb/${np.thumb_key}`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 8 }} /> : "🎵"}
                  </div>
                  <div className="np-meta" style={{ minWidth: 0 }}>
                    <div className="np-title">{np.title}</div>
                    <div className="np-artist">{np.artist || "Unknown artist"}</div>
                    <div className="np-req">requested by {np.requester ?? "someone"}</div>
                  </div>
                </div>
                <div className="np-progress"><i style={{ width: np.duration_sec ? `${Math.min(100, (posSec / np.duration_sec) * 100)}%` : "0%" }} /></div>
                <div className="np-times"><span>{fmtDur(posSec)}</span><span>{np.duration_sec ? fmtDur(np.duration_sec) : "—"}</span></div>
                <div className="np-controls" title="Your volume only — it doesn't affect anyone else">
                  <button className="mini-btn" onClick={toggleMute} aria-label={muted ? "Unmute music for yourself" : "Mute music for yourself"} title={muted ? "Unmute (you only)" : "Mute (you only)"}>
                    {muted || volume === 0 ? "🔇" : volume < 0.5 ? "🔉" : "🔊"}
                  </button>
                  <input type="range" min={0} max={100} step={1} value={volPct} aria-label="Your music volume (only affects you)"
                    title="Your volume only — doesn't affect anyone else"
                    onChange={(e) => changeVolume(Number(e.target.value))} />
                  <span className="np-vol-val">{volPct}%</span>
                </div>
                {blocked && np.started_at && <button className="mini-btn primary" onClick={playLocal}>🔊 Tap to listen</button>}
                <div className="np-skip-row">
                  {pollActive
                    ? <button className="mini-btn np-skip-btn" disabled title="A skip vote is running — vote in the poll in the middle of the chat">🗳 Voting… {pollSecsLeft}s</button>
                    : <button className="mini-btn primary np-skip-btn" onClick={() => act(() => api.startSkipVote(p.channelId))} title="Start a 30-second skip-vs-retain vote for everyone in this channel">🗳 Vote to skip</button>}
                  {isStaff && <button className="mini-btn danger np-clear-btn" onClick={() => act(() => api.clearQueue(p.channelId))}>Clear queue</button>}
                </div>
              </div>
              <div className="queue-block">
                <div className="section-label" style={{ paddingLeft: 0 }}>UP NEXT ({queued.length})</div>
                {queued.length === 0
                  ? <div className="queue-empty">Nothing queued — add a song below.</div>
                  : (
                    <div className="queue-list">
                      {queued.map((q, i) => (
                        <div key={q.id} className="queue-item">
                          <span style={{ color: "var(--muted)", width: 16 }}>{i + 1}.</span>
                          <span className="qt">{q.title}{q.artist ? ` — ${q.artist}` : ""} <span style={{ color: "var(--muted)" }}>({q.requester})</span></span>
                          {q.duration_sec > 0 && <span style={{ color: "var(--muted)" }}>{fmtDur(q.duration_sec)}</span>}
                          {q.source === "youtube" && <span title="YouTube" aria-label="YouTube">▶️</span>}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            </>
          ) : (
            <div className="empty-player" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flex: 1, textAlign: "center", padding: 24 }}>
              <div style={{ fontSize: 48, marginBottom: 12 }}>🎧</div>
              <div style={{ fontSize: 20.5, fontWeight: 600, marginBottom: 8 }}>It's too quiet here...</div>
              <div style={{ color: "var(--muted)", fontSize: 15 }}>Paste a YouTube link or a direct audio URL (.mp3, .ogg, .wav, .m4a) below to start the vibe</div>
            </div>
          )}
        </div>

        <div className="media-request">
          <div className="section-label" style={{ paddingLeft: 0 }}>Request a song</div>
          <div className="search-row">
            <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="Paste a YouTube link or direct audio URL" aria-label="Audio URL or YouTube link"
              onKeyDown={(e) => { if (e.key === "Enter" && urlInput.trim()) void addUrl(); }} />
            <button className="mini-btn primary" disabled={!urlInput.trim()} onClick={() => void addUrl()}>Queue</button>
          </div>
          {localErr && <div className="field-error">{localErr}</div>}
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>YouTube links play through the official YouTube embed, synced for everyone. Direct audio URLs (.mp3, .ogg, .wav, .m4a) also work. Music plays for everyone in the channel.</div>
        </div>
      </section>
    </div>
  );
}
