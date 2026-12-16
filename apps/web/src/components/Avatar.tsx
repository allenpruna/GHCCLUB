import { createContext, useContext, useEffect, useState } from "react";
import { initials, avatarColor } from "../lib/api";

/** Lowercase username of the current #1 player by EXP (creator excluded), or null.
 *  Provided by App; Avatar crowns/gilds that user's avatar everywhere it appears. */
export const TopPlayerContext = createContext<string | null>(null);

/** Lowercase username of the current #1 gambler by net game EXP, or null.
 *  Same treatment as TopPlayerContext, but with a money bag instead of a crown. */
export const TopGamblerContext = createContext<string | null>(null);

/** Profile picture if the user uploaded one, otherwise generated initials.
 *  `mic` overlays a small microphone badge (muted variant when micMuted). */
export default function Avatar({ username, avatarUrl, size = 34, className = "", style, presence, mic = false, micMuted = false }: {
  username: string; avatarUrl?: string | null; size?: number; className?: string;
  style?: React.CSSProperties; presence?: "active" | "online" | "offline"; mic?: boolean; micMuted?: boolean;
}) {
  const topName = useContext(TopPlayerContext);
  const gamblerName = useContext(TopGamblerContext);
  const isTop = topName !== null && username.toLowerCase() === topName;
  const isTopGambler = gamblerName !== null && username.toLowerCase() === gamblerName;
  const gilded = isTop || isTopGambler;
  const ring = presence ? ` ring-${gilded && (presence === "online" || presence === "active") ? "gold" : presence}` : "";
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => { setImgErr(false); }, [avatarUrl]);
  return (
    <span className={`avatar${ring} ${className}`} style={{ background: avatarColor(username), width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)), ...style }} aria-hidden>
      {avatarUrl && !imgErr ? <img className="avatar-img" src={avatarUrl} alt="" loading="lazy" onError={() => setImgErr(true)} /> : initials(username)}
      {mic && <span className={`avatar-mic${micMuted ? " muted" : ""}`} title={micMuted ? "In voice, muted" : "In voice"}>{micMuted ? "🔇" : "🎙"}</span>}
      {(isTop || isTopGambler) && (
        <span className="avatar-crown" style={{ fontSize: Math.max(10, Math.round(size * 0.52)) }} aria-hidden>
          {isTop ? "👑" : ""}{isTopGambler ? "💰" : ""}
        </span>
      )}
    </span>
  );
}
