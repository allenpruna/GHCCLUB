import { useEffect, useState } from "react";
import { initials, avatarColor } from "../lib/api";

/** Profile picture if the user uploaded one, otherwise generated initials.
 *  `mic` overlays a small microphone badge (muted variant when micMuted). */
export default function Avatar({ username, avatarUrl, size = 34, className = "", style, presence, mic = false, micMuted = false }: {
  username: string; avatarUrl?: string | null; size?: number; className?: string;
  style?: React.CSSProperties; presence?: "active" | "online" | "offline"; mic?: boolean; micMuted?: boolean;
}) {
  const ring = presence ? ` ring-${presence}` : "";
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => { setImgErr(false); }, [avatarUrl]);
  return (
    <span className={`avatar${ring} ${className}`} style={{ background: avatarColor(username), width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)), ...style }} aria-hidden>
      {avatarUrl && !imgErr ? <img className="avatar-img" src={avatarUrl} alt="" loading="lazy" onError={() => setImgErr(true)} /> : initials(username)}
      {mic && <span className={`avatar-mic${micMuted ? " muted" : ""}`} title={micMuted ? "In voice, muted" : "In voice"}>{micMuted ? "🔇" : "🎙"}</span>}
    </span>
  );
}
