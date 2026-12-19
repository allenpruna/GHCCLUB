import { createContext, useContext, useEffect, useState } from "react";
import { initials, avatarColor } from "../lib/api";

/** Lowercase username of the current #1 player by EXP (creator excluded), or null.
 *  Provided by App; Avatar crowns/gilds that user's avatar everywhere it appears. */
export const TopPlayerContext = createContext<string | null>(null);

/** Lowercase username of the current #1 gambler by net game EXP, or null.
 *  Same treatment as TopPlayerContext, but with a money bag instead of a crown. */
export const TopGamblerContext = createContext<string | null>(null);

/** Class rank letter color (mirrors server CLASS_COLORS). */
const RANK_COLOR: Record<string, string> = {
  D: "#9ca3af", C: "#3b82f6", B: "#8b5cf6", A: "#ef4444", S: "#f59e0b",
};

/** Server returns class as class_d/class_c/etc.; normalize to a letter badge. */
const CLASS_LABEL: Record<string, string> = {
  class_d: "D", class_c: "C", class_b: "B", class_a: "A", class_s: "S",
};

/** Profile picture if the user uploaded one, otherwise generated initials.
 *  `mic` overlays a small microphone badge (muted variant when micMuted).
 *  `rank` shows the user's class letter (D/C/B/A/S) as a badge under the avatar. */
export default function Avatar({ username, avatarUrl, size = 34, className = "", style, presence, mic = false, micMuted = false, rank }: {
  username: string; avatarUrl?: string | null; size?: number; className?: string;
  style?: React.CSSProperties; presence?: "active" | "online" | "offline"; mic?: boolean; micMuted?: boolean; rank?: string;
}) {
  const topName = useContext(TopPlayerContext);
  const gamblerName = useContext(TopGamblerContext);
  const isTop = topName !== null && username.toLowerCase() === topName;
  const isTopGambler = gamblerName !== null && username.toLowerCase() === gamblerName;
  const gilded = isTop || isTopGambler;
  const ring = presence ? `ring-${gilded && (presence === "online" || presence === "active") ? "gold" : presence}` : "";
  const rankLetter = CLASS_LABEL[rank ?? "class_d"] ?? rank ?? "D";
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => { setImgErr(false); }, [avatarUrl]);
  const rankBadge = (
    <span className="avatar-rank" style={{ background: RANK_COLOR[rankLetter] || RANK_COLOR.D, color: "#fff" }} aria-hidden>{rankLetter}</span>
  );
  const micBadge = mic ? (
    <span className={`avatar-mic${micMuted ? " muted" : ""}`} title={micMuted ? "In voice, muted" : "In voice"} aria-hidden>{micMuted ? "🔇" : "🎙"}</span>
  ) : null;
  const crownBadge = isTop ? (
    <span className="avatar-top-badge" style={{ left: "6%", top: "-0.55em", fontSize: Math.max(10, Math.round(size * 0.5)) }} aria-hidden>👑</span>
  ) : null;
  const gamblerBadge = isTopGambler ? (
    <span className="avatar-top-badge" style={{ right: "6%", top: "-0.55em", fontSize: Math.max(10, Math.round(size * 0.5)) }} aria-hidden>💰</span>
  ) : null;
  return (
    <span className={`avatar ${ring} ${className}`.trim()} style={{ background: avatarColor(username), width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.34)), ...style }} aria-hidden>
      {avatarUrl && !imgErr ? <img className="avatar-img" src={avatarUrl} alt="" loading="lazy" onError={() => setImgErr(true)} /> : initials(username)}
      {micBadge}
      {crownBadge}
      {gamblerBadge}
      {rankBadge}
    </span>
  );
}
