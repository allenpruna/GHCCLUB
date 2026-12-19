import { useCallback, useEffect, useState } from "react";
import { api, type User } from "../lib/api";
import Avatar from "./Avatar";

export default function ProfilePopup({ open, user, me, onClose, onProfileChange }: {
  open: boolean; user: User; me: any; onClose: () => void; onProfileChange?: () => void;
}) {
  const isOwner = me?.id === user.id;
  const [profile, setProfile] = useState<User>(user);
  const [bio, setBio] = useState(user.bio ?? "");
  const [socialLinks, setSocialLinks] = useState(user.socialLinks ?? {});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [coverBusy, setCoverBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) {
      setProfile(user);
      setBio(user.bio ?? "");
      setSocialLinks(user.socialLinks ?? {});
      setDirty(false);
    }
  }, [open, user]);

  const coverUrl = profile.coverImage;
  const avatarUrl = profile.avatarUrl;

  const hasUnsaved = dirty;

  async function refreshProfile() {
    try {
      const d = await api.profile();
      setProfile(d.user);
      setBio(d.user.bio ?? "");
      setSocialLinks(d.user.socialLinks ?? {});
      setDirty(false);
    } catch {}
  }

  async function saveProfile() {
    setErr(""); setSaving(true);
    try {
      await api.updateProfile({ bio: bio || null, socialLinks: Object.keys(socialLinks).length ? socialLinks : null });
      await refreshProfile();
      onProfileChange?.();
    } catch (e: any) { setErr(e?.message ?? "Could not save profile"); }
    finally { setSaving(false); }
  }

  async function uploadCover() {
    const input = document.getElementById("profile-cover-input") as HTMLInputElement | null;
    const f = input?.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { setErr("Please choose an image file."); return; }
    setCoverBusy(true); setErr("");
    try {
      const r = await api.uploadCover(f);
      setProfile(prev => ({ ...prev, coverImage: r.coverUrl }));
    } catch (e: any) { setErr(e?.message ?? "Cover upload failed"); }
    finally { setCoverBusy(false); input.value = ""; }
  }

  async function removeCover() {
    setCoverBusy(true); setErr("");
    try {
      await api.deleteCover();
      setProfile(prev => ({ ...prev, coverImage: null }));
    } catch (e: any) { setErr(e?.message ?? "Could not remove cover"); }
    finally { setCoverBusy(false); }
  }

  async function uploadAvatar() {
    const input = document.getElementById("profile-avatar-input") as HTMLInputElement | null;
    const f = input?.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { setErr("Please choose an image file."); return; }
    setAvatarBusy(true); setErr("");
    try {
      const r = await api.uploadAvatar(f);
      setProfile(prev => ({ ...prev, avatarUrl: r.avatarUrl }));
    } catch (e: any) { setErr(e?.message ?? "Avatar upload failed"); }
    finally { setAvatarBusy(false); input.value = ""; }
  }

  async function removeAvatar() {
    setAvatarBusy(true); setErr("");
    try {
      await api.deleteAvatar();
      setProfile(prev => ({ ...prev, avatarUrl: null }));
    } catch (e: any) { setErr(e?.message ?? "Could not remove avatar"); }
    finally { setAvatarBusy(false); }
  }

  function handleClose() {
    if (!isOwner || !hasUnsaved) { onClose(); return; }
    setConfirmClose(true);
  }

  function proceedClose() { setConfirmClose(false); onClose(); }

  const classColors: Record<string, string> = { class_d: "#9ca3af", class_c: "#3b82f6", class_b: "#8b5cf6", class_a: "#ef4444", class_s: "#f59e0b" };
  const nameColor = classColors[profile.class ?? "class_d"] ?? "var(--text)";
  const roleColors: Record<string, string> = { creator: "#f59e0b", admin: "#ef4444", moderator: "#3b82f6" };
  const roleColor = roleColors[profile.role] ?? "var(--muted)";

  const socialFields = [
    { key: "facebook", label: "Facebook", placeholder: "https://facebook.com/yourname" },
    { key: "twitter", label: "Twitter/X", placeholder: "https://twitter.com/yourname" },
    { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@yourname" },
  ];

  if (!open) return null;

  return (
    <div className="overlay" onClick={handleClose}>
      <div className="modal" style={{ maxWidth: 560, width: "92vw" }} onClick={(e) => e.stopPropagation()}>

        {/* Cover image */}
        <div style={{ position: "relative", width: "100%", aspectRatio: "16/9", minHeight: 200, background: "#11181f", overflow: "hidden" }}>
          {coverUrl && (
            <img src={coverUrl} alt="Cover" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          )}
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to bottom, transparent, rgba(0,0,0,.35))" }} />
          {!coverUrl && (
            <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "var(--muted)" }}>
              <span style={{ fontSize: 32, marginBottom: 4 }}>🖼</span>
              <div style={{ fontSize: 12 }}>No cover image</div>
            </div>
          )}
          {isOwner && !coverBusy && (
            <button style={{ position: "absolute", right: 12, bottom: 12, background: "rgba(0,0,0,.6)", color: "#fff", border: "none", borderRadius: 20, padding: "6px 12px", fontSize: 12, cursor: "pointer" }} onClick={coverUrl ? removeCover : () => document.getElementById("profile-cover-input")?.click()}>🖼 Cover</button>
          )}
          {isOwner && coverBusy && (
            <div style={{ position: "absolute", right: 12, bottom: 12, background: "rgba(0,0,0,.6)", color: "#fff", borderRadius: 20, padding: "6px 12px", fontSize: 12 }}>Uploading…</div>
          )}
          <input id="profile-cover-input" type="file" accept="image/*" hidden onChange={uploadCover} />
        </div>

        {/* Avatar + info */}
        <div style={{ padding: "0 20px 20px", marginTop: -44 }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 8 }}>
            <div style={{ position: "relative", flexShrink: 0 }}>
              <Avatar username={profile.username} avatarUrl={avatarUrl} presence="online" rank={profile.class} size={96} />
              {isOwner && !avatarBusy && (
                <button style={{ position: "absolute", top: -6, right: -6, background: "#fff", border: "none", borderRadius: 20, padding: 4, fontSize: 14, cursor: "pointer", lineHeight: 1 }} onClick={() => document.getElementById("profile-avatar-input")?.click()}>📷</button>
              )}
              {isOwner && avatarBusy && (
                <div style={{ position: "absolute", top: -6, right: -6, background: "rgba(0,0,0,.6)", color: "#fff", borderRadius: 12, padding: 4, fontSize: 10, lineHeight: 1 }}>Uploading…</div>
              )}
              <input id="profile-avatar-input" type="file" accept="image/*" hidden onChange={uploadAvatar} />
            </div>
          </div>

          <div style={{ marginTop: 12, textAlign: "center" }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: nameColor, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "block" }}>{profile.username}</span>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 4, color: "var(--muted)", fontSize: 12 }}>
              <span>Lv {profile.level}</span>
              <span>·</span>
              <span>{(profile.exp ?? 0).toLocaleString()} EXP</span>
              {profile.class && <span>· {profile.class.replace("class_", "").toUpperCase()}</span>}
            </div>
            {profile.joinedAt && (
              <div style={{ color: "var(--muted)", fontSize: 11, marginTop: 2 }}>Joined {new Date(profile.joinedAt).toLocaleDateString()}</div>
            )}
            {/* Role badge centered under avatar */}
            <div style={{ marginTop: 10, width: "100%", display: "flex", justifyContent: "center" }}>
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: roleColor, padding: "2px 8px", borderRadius: 10, border: `1px solid ${roleColor}` }}>
                {profile.role.charAt(0).toUpperCase() + profile.role.slice(1)}
              </span>
            </div>
          </div>

          {/* Bio */}
          <div style={{ marginTop: 16, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <textarea value={bio} onChange={(e) => { setBio(e.target.value); setDirty(true); }} placeholder="Bio" style={{ width: "100%", padding: 10, border: "1px solid var(--border)", borderRadius: 8, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13, resize: "vertical", fontFamily: "inherit" }} maxLength={500} disabled={!isOwner} />
            {bio || !isOwner ? null : <div style={{ color: "var(--muted)", fontSize: 11, marginTop: 6 }}>No bio yet.</div>}
            {err && <div style={{ color: "#ff8a8a", fontSize: 11, marginTop: 6 }}>{err}</div>}
          </div>

          {/* Social links */}
          {isOwner && (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--muted)" }}>Social links</span>
              </div>
              {socialFields.map((f) => {
                const val = socialLinks[f.key] ?? "";
                return (
                  <div key={f.key} style={{ marginBottom: 8 }}>
                    <label style={{ display: "block", fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{f.label}</label>
                    <input value={val} onChange={(e) => { setSocialLinks({ ...socialLinks, [f.key]: e.target.value }); setDirty(true); }} placeholder={f.placeholder} disabled={!isOwner} style={{ width: "100%", padding: 8, border: "1px solid var(--border)", borderRadius: 6, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13 }} />
                  </div>
                );
              })}
            </div>
          )}

          {/* Bottom buttons: Save + Close */}
          <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end", gap: 8, paddingBottom: 12 }}>
            <button className="mini-btn" onClick={handleClose}>Close</button>
            <button className="mini-btn primary" disabled={!hasUnsaved || saving} onClick={saveProfile}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </div>

      </div>

      {confirmClose && (
        <div className="overlay" onClick={(e) => { e.stopPropagation(); setConfirmClose(false); }} style={{ zIndex: 90 }}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head" style={{ padding: "16px 20px 0" }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>{hasUnsaved ? "Unsaved changes" : "Confirm"}</h2>
            </div>
            <div className="modal-body" style={{ padding: 20, textAlign: "center" }}>
              <p style={{ marginBottom: 16, color: "var(--text)" }}>You have unsaved changes. If you close now, all changes will be lost.</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <button className="mini-btn" onClick={() => setConfirmClose(false)}>Cancel</button>
                <button className="mini-btn primary" onClick={proceedClose}>Proceed</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
