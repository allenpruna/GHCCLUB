import { useState } from "react";
import { type Channel } from "../lib/api";
import Avatar from "./Avatar";
import GlitchLogo from "./GlitchLogo";

interface Props {
  me: any; channels: Channel[]; channelUsers: Record<string, { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]>;
  onEnter: (c: Channel) => void; onLocked: (c: Channel) => void;
  onProfile: () => void; onSettings: () => void; onLogout: () => void;
}

export function AvatarStack({ users, max = 5 }: { users: { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]; max?: number }) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  if (!users.length) return <span className="csub">No one here right now</span>;
  return (
    <span className="avatar-stack" title={users.map((u) => u.username).join(", ")} aria-label={`${users.length} inside: ${users.map((u) => u.username).join(", ")}`}>
      {shown.map((u) => (
        <Avatar key={u.userId} username={u.username} avatarUrl={u.avatarUrl} size={24} className="avatar-mini" mic={!!u.inVoice} micMuted={!!u.muted} />
      ))}
      {extra > 0 && <span className="avatar avatar-mini avatar-more">+{extra}</span>}
    </span>
  );
}

export default function HomePage({ me, channels, channelUsers, onEnter, onLocked, onProfile, onSettings, onLogout }: Props) {
  const [selectedLocked, setSelectedLocked] = useState<Channel | null>(null);
  const sorted = [...channels].sort((a, b) => a.required_exp - b.required_exp);
  const currentClass = [...sorted].reverse().find((c) => c.unlocked);
  const nextClass = sorted.find((c) => !c.unlocked);
  const levelPct = Math.round(((me as any).levelProgress ?? 0) * 100);

  return (
    <div className="home-shell">
      <header className="home-top">
        <div className="brand" style={{ border: 0, padding: 0 }}><GlitchLogo /><p>IK EBUKURO · EST. TONIGHT</p></div>
        <span style={{ flex: 1 }} />
        <button className="profile-chip" onClick={onProfile} aria-label="View profile">
          <Avatar username={me.username} avatarUrl={me.avatarUrl} size={30} />
          <span style={{ textAlign: "left" }}><span style={{ display: "block", fontWeight: 700, fontSize: 13 }}>{me.username}</span>
            <span style={{ display: "block", fontSize: 10.5, color: "var(--muted)" }}>Lv {me.level} · {me.exp} EXP</span></span>
        </button>
        <button className="icon-btn" onClick={onSettings} aria-label="Settings" title="Settings">⚙</button>
        <button className="icon-btn" onClick={onLogout} aria-label="Log out" title="Log out">⏻</button>
      </header>

      <div className="home-scroll">
        <section className="home-hero">
          <h2>Welcome back, {me.username}.</h2>
          <p>Choose a classroom to step into. You start in Class D — higher classes unlock as you earn EXP, and once unlocked they're yours for good.</p>
          <div className="home-stats">
            <div className="stat-box"><span className="stat-label">Current class</span><b>{currentClass?.display_name ?? "—"}</b></div>
            <div className="stat-box"><span className="stat-label">Level</span><b>{me.level}</b>
              <span className="expbar" style={{ marginTop: 6 }}><i style={{ width: `${levelPct}%` }} /></span></div>
            <div className="stat-box"><span className="stat-label">Experience</span><b>{me.exp} EXP</b>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>{nextClass ? `${nextClass.required_exp - me.exp} to ${nextClass.display_name}` : "All classes unlocked"}</span></div>
          </div>
        </section>

        {selectedLocked && (
          <div className="locked-banner" role="status">
            <span style={{ fontSize: 20 }}>🔒</span>
            <div style={{ flex: 1 }}>
              <b>{selectedLocked.display_name} needs {selectedLocked.required_exp.toLocaleString()} EXP.</b>{" "}
              <span style={{ color: "var(--muted)" }}>You have {me.exp.toLocaleString()} EXP — {(selectedLocked.required_exp - me.exp).toLocaleString()} to go. Chat (+2), share images/files (+5), and spend time in voice to earn more.</span>
            </div>
            <button className="mini-btn" onClick={() => setSelectedLocked(null)}>Dismiss</button>
          </div>
        )}

        <section className="channel-grid" aria-label="All classes">
          {sorted.map((c) => {
            const inside = channelUsers[c.id] ?? [];
            const locked = !c.unlocked;
            const letter = c.display_name.replace("Class ", "");
            return (
              <button key={c.id} className={`channel-card${locked ? " locked" : ""}`}
                onClick={() => locked ? setSelectedLocked(c) : onEnter(c)}
                aria-label={locked ? `${c.display_name}, locked, needs ${c.required_exp} EXP` : `Enter ${c.display_name}`}>
                <span className="card-watermark" aria-hidden>{letter}</span>
                <span className="card-top">
                  <span className="card-name">{c.display_name}</span>
                  {locked ? <span className="lock-badge big">🔒 {c.required_exp.toLocaleString()} EXP</span> : <span className="open-badge">● OPEN</span>}
                </span>
                <span className="card-desc">{c.description}</span>
                <span className="card-people">
                  <AvatarStack users={inside} />
                  <span className="card-count">{inside.length} inside</span>
                </span>
                {locked && <span className="expbar"><i style={{ width: `${Math.min(100, Math.round((me.exp / Math.max(1, c.required_exp)) * 100))}%` }} /></span>}
                <span className="card-cta">{locked ? `Locked — ${Math.max(0, c.required_exp - me.exp).toLocaleString()} EXP to go` : "Enter classroom →"}</span>
              </button>
            );
          })}
        </section>
        <p className="home-foot">Earn EXP by chatting, sharing, and hanging out in voice. New classes appear here as you climb.</p>
      </div>
    </div>
  );
}
