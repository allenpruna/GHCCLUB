import { useCallback, useEffect, useRef, useState } from "react";
import { api, type StageItem, type StageState } from "../lib/api";

declare global {
  interface Window { YT?: any; onYouTubeIframeAPIReady?: () => void; }
}

/** Stage / movie popup: everyone in the channel watches the same video in
 *  sync, driven by the server clock (started_at + start_offset_sec).
 *  Opens as a centered overlay; closes via the × button or Escape. */
export default function StagePopup({ open, channelId, me, onClose }: {
  open: boolean; channelId: string; me: any; onClose: () => void;
}) {
  const [state, setState] = useState<StageState | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [err, setErr] = useState("");
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const posRef = useRef(0);
  const loadedForRef = useRef<string | null>(null);
  const resumeAtRef = useRef(0);
  const cancelledRef = useRef(false);

  // Fetch stage state when opened / on WS updates (parent passes a fresh state).
  useEffect(() => {
    if (!open) { setState(null); return; }
    api.stage(channelId).then(setState).catch(() => {});
  }, [open, channelId]);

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

  // Sync playback to server clock whenever state changes.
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
            playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0 },
            events: {
              onReady: (e: any) => {
                const cur = state?.nowPlaying;
                if (cur?.source === "youtube") { syncYt(e.target, cur); }
              },
              onStateChange: (e: any) => {
                const cur = state?.nowPlaying;
                if (cur?.source !== "youtube") return;
                if (e.data === 0) { /* ended — server advances queue */ }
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
    // Direct video file / URL.
    ytPlayerRef.current?.stopVideo?.();
    const video = videoRef.current; if (!video) return;
    (async () => {
      const key = `${item.id}:${item.source}`;
      if (loadedForRef.current !== key) {
        loadedForRef.current = key;
        try { video.src = item.source_ref; } catch { video.removeAttribute("src"); }
      }
      video.muted = false;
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
    } catch {}
  }

  async function addItem() {
    setErr("");
    const raw = urlInput.trim();
    if (!raw) return;
    const vid = videoIdFromUrl(raw);
    if (vid) {
      await api.queueStage(channelId, { title: "YouTube video", source: "youtube", source_ref: vid, thumb_url: null, duration_sec: 0 });
      setUrlInput("");
      return;
    }
    // Treat as direct URL.
    await api.queueStage(channelId, { title: raw, source: "direct", source_ref: raw, thumb_url: null, duration_sec: 0 });
    setUrlInput("");
  }

  async function control(action: string, seekSec?: number) {
    try { await api.stageControl(channelId, { action, seek_sec: seekSec }); }
    catch (e: any) { setErr(e?.message ?? "Control failed"); }
  }

  if (!open) return null;

  const np = state?.nowPlaying;
  const isStaff = ["creator","admin","moderator","hunter"].includes(me?.role ?? "");
  const canControl = isStaff || (np ? np.requested_by === me.id : false);

  return (
    <div className="overlay stage-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true" aria-label="Stage">
      <div className="modal wide stage-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <h2>Stage <span style={{ fontSize: 14, fontWeight: 400, color: "var(--muted)", marginLeft: 6 }}>{channelId}</span></h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close stage">✕</button>
        </div>
        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 10, height: "64vh", overflow: "hidden" }}>
          <div style={{ flex: 1, minHeight: 0, background: "#000", borderRadius: 10, overflow: "hidden", position: "relative" }}>
            {np?.source === "youtube" && (
              <div ref={ytHostRef} style={{ width: "100%", height: "100%" }} />
            )}
            {np && np.source !== "youtube" && (
              <video ref={videoRef} autoPlay playsInline style={{ width: "100%", height: "100%", display: "block" }} />
            )}
            {!np && (
              <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}>
                <span style={{ fontSize: 40, marginBottom: 8 }}>🎬</span>
                <div>Nothing playing yet. Add a YouTube link or video URL to start the stage.</div>
              </div>
            )}
            {err && <div style={{ position: "absolute", bottom: 10, left: 10, right: 10, color: "#ff8a8a", fontSize: 12, background: "rgba(0,0,0,.6)", padding: "6px 10px", borderRadius: 6, textAlign: "center" }}>{err}</div>}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "0 10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
              <button className="mini-btn" disabled={!np || !canControl} onClick={() => np?.started_at ? control("pause") : control("play")}>
                {np?.started_at ? "⏸ Pause" : "▶ Play"}
              </button>
              <button className="mini-btn" disabled={!np || !canControl} onClick={() => control("skip")}>⏭ Skip</button>
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{np ? `${Math.floor((posRef.current || 0) / 60)}:${String(Math.floor((posRef.current || 0) % 60)).padStart(2,"0")} / ${Math.floor(np.duration_sec || 0)}` : "0:00 / 0:00"}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addItem()} placeholder="YouTube or video URL…" style={{ flex: 1, minWidth: 0, padding: "6px 10px", border: "1px solid var(--border)", borderRadius: 8, background: "var(--panel)", color: "var(--text)", fontSize: 13 }} />
              <button className="mini-btn primary" onClick={addItem} disabled={!urlInput.trim()}>Add</button>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "0 10px", overflowY: "auto", maxHeight: "40vh" }}>
            <div style={{ fontWeight: 600, fontSize: 12.5, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".08em" }}>Queue ({state?.queue.length ?? 0})</div>
            {(state?.queue ?? []).map((item) => (
              <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13 }}>
                <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 700 }}>{item.position}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>{item.title}</span>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{item.requester ?? "—"}</span>
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => void api.removeStage(channelId, item.id).catch(() => {})} disabled={!isStaff && item.requested_by !== me.id} title="Remove">✕</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
