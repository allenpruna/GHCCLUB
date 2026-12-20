import { useCallback, useEffect, useRef, useState } from "react";
import { api, type StageItem, type StageState } from "../lib/api";

declare global {
  interface Window { YT?: any; onYouTubeIframeAPIReady?: () => void; }
}

/** Stage / movie popup: everyone in the channel watches the same video in
 *  sync, driven by the server clock (started_at + start_offset_sec).
 *  Opening and viewing is free; queueing or starting playback costs 50 EXP. */
export default function StagePopup({ stage: stageProp, open, channelId, me, onClose, onMinimize, minimized }: {
  stage: StageState | null; open: boolean; channelId: string; me: any; onClose: () => void; onMinimize: () => void; minimized: boolean;
}) {
  const [state, setState] = useState<StageState | null>(null);
  const [isMinimized, setIsMinimized] = useState(minimized);
  const [urlInput, setUrlInput] = useState("");
  const [err, setErr] = useState("");           // inline invalid-link message under the input
  const [linkErr, setLinkErr] = useState("");   // modal popup: invalid link
  const [confirmType, setConfirmType] = useState<"queue" | "remove" | null>(null);
  const [pendingLink, setPendingLink] = useState<{ source: "youtube" | "direct" | "facebook" | "twitch"; source_ref: string; title: string } | null>(null);
  const [pendingRemoveId, setPendingRemoveId] = useState("");   // url waiting to be queued after confirm
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const posRef = useRef(0);
  const loadedForRef = useRef<string | null>(null);
  const resumeAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const [volume, setVolume] = useState(70);

  useEffect(() => {
    if (!open) { setState(null); return; }
    if (stageProp) { setState(stageProp); return; }
    api.stage(channelId).then(setState).catch(() => {});
  }, [open, channelId, stageProp]);

  function loadYtApi(): Promise<any> {
    if (window.YT) return Promise.resolve(window.YT);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("YouTube player timed out")), 10000);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { clearTimeout(t); try { prev?.(); } catch {} resolve(window.YT); };
      const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.async = true;
      s.onerror = () => { clearTimeout(t); reject(new Error("YouTube player failed to load")); };
      document.head.appendChild(s);
    });
  }

  const videoIdFromUrl = useCallback((url: string): string | null => {
    try {
      const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    } catch { return null; }
  }, []);

  useEffect(() => {
    const item = state?.nowPlaying;
    if (!item) { videoRef.current?.pause(); ytPlayerRef.current?.stopVideo?.(); loadedForRef.current = null; return; }
    const base = item.positionSec ?? 0;
    const started = item.started_at ? Date.now() : null;
    const tick = () => { posRef.current = started ? base + (Date.now() - started) / 1000 : base; };
    tick();
    const t = setInterval(tick, 250);
    if (item.source === "youtube") {
      videoRef.current?.pause();
      loadYtApi().then((YT: any) => {
        if (cancelledRef.current || !ytHostRef.current) return;
        if (!ytPlayerRef.current) {
          const host = document.createElement("div"); ytHostRef.current!.appendChild(host);
          ytPlayerRef.current = new YT.Player(host, {
            width: "100%", height: "100%", videoId: item.source_ref,
            playerVars: { autoplay: 0, controls: 0, showinfo: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0 },
            events: {
              onReady: (e: any) => { const cur = state?.nowPlaying; if (cur?.source === "youtube") { syncYt(e.target, cur); e.target.hideControls?.(); } },
              onStateChange: (e: any) => {
                const cur = state?.nowPlaying;
                if (cur?.source !== "youtube") return;
                if (e.data === 0) { api.stageAdvance(channelId).catch(() => {}); }
                else if (e.data === 2 && cur.started_at) {
                  const nowMs = Date.now();
                  if (nowMs - resumeAtRef.current > 1500) {
                    resumeAtRef.current = nowMs;
                    try { const tt = e.target.getCurrentTime?.() || 0; if (Math.abs(tt - posRef.current) > 1) e.target.seekTo(posRef.current, true); e.target.playVideo(); } catch {}
                  }
                }
              },
              onError: () => setErr("This YouTube video can't be embedded here. Try another link."),
            },
          });
        } else { syncYt(ytPlayerRef.current, item); }
      }).catch((e: any) => setErr(e?.message ?? "YouTube player failed to load"));
      return;
    }
    ytPlayerRef.current?.stopVideo?.();
    const video = videoRef.current; if (!video) return;
    (async () => {
      const key = `${item.id}:${item.source}`;
      if (loadedForRef.current !== key) {
        loadedForRef.current = key;
        try { video.src = item.source_ref; } catch { video.removeAttribute("src"); }
      }
      video.muted = false;
      video.onended = () => { api.stageAdvance(channelId).catch(() => {}); };
      if (item.started_at) { try { video.currentTime = posRef.current; video.play(); } catch {} }
      else { try { video.pause(); } catch {} }
    })();
    return () => clearInterval(t);
  }, [state?.nowPlaying, channelId]);

  function syncYt(player: any, item: StageItem & { positionSec: number }) {
    try {
      const pos = posRef.current || item.positionSec || 0;
      const wantPlay = !!item.started_at;
      if (loadedForRef.current !== item.id) {
        loadedForRef.current = item.id;
        if (wantPlay) player.loadVideoById({ videoId: item.source_ref, startSeconds: pos });
        else player.cueVideoById({ videoId: item.source_ref, startSeconds: pos });
      } else {
        const cur = player.getCurrentTime?.() || 0;
        if (Math.abs(cur - pos) > 2.5) player.seekTo(pos, true);
      }
      if (wantPlay) player.playVideo();
      player.hideControls?.();
    } catch {}
  }

  useEffect(() => {
    if (ytPlayerRef.current?.setVolume) ytPlayerRef.current.setVolume(volume);
    if (videoRef.current) videoRef.current.volume = volume / 100;
  }, [volume]);

  /** Validate a pasted link. Returns { source, source_ref } or null if invalid. */
  function validateLink(raw: string): { source: "youtube" | "direct" | "facebook" | "twitch"; source_ref: string; title: string } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const vid = videoIdFromUrl(trimmed);
    if (vid) return { source: "youtube", source_ref: vid, title: "YouTube video" };

    // Facebook video
    try {
      const u = new URL(trimmed);
      const host = u.hostname.toLowerCase();
      if (host === "facebook.com" || host === "www.facebook.com" || host === "fb.watch") {
        return { source: "facebook", source_ref: trimmed, title: "Facebook video" };
      }
      if (host === "twitch.tv" || host === "www.twitch.tv") {
        return { source: "twitch", source_ref: trimmed, title: "Twitch stream" };
      }
      if (u.protocol === "http:" || u.protocol === "https:") {
        return { source: "direct", source_ref: trimmed, title: u.pathname.split("/").pop() || trimmed };
      }
    } catch {}
    return null;
  }

  function iframeSrc(item: StageItem): string {
    const host = window.location.hostname;
    if (item.source === "facebook") {
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(item.source_ref)}&show_text=0&width=100%&height=100%&mute_autoplay=true`;
    }
    if (item.source === "twitch") {
      const u = new URL(item.source_ref);
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts[0] === "videos") {
        return `https://player.twitch.tv/?video=${parts[1]}&parent=${host}&muted=true&autoplay=true`;
      }
      return `https://player.twitch.tv/?channel=${parts[0]}&parent=${host}&muted=true&autoplay=true`;
    }
    return item.source_ref;
  }

  async function handleAddUrl() {
    setErr(""); setLinkErr("");
    const v = validateLink(urlInput);
    if (!v) { setLinkErr("Invalid link. Paste a valid YouTube, Facebook, Twitch, or direct video URL."); return; }
    setPendingLink(v);
    setConfirmType("queue");
  }

  async function doQueue() {
    if (!pendingLink) return;
    try {
      await api.queueStage(channelId, { title: pendingLink.title, source: pendingLink.source, source_ref: pendingLink.source_ref, thumb_url: null, duration_sec: 0 });
    } catch (e: any) {
      setErr(e?.message ?? "Could not queue video.");
    }
    api.stage(channelId).then(setState).catch(() => {});
    setConfirmType(null); setPendingLink(null); setUrlInput("");
  }

  async function doRemove() {
    if (!pendingRemoveId) return;
    try {
      await api.removeStage(channelId, pendingRemoveId);
    } catch (e: any) {
      setErr(e?.message ?? "Could not remove video.");
    }
    api.stage(channelId).then(setState).catch(() => {});
    setConfirmType(null); setPendingRemoveId("");
  }

  function control(action: string, seekSec?: number) {
    api.stageControl(channelId, { action, seek_sec: seekSec }).catch((e: any) => setErr(e?.message ?? "Control failed"));
  }

  if (!open) return null;

  const np = state?.nowPlaying;
  const isStaff = ["creator","admin","moderator","hunter"].includes(me?.role ?? "");
  const meExp = me?.exp ?? 0;
  const canAfford = meExp >= 50;
  const canAffordRemove = meExp >= 100;

  const minimizedBar = (
    <div className="stage-minimized" role="button" tabIndex={0}       onClick={() => setIsMinimized(false)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setIsMinimized(false); } }} aria-label="Restore stage">
      <span style={{ fontSize: 20 }}>🎬</span>
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600, marginLeft: 6 }}>
        {np?.title || "Stage"}
      </span>
      <span style={{ fontSize: 14 }}>▶</span>
    </div>
  );

  const modalContent = (
      <div className="overlay" onClick={onClose}>
        <div className="modal stage-modal" onClick={(e) => e.stopPropagation()} style={{ width: "90vw", height: "90vh", maxWidth: "90vw", maxHeight: "90vh", overflow: "hidden", position: "relative" }}>
        {/* Player fills entire popup */}
        <div className="stage-player-container" style={{ width: "100%", height: "100%", background: "#000", overflow: "hidden" }}>
          {np?.source === "youtube" && (
            <div ref={ytHostRef} style={{ width: "100%", height: "100%" }} />
          )}
          {(np?.source === "facebook" || np?.source === "twitch") && (
            <iframe
              ref={iframeRef}
              src={np ? iframeSrc(np) : ""}
              style={{ width: "100%", height: "100%", display: "block", border: "none" }}
              allow="autoplay; fullscreen"
              allowFullScreen
            />
          )}
          {np && np.source === "direct" && (
            <video ref={videoRef} autoPlay playsInline style={{ width: "100%", height: "100%", display: "block" }} />
          )}
          {!np && (
            <div className="stage-nothing-playing" style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}>
              <span style={{ fontSize: 40, marginBottom: 8 }}>🎬</span>
              <div>Nothing playing yet. Add a YouTube, Facebook, Twitch, or video URL to start the stage.</div>
            </div>
          )}
          {err && <div style={{ position: "absolute", bottom: 12, left: 0, right: 0, color: "#ff8a8a", fontSize: 12, textAlign: "center" }}>{err}</div>}
          {np && (
            <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 2, pointerEvents: "auto", background: "transparent" }} />
          )}
        </div>

        {/* Top-left: Stage label */}
        <div className="stage-label" style={{ position: "absolute", top: 10, left: 10, zIndex: 5, fontWeight: 700, fontSize: 14, color: "var(--text)" }}>
          Stage
        </div>
        <button className="stage-close-mobile" onClick={onClose} aria-label="Close stage">✕</button>

        {/* Bottom-left: volume control (desktop) */}
        <div className="stage-volume-control stage-volume-desktop" style={{ position: "absolute", bottom: 12, left: 12, zIndex: 5, display: "flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,.35)", borderRadius: 8, padding: "6px 10px" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>Vol</span>
          <input type="range" min={0} max={100} step={1} value={volume} onChange={(e) => setVolume(parseInt(e.target.value, 10))} style={{ width: 110 }} />
          <span style={{ fontSize: 11, color: "var(--text)", fontWeight: 600, minWidth: 20, textAlign: "right" }}>{volume}%</span>
        </div>

        {/* Bottom-right: scrollable queue container + queue controls */}
        <div className="stage-queue-panel" style={{ position: "absolute", bottom: 0, right: 0, width: "42vw", maxWidth: "42vw", zIndex: 5, background: "rgba(0,0,0,.35)", borderRadius: "12px 0 0 12px", overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <div style={{ overflowY: "auto", flex: 1, padding: "8px 10px" }}>
            <div style={{ fontWeight: 600, fontSize: 12.5, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 6 }}>Queue ({state?.queue.length ?? 0})</div>
            {(state?.queue ?? []).map((item) => (
              <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 8px", background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.08)", borderRadius: 7, fontSize: 13, marginBottom: 5 }}>
                <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 700 }}>{item.position}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>{item.title}</span>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{item.requester ?? "—"}</span>
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => { setPendingRemoveId(item.id); setConfirmType("remove"); }} disabled={!isStaff && item.requested_by !== me.id} title="Remove">✕</button>
              </div>
            ))}
          </div>
          {/* Mobile volume control (shown above input field on mobile) */}
          <div className="stage-volume-control stage-volume-mobile" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,.35)", borderRadius: 8, padding: "6px 10px", width: "100%" }}>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>Vol</span>
            <input type="range" min={0} max={100} step={1} value={volume} onChange={(e) => setVolume(parseInt(e.target.value, 10))} style={{ flex: 1 }} />
            <span style={{ fontSize: 11, color: "var(--text)", fontWeight: 600, minWidth: 20, textAlign: "right" }}>{volume}%</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", padding: "8px 10px", borderTop: "1px solid rgba(255,255,255,.12)" }}>
            <div style={{ width: "100%", display: "flex", alignItems: "center", gap: 6 }}>
              <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleAddUrl()} placeholder="YouTube or video URL…" style={{ flex: 1, minWidth: 0, padding: "6px 10px", border: "1px solid var(--border)", borderRadius: 8, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13 }} />
              <button className="mini-btn primary" onClick={handleAddUrl} disabled={!urlInput.trim()}>Add</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const invalidPopup = linkErr ? (
    <div className="overlay" onClick={() => setLinkErr("")}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="modal-head" style={{ justifyContent: "center" }}><h2>Invalid link</h2></div>
        <div className="modal-body" style={{ padding: 20, textAlign: "center" }}>
          <p style={{ margin: 0, color: "var(--text)" }}>{linkErr}</p>
        </div>
        <div style={{ padding: 12, display: "flex", justifyContent: "flex-end" }}>
          <button className="mini-btn" onClick={() => setLinkErr("")}>OK</button>
        </div>
      </div>
    </div>
  ) : null;

  const confirmPopup = confirmType ? (
    <div className="overlay" onClick={() => setConfirmType(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
        <div className="modal-head" style={{ justifyContent: "center" }}><h2>Confirm</h2></div>
        <div className="modal-body" style={{ padding: 20, textAlign: "center" }}>
          <p style={{ margin: "0 0 10px", color: "var(--text)" }}>
            {confirmType === "queue" ? "Queueing this video will consume <b>50 EXP</b>."
             : confirmType === "remove" ? "Removing this video will consume <b>100 EXP</b>."
             : ""}
          </p>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>You have <b>{meExp} EXP</b>. Continue?</p>
        </div>
        <div style={{ padding: 10, display: "flex", gap: 10, justifyContent: "center" }}>
          <button className="mini-btn" onClick={() => setConfirmType(null)}>No</button>
          <button className="mini-btn primary" disabled={confirmType === "remove" ? !canAffordRemove : !canAfford} onClick={confirmType === "queue" ? doQueue : doRemove}>Yes</button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {!isMinimized && modalContent}
      {invalidPopup}
      {confirmPopup}
      {isMinimized && minimizedBar}
    </>
  );
}
