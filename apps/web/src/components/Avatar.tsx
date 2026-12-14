import { initials, avatarColor } from "../lib/api";

/** Profile picture if the user uploaded one, otherwise generated initials.
 *  `mic` overlays a small microphone badge (muted variant when micMuted). */
export default function Avatar({ username, avatarUrl, size = 34, className = "", style, presence = false, mic = false, micMuted = false }: {
  username: string; avatarUrl?: string | null; size?: number; className?: string;
  style?: React.CSSProperties; presence?: boolean; mic?: boolean; micMuted?: boolean;
}) {
  return (
    <span className={`avatar ${className}`} style={{ background: avatarColor(username), width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)), ...style }} aria-hidden>
      {avatarUrl ? <img className="avatar-img" src={avatarUrl} alt="" loading="lazy" /> : initials(username)}
      {presence && <span className="presence-dot" style={{ background: "var(--accent)" }} />}
      {mic && <span className={`avatar-mic${micMuted ? " muted" : ""}`} title={micMuted ? "In voice, muted" : "In voice"}>{micMuted ? "🔇" : "🎙"}</span>}
    </span>
  );
}
