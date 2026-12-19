import { useEffect, useRef, useState } from "react";
import { api, type Settings } from "../lib/api";
import Avatar from "./Avatar";
import { listAudioDevices, MIC_PROCESSING } from "../lib/voice";

interface Props { me: any; settings: Settings; onSave: (s: Settings) => void; onClose: () => void; onLogout: () => void; voiceLevel?: number; initialTab?: "audio" | "appearance" | "notifications" | "account" | "profile" | "permissions"; onAvatarChange?: (url: string | null) => void }

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return <button type="button" className={`toggle${on ? " on" : ""}`} onClick={onClick} aria-label={label} aria-pressed={on} />;
}

export default function SettingsModal({ me, settings, onSave, onClose, onLogout, initialTab, onAvatarChange }: Props) {
  const [tab, setTab] = useState<"audio" | "appearance" | "notifications" | "account" | "profile" | "permissions">(initialTab ?? "audio");
  const [s, setS] = useState<Settings>(settings);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [canOutput, setCanOutput] = useState(false);
  const [level, setLevel] = useState(0);
  const [testing, setTesting] = useState(false);
  const [outputTesting, setOutputTesting] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [adminUsers, setAdminUsers] = useState<any[]>([]);
  const [refLink, setRefLink] = useState("");
  const [refBusy, setRefBusy] = useState(false);
  const [refErr, setRefErr] = useState("");
  const [refCopied, setRefCopied] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<string | null | undefined>(undefined);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarErr, setAvatarErr] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const displayAvatar = avatarOverride !== undefined ? avatarOverride : (profile?.user?.avatarUrl ?? me.avatarUrl ?? null);

  async function onAvatarFile(f: File) {
    setAvatarErr("");
    if (!f.type.startsWith("image/")) { setAvatarErr("Please choose an image file."); return; }
    if (f.size > 25 * 1024 * 1024) { setAvatarErr("Image must be 25 MB or smaller."); return; }
    setAvatarBusy(true);
    try {
      const r = await api.uploadAvatar(f);
      setAvatarOverride(r.avatarUrl);
      onAvatarChange?.(r.avatarUrl);
    } catch (e: any) { setAvatarErr(e.message ?? "Upload failed"); }
    finally { setAvatarBusy(false); }
  }
  async function removeAvatar() {
    setAvatarBusy(true); setAvatarErr("");
    try { await api.deleteAvatar(); setAvatarOverride(null); onAvatarChange?.(null); }
    catch (e: any) { setAvatarErr(e.message ?? "Could not remove picture"); }
    finally { setAvatarBusy(false); }
  }
  const [saved, setSaved] = useState(false);
  const [roleChange, setRoleChange] = useState<{ userId: string; username: string; currentRole: string; newRole: string } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outCtxRef = useRef<AudioContext | null>(null);
  const outTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    listAudioDevices().then((d) => { setInputs(d.inputs); setOutputs(d.outputs); setCanOutput(d.canSelectOutput); }).catch(() => {});
    api.profile().then(setProfile).catch(() => {});
    navigator.mediaDevices?.addEventListener?.("devicechange", () => listAudioDevices().then((d) => { setInputs(d.inputs); setOutputs(d.outputs); }).catch(() => {}));
    return () => { stopTest(); stopOutputTest(); };
  }, []); // eslint-disable-line

  function stopTest() {
    cancelAnimationFrame(rafRef.current);
    if (micTimerRef.current) { clearTimeout(micTimerRef.current); micTimerRef.current = null; }
    const ctx = micCtxRef.current; micCtxRef.current = null; if (ctx) void ctx.close().catch(() => {});
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setTesting(false); setLevel(0);
  }
  async function testMic() {
    if (testing) { stopTest(); return; }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: s.micDeviceId ? { deviceId: { exact: s.micDeviceId }, ...MIC_PROCESSING } : { ...MIC_PROCESSING } });
      } catch (e: any) {
        if (s.micDeviceId && (e?.name === "OverconstrainedError" || e?.name === "NotFoundError")) stream = await navigator.mediaDevices.getUserMedia({ audio: { ...MIC_PROCESSING } });
        else throw e;
      }
      streamRef.current = stream; setTesting(true);
      const ctx = new AudioContext(); micCtxRef.current = ctx;
      if (s.speakerDeviceId && "setSinkId" in ctx) { try { await (ctx as any).setSinkId(s.speakerDeviceId); } catch {} }
      await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain(); gain.gain.value = (s.inputVolume ?? 80) / 100;
      const an = ctx.createAnalyser(); an.fftSize = 256;
      src.connect(an); an.connect(gain); gain.connect(ctx.destination);
      const buf = new Uint8Array(an.frequencyBinCount);
      const loop = () => { an.getByteFrequencyData(buf); const avg = buf.reduce((a, b) => a + b, 0) / buf.length; setLevel(Math.min(100, avg * 1.6)); rafRef.current = requestAnimationFrame(loop); };
      loop();
      micTimerRef.current = setTimeout(stopTest, 30000);
    } catch { /* permission denied shown by browser */ setTesting(false); }
  }
  function stopOutputTest() {
    if (outTimerRef.current) { clearTimeout(outTimerRef.current); outTimerRef.current = null; }
    const ctx = outCtxRef.current; outCtxRef.current = null; setOutputTesting(false);
    if (ctx) void ctx.close().catch(() => {});
  }
  async function testOutput() {
    if (outputTesting) { stopOutputTest(); return; }
    try {
      const ctx = new AudioContext(); outCtxRef.current = ctx;
      if (s.speakerDeviceId && "setSinkId" in ctx) { try { await (ctx as any).setSinkId(s.speakerDeviceId); } catch {} }
      await ctx.resume();
      const master = ctx.createGain();
      master.gain.value = Math.max(0.05, (s.outputVolume ?? 80) / 100) * 0.5;
      master.connect(ctx.destination);
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25];
      const t0 = ctx.currentTime + 0.05;
      notes.forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
        const g = ctx.createGain(); const start = t0 + i * 0.28;
        g.gain.setValueAtTime(0, start);
        g.gain.linearRampToValueAtTime(1, start + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
        o.connect(g); g.connect(master); o.start(start); o.stop(start + 0.28);
      });
      setOutputTesting(true);
      outTimerRef.current = setTimeout(stopOutputTest, notes.length * 280 + 400);
    } catch { stopOutputTest(); }
  }
  function patch(p: Partial<Settings>) { const n = { ...s, ...p }; setS(n); onSave(n); setSaved(true); setTimeout(() => setSaved(false), 1200); }

  async function genReferral() {
    setRefBusy(true); setRefErr(""); setRefCopied(false);
    try {
      const r = await api.createReferral();
      setRefLink(`${window.location.origin}/?ref=${r.token}`);
    } catch (e: any) { setRefErr(e.message ?? "Could not generate a referral link"); }
    finally { setRefBusy(false); }
  }
  async function copyRefLink() {
    try { await navigator.clipboard.writeText(refLink); setRefCopied(true); } catch { setRefCopied(false); }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <div className="modal-head"><h2>Settings {saved && <span style={{ fontSize: 14, color: "var(--accent)" }}>· saved</span>}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">✕</button></div>
        <div className="settings-tabs" style={{ marginTop: 12 }}>
          {(["audio", "appearance", "notifications", "account", "profile"] as const).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          {me?.role === "creator" && <button className={tab === "permissions" ? "active" : ""} onClick={() => { setTab("permissions"); api.adminUsers().then((r:any)=>setAdminUsers(r.users||[])).catch(()=>{}); }}>Permissions</button>}
        </div>
        <div className="modal-body">
          {tab === "audio" && (
            <>
              <div className="setting-row"><div className="smeta"><div className="slabel">Microphone</div><div className="sdesc">Used for voice chat</div></div>
                <select className="device-select" value={s.micDeviceId ?? ""} onChange={(e) => patch({ micDeviceId: e.target.value || undefined })} aria-label="Microphone">
                  <option value="">System default</option>
                  {inputs.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
                </select></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Test microphone</div><div className="sdesc">{testing ? "You should hear yourself — wear headphones to avoid feedback" : "Hear your own voice played back through your output device"}</div></div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}><div className="mic-meter"><i style={{ width: `${level}%` }} /></div>
                  <button className="mini-btn" onClick={() => void testMic()}>{testing ? "Stop" : "Test"}</button></div></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Output device</div>
                <div className="sdesc">{outputTesting ? "Playing a short test melody on the selected device…" : canOutput ? "Speakers / headphones for voice & music" : "This browser can't select output devices — your system default is used."}</div></div>
                <div style={{ display: "flex", gap: 8, flex: 1, minWidth: 0, maxWidth: 340 }}><select className="device-select" disabled={!canOutput} value={s.speakerDeviceId ?? ""} onChange={(e) => patch({ speakerDeviceId: e.target.value || undefined })}
                  aria-label="Output device">
                  <option value="">System default</option>{outputs.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Output ${i + 1}`}</option>)}</select>
                  <button className="mini-btn" onClick={() => void testOutput()}>{outputTesting ? "Stop" : "Test"}</button></div></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Input volume</div><div className="sdesc">Applied to your microphone</div></div>
                <input type="range" min={0} max={100} value={s.inputVolume ?? 80} onChange={(e) => patch({ inputVolume: +e.target.value })} aria-label="Input volume" /></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Output volume</div><div className="sdesc">Voice & music playback</div></div>
                <input type="range" min={0} max={100} value={s.outputVolume ?? 80} onChange={(e) => patch({ outputVolume: +e.target.value })} aria-label="Output volume" /></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Start muted</div><div className="sdesc">Join voice with the microphone off</div></div>
                <Toggle on={!!s.micMutedByDefault} onClick={() => patch({ micMutedByDefault: !s.micMutedByDefault })} label="Start muted" /></div>
            </>
          )}
          {tab === "appearance" && (
            <>
              <div className="setting-row"><div className="smeta"><div className="slabel">Compact messages</div><div className="sdesc">Denser chat rows</div></div>
                <Toggle on={!!s.compact} onClick={() => patch({ compact: !s.compact })} label="Compact mode" /></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Reduce motion</div><div className="sdesc">Calmer animations (also follows your OS setting)</div></div>
                <Toggle on={!!s.reduceMotion} onClick={() => patch({ reduceMotion: !s.reduceMotion })} label="Reduce motion" /></div>
            </>
          )}
          {tab === "notifications" && (
            <>
              <div className="setting-row"><div className="smeta"><div className="slabel">Sound notifications</div><div className="sdesc">Soft blip on new messages</div></div>
                <Toggle on={s.soundNotifications !== false} onClick={() => patch({ soundNotifications: s.soundNotifications === false })} label="Sound notifications" /></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Desktop notifications</div><div className="sdesc">Browser notifications when the tab is hidden</div></div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Toggle on={!!s.desktopNotifications} onClick={async () => { if (!s.desktopNotifications && "Notification" in window) { await Notification.requestPermission().catch(() => {}); if (!s.desktopNotificationMode) patch({ desktopNotificationMode: "mentions" }); } patch({ desktopNotifications: !s.desktopNotifications }); }} label="Desktop notifications" />
                    {s.desktopNotifications && (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--muted)" }}>
                        <span style={{ fontWeight: 600, color: "var(--text)", marginRight: 6 }}>Notify for</span>
                        <label style={{ display: "flex", alignItems: "center", gap: 5, margin: 0, cursor: "pointer", whiteSpace: "nowrap" }}>
                          <input type="radio" name="desktopMode" checked={s.desktopNotificationMode === "mentions"} onChange={() => patch({ desktopNotificationMode: "mentions" })} style={{ margin: 0 }} />
                          <span>Mentions</span>
                        </label>
                        <label style={{ display: "flex", alignItems: "center", gap: 5, margin: 0, cursor: "pointer", whiteSpace: "nowrap" }}>
                          <input type="radio" name="desktopMode" checked={s.desktopNotificationMode === "all"} onChange={() => patch({ desktopNotificationMode: "all" })} style={{ margin: 0 }} />
                          <span>All messages</span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Message notifications</div><div className="sdesc">In-app popups for joins, voice and music</div></div>
                <Toggle on={s.messageNotifications !== false} onClick={() => patch({ messageNotifications: s.messageNotifications === false })} label="Message notifications" /></div>
            </>
          )}
          {tab === "account" && (
            <>
              <div className="setting-row"><div className="smeta"><div className="slabel">Username</div><div className="sdesc">{me.username} · role: {me.role}</div></div></div>
              <div className="setting-row"><div className="smeta"><div className="slabel">Password</div><div className="sdesc">Change via a member with admin access — self-service reset isn't offered for this private club.</div></div></div>
              {me?.role === "creator" && (
                <>
                  <div className="setting-row"><div className="smeta"><div className="slabel">Referral</div><div className="sdesc">Anyone with this permanent link can sign up without the club passcode — just a username and password. The link never expires and can be used unlimited times.</div></div>
                        <button className="mini-btn primary" disabled={refBusy} onClick={() => void genReferral()}>{refBusy ? "Generating…" : "Generate referral link"}</button></div>
                  {refLink && (
                    <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 2 }}>
                      <input readOnly value={refLink} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text)", padding: "8px 10px", fontSize: 13 }} aria-label="Referral link" />
                      <button className="mini-btn" onClick={() => void copyRefLink()}>{refCopied ? "Copied ✓" : "Copy"}</button>
                    </div>
                  )}
                  {refErr && <div className="field-error">{refErr}</div>}
                </>
              )}
              <div style={{ marginTop: 16 }}><button className="mini-btn danger" onClick={onLogout}>Log out</button></div>
            </>
          )}
          {tab === "profile" && profile && (
            <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
              <Avatar username={profile.user.username} avatarUrl={displayAvatar} size={64} rank={profile.user.class} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 20.5, fontWeight: 700 }}>{profile.user.username}</div>
                <div style={{ color: "var(--muted)", fontSize: 14.5, marginTop: 2 }}>{profile.currentClass} · Level {profile.user.level} · {profile.user.exp} EXP</div>
                <div className="expbar" style={{ marginTop: 8 }}><i style={{ width: `${Math.round((profile.user.levelProgress ?? 0) * 100)}%` }} /></div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginTop: 14, fontSize: 14.5 }}>
                  <div><div style={{ color: "var(--muted)" }}>Messages</div><b>{profile.stats.messages}</b></div>
                  <div><div style={{ color: "var(--muted)" }}>Voice time</div><b>{profile.stats.voiceMinutes} min</b></div>
                  <div><div style={{ color: "var(--muted)" }}>Joined</div><b>{profile.user.joinedAt ? new Date(profile.user.joinedAt).toLocaleDateString() : "—"}</b></div>
                </div>
                <div style={{ marginTop: 18, borderTop: "1px solid #20262f", paddingTop: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 15.5 }}>Profile picture</div>
                  <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 2 }}>PNG, JPEG, GIF, WebP, HEIC or AVIF up to 25 MB. It&apos;s cropped to a square automatically.</div>
                  <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
                    <button className="mini-btn primary" disabled={avatarBusy} onClick={() => avatarInputRef.current?.click()}>{avatarBusy ? "Working…" : displayAvatar ? "Change picture" : "Upload picture"}</button>
                    {displayAvatar && <button className="mini-btn danger" disabled={avatarBusy} onClick={() => void removeAvatar()}>Remove</button>}
                    <input ref={avatarInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,image/avif" hidden
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) void onAvatarFile(f); e.target.value = ""; }} />
                  </div>
                  {avatarErr && <div className="field-error">{avatarErr}</div>}
                </div>
              </div>
            </div>
          )}
          {tab === "permissions" && me?.role === "creator" && (
            <div style={{ maxHeight: "40vh", overflow: "auto" }}>
              <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
                Assign roles. Hunters get Class B (750 EXP), Mercenaries get Class S (3000 EXP).
              </div>
              {adminUsers.length === 0 ? (
                <div style={{ color: "var(--muted)", textAlign: "center", padding: 20 }}>Loading users…</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {adminUsers.map((u: any) => (
                    <div key={u.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 8 }}>
                      <Avatar username={u.username} avatarUrl={u.avatarUrl ?? null} size={32} rank={u.class} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 15 }}>{u.username}</div>
                        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Lv {u.level} · {u.exp} EXP · joined {u.joined_at ? new Date(u.joined_at).toLocaleDateString() : "—"}</div>
                      </div>
                      <select
                        className="device-select"
                        style={{ width: 160 }}
                        value={u.role}
                        onChange={(e) => {
                          const newRole = e.target.value;
                          if (newRole !== u.role) {
                            setRoleChange({ userId: u.id, username: u.username, currentRole: u.role, newRole });
                          }
                        }}
                      >
                        <option value="member">Member</option>
                        <option value="hunter">Hunter (Class B)</option>
                        <option value="mercenary">Mercenary (Class S)</option>
                        <option value="moderator">Moderator</option>
                        <option value="admin">Admin</option>
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {roleChange && (
            <div className="overlay" onClick={() => setRoleChange(null)} style={{ zIndex: 90 }}>
              <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
                <div className="modal-head"><h3>Confirm role change</h3></div>
                <div className="modal-body">
                  <p style={{ margin: "0 0 12px" }}>Change <b>{roleChange.username}</b> from <b>{roleChange.currentRole}</b> to <b>{roleChange.newRole}</b>?</p>
                  {roleChange.newRole === "hunter" && <p style={{ color: "var(--accent)", margin: "0 0 12px" }}>⚡ Will grant Class B access (750 EXP minimum)</p>}
                  {roleChange.newRole === "mercenary" && <p style={{ color: "var(--warn)", margin: "0 0 12px" }}>⚡ Will grant Class S access (3000 EXP minimum)</p>}
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <button className="mini-btn" onClick={() => setRoleChange(null)}>Cancel</button>
                    <button className="mini-btn primary" onClick={async () => {
                      try {
                        await api.setRole(roleChange.userId, roleChange.newRole);
                        // Refresh user list
                        const r = await api.adminUsers();
                        setAdminUsers(r.users || []);
                      } catch {}
                      setRoleChange(null);
                    }}>Confirm</button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
