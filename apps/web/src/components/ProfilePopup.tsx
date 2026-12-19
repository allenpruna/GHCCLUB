import { useCallback, useState } from "react";
import { api, type User } from "../lib/api";
import Avatar from "./Avatar";

export default function ProfilePopup({ open, user, me, onClose }: {
  open: boolean; user: User; me: any; onClose: () => void;
}) {
  const isOwner = me?.id === user.id;
  const [editing, setEditing] = useState(false);
  const [bio, setBio] = useState(user.bio ?? "");
  const [socialLinks, setSocialLinks] = useState(user.socialLinks ?? {});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [coverBusy, setCoverBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const coverUrl = user.coverImage;
  const avatarUrl = user.avatarUrl;

  async function saveProfile() {
    setErr(""); setSaving(true);
    try {
      await api.updateProfile({ bio: bio || null, socialLinks: Object.keys(socialLinks).length ? socialLinks : null });
      setEditing(false);
    } catch (e: any) { setErr(e?.message ?? "Could not save profile"); }
    finally { setSaving(false); }
  }

  async function uploadCover() {
    const input = document.getElementById("profile-cover-input") as HTMLInputElement | null;
    const f = input?.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { setErr("Please choose an image file."); return; }
    setCoverBusy(true); setErr("");
    try { await api.uploadCover(f); } catch (e: any) { setErr(e?.message ?? "Cover upload failed"); }
    finally { setCoverBusy(false); input.value = ""; }
  }

  async function removeCover() {
    setCoverBusy(true); setErr("");
    try { await api.deleteCover(); } catch (e: any) { setErr(e?.message ?? "Could not remove cover"); }
    finally { setCoverBusy(false); }
  }

  async function uploadAvatar() {
    const input = document.getElementById("profile-avatar-input") as HTMLInputElement | null;
    const f = input?.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { setErr("Please choose an image file."); return; }
    setAvatarBusy(true); setErr("");
    try { await api.uploadAvatar(f); } catch (e: any) { setErr(e?.message ?? "Avatar upload failed"); }
    finally { setAvatarBusy(false); input.value = ""; }
  }

  async function removeAvatar() {
    setAvatarBusy(true); setErr("");
    try { await api.deleteAvatar(); } catch (e: any) { setErr(e?.message ?? "Could not remove avatar"); }
    finally { setAvatarBusy(false); }
  }

  const socialFields = [
    { key: "facebook", label: "Facebook", placeholder: "https://facebook.com/yourname" },
    { key: "twitter", label: "Twitter/X", placeholder: "https://twitter.com/yourname" },
    { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@yourname" },
  ];

  const classColors: Record<string, string> = { class_d: "#9ca3af", class_c: "#3b82f6", class_b: "#8b5cf6", class_a: "#ef4444", class_s: "#f59e0b" };
  const nameColor = classColors[user.class ?? "class_d"] ?? "var(--text)";
  const roleColors: Record<string, string> = { creator: "#f59e0b", admin: "#ef4444", moderator: "#3b82f6" };
  const roleColor = roleColors[user.role] ?? "var(--muted)";

  if (!open) return null;

  return (
    <div className="overlay" onClick={onClose}>
        <div className="modal" style={{ maxWidth: 560, width: "92vw" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ padding: "16px 20px 0", display: "flex", justifyContent: "flex-end" }}>
          <button className="mini-btn" onClick={onClose}>Close</button>
        </div>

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
        <div style={{ padding: 0, marginTop: -44 }}>
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <div style={{ position: "relative", flexShrink: 0 }}>
              <Avatar username={user.username} avatarUrl={avatarUrl} presence="online" rank={user.class} size={96} />
              {isOwner && !avatarBusy && (
                <button style={{ position: "absolute", top: -6, right: -6, background: "#fff", border: "none", borderRadius: 20, padding: 4, fontSize: 14, cursor: "pointer", lineHeight: 1 }} onClick={() => document.getElementById("profile-avatar-input")?.click()}>📷</button>
              )}
              {isOwner && avatarBusy && (
                <div style={{ position: "absolute", top: -6, right: -6, background: "rgba(0,0,0,.6)", color: "#fff", borderRadius: 12, padding: 4, fontSize: 10, lineHeight: 1 }}>Uploading…</div>
              )}
              <input id="profile-avatar-input" type="file" accept="image/*" hidden onChange={uploadAvatar} />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: nameColor, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.username}</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, color: "var(--muted)", fontSize: 12 }}>
                <span>Lv {user.level}</span>
                <span>·</span>
                <span>{(user.exp ?? 0).toLocaleString()} EXP</span>
                {user.class && <span>· {user.class.replace("class_", "").toUpperCase()}</span>}
              </div>
              {user.joinedAt && (
                <div style={{ color: "var(--muted)", fontSize: 11, marginTop: 2 }}>Joined {new Date(user.joinedAt).toLocaleDateString()}</div>
              )}
              {/* Role badge centered under avatar */}
              <div style={{ marginTop: 10, width: "100%", display: "flex", justifyContent: "center" }}>
                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: roleColor, padding: "2px 8px", borderRadius: 10, border: `1px solid ${roleColor}` }}>
                  {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                </span>
              </div>
            </div>
          </div>
          <div style={{ paddingBottom: 12 }} />

          {/* Bio */}
          <div style={{ marginTop: 16, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
              {isOwner && !editing && (
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => setEditing(true)}>Edit</button>
              )}
              {isOwner && editing && (
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => { setBio(user.bio ?? ""); setEditing(false); }}>Cancel</button>
              )}
            </div>
            {isOwner && editing ? (
              <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={4} placeholder="Bio" style={{ width: "100%", padding: 10, border: "1px solid var(--border)", borderRadius: 8, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13, resize: "vertical", fontFamily: "inherit" }} maxLength={500} />
            ) : (
              <div style={{ color: "var(--text)", lineHeight: 1.5, whiteSpace: "pre-wrap", padding: 10, border: "1px solid var(--border)", borderRadius: 8, background: "rgba(255,255,255,.04)" }}>{bio || "No bio yet."}</div>
            )}
            {err && <div style={{ color: "#ff8a8a", fontSize: 11, marginTop: 6 }}>{err}</div>}
          </div>

          {/* Social links */}
          <div style={{ marginTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".06em", color: "var(--muted)" }}>Social links</span>
              {isOwner && !editing && (
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => setEditing(true)}>Edit</button>
              )}
              {isOwner && editing && (
                <button className="mini-btn" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => { setSocialLinks(user.socialLinks ?? {}); setEditing(false); }}>Cancel</button>
              )}
            </div>
            {socialFields.map((f) => {
              const val = socialLinks[f.key] ?? "";
              return (
                <div key={f.key} style={{ marginBottom: 8 }}>
                  <label style={{ display: "block", fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{f.label}</label>
                  <input value={val} onChange={(e) => setSocialLinks({ ...socialLinks, [f.key]: e.target.value })} placeholder={f.placeholder} disabled={!isOwner || !editing} style={{ width: "100%", padding: 8, border: "1px solid var(--border)", borderRadius: 6, background: "rgba(255,255,255,.06)", color: "var(--text)", fontSize: 13 }} />
                </div>
              );
            })}
          </div>

          {/* Save button (owner editing) */}
          {isOwner && editing && (
            <div style={{ marginTop: 16, display: "flex", justifyContent: "flex-end" }}>
              <button className="mini-btn" style={{ marginRight: 8 }} onClick={() => setEditing(false)}>Cancel</button>
              <button className="mini-btn primary" disabled={saving} onClick={saveProfile}>{saving ? "Saving…" : "Save changes"}</button>
            </div>
          )}

          {/* Cover/avatar controls when not editing */}
          {isOwner && !editing && (
            <div style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="mini-btn" disabled={coverBusy} onClick={coverUrl ? removeCover : () => document.getElementById("profile-cover-input")?.click()}>{coverUrl ? "Remove cover" : "Add cover"}</button>
              <button className="mini-btn" disabled={avatarBusy} onClick={avatarUrl ? removeAvatar : () => document.getElementById("profile-avatar-input")?.click()}>{avatarUrl ? "Change avatar" : "Add avatar"}</button>
              {coverBusy && <span style={{ fontSize: 11, color: "var(--muted)" }}>Uploading cover…</span>}
              {avatarBusy && <span style={{ fontSize: 11, color: "var(--muted)" }}>Uploading avatar…</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
