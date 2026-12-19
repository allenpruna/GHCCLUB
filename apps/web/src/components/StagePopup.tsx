import { useCallback, useEffect, useRef, useState } from "react";
import { api, type StageItem, type StageState } from "../lib/api";

declare global {
  interface Window { YT?: any; onYouTubeIframeAPIReady?: () => void; }
}

/** Stage / movie popup: everyone in the channel watches the same video in
 *  sync, driven by the server clock (started_at + start_offset_sec).
 *  Opening and viewing is free; queueing or starting playback costs 50 EXP. */
export default function StagePopup({ open, channelId, me, onClose, onMinimize, minimized }: {
  open: boolean; channelId: string; me: any; onClose: () => void; onMinimize: () => void; minimized: boolean;
}) {
  const [state, setState] = useState<StageState | null>(null);
  const [isMinimized, setIsMinimized] = useState(minimized);
  const [urlInput, setUrlInput] = useState("");
  const [err, setErr] = useState("");           // inline invalid-link message under the input
  const [linkErr, setLinkErr] = useState("");   // modal popup: invalid link
  const [confirmType, setConfirmType] = useState<"queue" | "play" | "remove" | "clear" | null>(null);
  const [pendingUrl, setPendingUrl] = useState("");
  const [pendingRemoveId, setPendingRemoveId] = useState("");   // url waiting to be queued after confirm
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const posRef = useRef(0);
  const loadedForRef = useRef<string | null>(null);
  const resumeAtRef = useRef(0);
  const cancelledRef = useRef(false);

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
              onReady: (e: any) => { const cur = state?.nowPlaying; if (cur?.source === "youtube") syncYt(e.target, cur); },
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

  /** Validate a pasted link. Returns { source, source_ref } or null if invalid. */
  function validateLink(raw: string): { source: "youtube" | "direct"; source_ref: string; title: string } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const vid = videoIdFromUrl(trimmed);
    if (vid) return { source: "youtube", source_ref: vid, title: "YouTube video" };
    try {
      const u = new URL(trimmed);
      if (u.protocol === "http:" || u.protocol === "https:") {
        return { source: "direct", source_ref: trimmed, title: u.pathname.split("/").pop() || trimmed };
      }
    } catch {}
    return null;
  }

  async function handleAddUrl() {
    setErr(""); setLinkErr("");
    const v = validateLink(urlInput);
    if (!v) { setLinkErr("Invalid link. Paste a valid YouTube or direct video URL."); return; }
    setPendingUrl(v.source_ref);
    setConfirmType("queue");
  }

  async function doQueue() {
    if (!pendingUrl) return;
    const v = validateLink(pendingUrl);
    if (!v) { setConfirmType(null); setPendingUrl(""); return; }
    try {
      await api.queueStage(channelId, { title: v.title, source: v.source, source_ref: v.source_ref, thumb_url: null, duration_sec: 0 });
    } catch (e: any) {
      setErr(e?.message ?? "Could not queue video.");
    }
    setConfirmType(null); setPendingUrl(""); setUrlInput("");
  }

  async function doPlay() {
    try { await api.stageControl(channelId, { action: "play", seek_sec: undefined }); }
    catch (e: any) { setErr(e?.message ?? "Could not start playback."); }
    setConfirmType(null);
  }

  async function doRemove() {
    if (!pendingRemoveId) return;
    try {
      await api.removeStage(channelId, pendingRemoveId);
    } catch (e: any) {
      setErr(e?.message ?? "Could not remove video.");
    }
    setConfirmType(null); setPendingRemoveId("");
  }

  async function doClear() {
    try {
      await api.clearStage(channelId);
    } catch (e: any) {
      setErr(e?.message ?? "Could not clear queue.");
    }
    setConfirmType(null);
  }

  function control(action: string, seekSec?: number) {
    if (action === "play") { setConfirmType("play"); return; }
    api.stageControl(channelId, { action, seek_sec: seekSec }).catch((e: any) => setErr(e?.message ?? "Control failed"));
  }

  if (!open) return null;

  const np = state?.nowPlaying;
  const isStaff = ["creator","admin","moderator","hunter"].includes(me?.role ?? "");
  const canControl = isStaff || (np ? np.requested_by === me.id : false);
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
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: "90vw", height: "90vh", maxWidth: "90vw", maxHeight: "90vh", overflow: "hidden", position: "relative" }}>
        {/* Player fills entire popup */}
        <div style={{ width: "100%", height: "100%", background: "#000", overflow: "hidden" }}>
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
          {err && <div style={{ position: "absolute", bottom: 12, left: 0, right: 0, color: "#ff8a8a", fontSize: 12, textAlign: "center" }}>{err}</div>}
        </div>

        {/* Top-left: Stage label */}
        <div style={{ position: "absolute", top: 10, left: 10, zIndex: 5, fontWeight: 700, fontSize: 14, color: "var(--text)" }}>
          Stage
        </div>

        {/* Bottom-left: volume control */}
        <div style={{ position: "absolute", bottom: 12, left: 12, zIndex: 5, display: "flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,.35)", borderRadius: 8, padding: "6px 10px" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>Vol</span>
          <input type="range" min={0} max={100} step={1} defaultValue={70} style={{ width: 110 }} />
          <button className="icon-btn" aria-label="Mute volume">🔊</button>
        </div>

        {/* Bottom-right: scrollable queue container + queue controls */}
        <div style={{ position: "absolute", bottom: 0, right: 0, width: "42vw", maxWidth: "42vw", zIndex: 5, background: "rgba(0,0,0,.35)", borderRadius: "12px 0 0 12px", overflow: "hidden", display: "flex", flexDirection: "column" }}>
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
          <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "8px 10px", borderTop: "1px solid rgba(255,255,255,.12)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleAddUrl()} placeholder="YouTube or video URL…" style={{ flex: 1, minWidth: 0, padding: "6px 10px", border: "1px solid var(--border)", borderRadius: 8, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13 }} />
              <button className="mini-btn primary" onClick={handleAddUrl} disabled={!urlInput.trim()}>Add</button>
            </div>
            <button className="mini-btn" disabled={!np || !canControl || !canAfford} onClick={() => control("skip")}>⏭ Skip</button>
            {isStaff && (
              <button className="mini-btn" disabled={!np} onClick={() => { setPendingRemoveId(""); setConfirmType("clear"); }}>🗑 Clear all</button>
            )}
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
              : confirmType === "clear" ? "Clearing the entire stage queue. This cannot be undone."
              : "Starting playback will consume <b>50 EXP</b>."}
          </p>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>You have <b>{meExp} EXP</b>. Continue?</p>
        </div>
        <div style={{ padding: 10, display: "flex", gap: 10, justifyContent: "center" }}>
          <button className="mini-btn" onClick={() => setConfirmType(null)}>No</button>
          <button className="mini-btn primary" disabled={confirmType === "remove" ? !canAffordRemove : !canAfford} onClick={confirmType === "queue" ? doQueue : confirmType === "remove" ? doRemove : confirmType === "clear" ? doClear : doPlay}>Yes</button>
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
