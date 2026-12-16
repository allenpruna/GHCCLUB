import { useState } from "react";
import { type Channel, type Notif } from "../lib/api";
import Avatar from "./Avatar";
import GlitchLogo from "./GlitchLogo";
import NotificationsPanel from "./NotificationsPanel";

interface Props {
  me: any; channels: Channel[]; channelUsers: Record<string, { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]>;
  onEnter: (c: Channel) => void; onLocked: (c: Channel) => void;
  onProfile: () => void; onSettings: () => void; onLogout: () => void;
  notifications?: Notif[]; notifUnread?: number; onOpenNotification?: (n: Notif) => void; onMarkAllNotifications?: () => void;
  onWordsmith?: () => void;
  onColorGame?: () => void;
}

export function AvatarStack({ users, max = 5 }: { users: { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]; max?: number }) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  if (!users.length) return null;
  return (
    <span className="avatar-stack" title={users.map((u) => u.username).join(", ")} aria-label={`${users.length} inside: ${users.map((u) => u.username).join(", ")}`}>
      {shown.map((u) => (
        <Avatar key={u.userId} username={u.username} avatarUrl={u.avatarUrl} size={24} className="avatar-mini" presence="active" mic={!!u.inVoice} micMuted={!!u.muted} />
      ))}
      {extra > 0 && <span className="avatar avatar-mini avatar-more">+{extra}</span>}
    </span>
  );
}

export default function HomePage({ me, channels, channelUsers, onEnter, onLocked, onProfile, onSettings, onLogout, notifications = [], notifUnread = 0, onOpenNotification, onMarkAllNotifications, onWordsmith, onColorGame }: Props) {
  const [selectedLocked, setSelectedLocked] = useState<Channel | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const sorted = [...channels].sort((a, b) => a.required_exp - b.required_exp);
  const currentClass = [...sorted].reverse().find((c) => c.unlocked);
  const nextClass = sorted.find((c) => !c.unlocked);
  const levelPct = Math.round(((me as any).levelProgress ?? 0) * 100);

  return (
    <div className="home-shell">
      <header className="home-top">
        <div className="brand" style={{ border: 0, padding: 0 }}><span className="logo-full"><GlitchLogo /></span><span className="logo-short"><GlitchLogo text="GHC" /></span><p>TUNAY LANG MANANATILI</p></div>
        <span style={{ flex: 1 }} />
        <button className="profile-chip hdr-item" onClick={onProfile} aria-label="View profile">
          <Avatar username={me.username} avatarUrl={me.avatarUrl} size={30} presence="online" />
          <span style={{ textAlign: "left" }}><span style={{ display: "block", fontWeight: 700, fontSize: 15 }}>{me.username}</span>
            <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>Lv {me.level} · {me.exp} EXP</span></span>
        </button>
        <button className="icon-btn bell-btn hdr-item" onClick={() => setShowNotifs((v) => !v)}
          aria-label={`Notifications${notifUnread ? `, ${notifUnread} unread` : ""}`} title="Notifications">
          🔔{notifUnread > 0 && <span className="bell-badge">{notifUnread > 99 ? "99+" : notifUnread}</span>}
        </button>
        <button className="icon-btn settings-btn hdr-item" onClick={onSettings} aria-label="Settings" title="Settings">⚙</button>
        <button className="icon-btn hdr-item" onClick={onLogout} aria-label="Log out" title="Log out"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/></svg></button>
        <button className="icon-btn bell-btn hdr-menu-btn" onClick={() => setShowMenu((v) => !v)}
          aria-label={`Menu${notifUnread ? `, ${notifUnread} unread notifications` : ""}`} title="Menu">
          ☰{notifUnread > 0 && <span className="bell-badge">{notifUnread > 99 ? "99+" : notifUnread}</span>}
        </button>
        {showMenu && (
          <>
            <div className="notif-backdrop" onClick={() => setShowMenu(false)} />
            <div className="hdr-menu" role="menu" aria-label="Header menu">
              <button type="button" className="hdr-menu-profile" onClick={() => { setShowMenu(false); onProfile(); }}>
                <Avatar username={me.username} avatarUrl={me.avatarUrl} size={30} presence="online" />
                <span style={{ textAlign: "left" }}><span style={{ display: "block", fontWeight: 700, fontSize: 15 }}>{me.username}</span>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>Lv {me.level} · {me.exp} EXP</span></span>
              </button>
              <button type="button" className="hdr-menu-item" onClick={() => { setShowMenu(false); setShowNotifs(true); }}>
                <span aria-hidden>🔔</span><span>Notifications</span>
                {notifUnread > 0 && <span className="hdr-menu-badge">{notifUnread > 99 ? "99+" : notifUnread}</span>}
              </button>
              <button type="button" className="hdr-menu-item" onClick={() => { setShowMenu(false); onSettings(); }}>
                <span aria-hidden>⚙</span><span>Settings</span>
              </button>
              <button type="button" className="hdr-menu-item" onClick={onLogout}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/></svg><span>Log out</span>
              </button>
            </div>
          </>
        )}
        {showNotifs && (
          <>
            <div className="notif-backdrop" onClick={() => setShowNotifs(false)} />
            <NotificationsPanel className="home" notifications={notifications}
              onOpen={(n) => { setShowNotifs(false); onOpenNotification?.(n); }} onMarkAll={() => onMarkAllNotifications?.()} />
          </>
        )}
      </header>

      <div className="home-scroll">
        <section className="home-hero">
          <h2>Welcome back, <span style={{ color: "var(--accent)" }}>{me.username}</span>.</h2>
          <p>Choose a classroom to step into. You start in Class D — higher classes unlock as you earn EXP, and once unlocked they're yours for good.</p>
          <div className="home-stats">
            <div className="stat-box"><span className="stat-label">Current class</span><b>{currentClass?.display_name ?? "—"}</b></div>
            <div className="stat-box"><span className="stat-label">Level</span><b>{me.level}</b>
              <span className="expbar" style={{ marginTop: 6 }}><i style={{ width: `${levelPct}%` }} /></span></div>
            <div className="stat-box"><span className="stat-label">Experience</span><b>{me.exp} EXP</b>
              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{nextClass ? `${nextClass.required_exp - me.exp} to ${nextClass.display_name}` : "All classes unlocked"}</span></div>
          </div>
        </section>

        <div className="home-main">
          <section className="home-channels" aria-label="All classes">
            <h3 className="home-sec-title">Classrooms</h3>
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
            <div className="channel-rows">
          {sorted.map((c) => {
            const inside = channelUsers[c.id] ?? [];
            const locked = !c.unlocked;
            const letter = c.display_name.replace("Class ", "");
            return (
              <button key={c.id} className={`channel-card${locked ? " locked" : ""}`}
                onClick={() => locked ? setSelectedLocked(c) : onEnter(c)}
                aria-label={locked ? `${c.display_name}, locked, needs ${c.required_exp} EXP` : `Enter ${c.display_name}`}>
                <span className="card-watermark" aria-hidden>{letter}</span>
                <span className="card-main">
                    <span className="card-top">
                    <span className="card-name">{c.display_name}</span>
                    {locked && <span className="lock-badge big">🔒 {c.required_exp.toLocaleString()} EXP</span>}
                  </span>
                  <span className="card-desc">{c.description}</span>
                  {locked && <span className="expbar"><i style={{ width: `${Math.min(100, Math.round((me.exp / Math.max(1, c.required_exp)) * 100))}%` }} /></span>}
                </span>
                <span className="card-side">
                  {!locked && <span className="open-badge">● OPEN</span>}
                  <span className="card-people">
                    <AvatarStack users={inside} />
                    <span className="card-count">{inside.length} inside</span>
                  </span>
                  <span className="card-cta">{locked ? `Locked — ${Math.max(0, c.required_exp - me.exp).toLocaleString()} EXP to go` : "Enter classroom →"}</span>
                </span>
              </button>
            );
          })}
            </div>
          </section>

          <aside className="home-side" aria-label="Games">
            <div className="home-sec-title">GAMES</div>
            <div className="home-placeholder" style={{ minHeight: "auto", padding: "20px 24px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <button className="mini-btn" style={{ width: "100%", textAlign: "left", padding: "16px", display: "flex", alignItems: "center", gap: 12, background: "var(--panel)", border: "1px solid var(--border)" }} onClick={onWordsmith}>
                  <span className="home-ph-icon" aria-hidden>⌨️</span>
                  <div>
                    <h3 style={{ margin: 0, fontSize: "16px" }}>Wordsmith</h3>
                    <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: "13px" }}>Challenge others in a fast typing race.</p>
                  </div>
                </button>
                {onColorGame && (
                  <button className="mini-btn" style={{ width: "100%", textAlign: "left", padding: "16px", display: "flex", alignItems: "center", gap: 12, background: "var(--panel)", border: "1px solid var(--border)" }} onClick={onColorGame}>
                    <span className="home-ph-icon" aria-hidden>🎨</span>
                    <div>
                      <h3 style={{ margin: 0, fontSize: "16px" }}>Color Game</h3>
                      <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: "13px" }}>Bet on colors, roll 3 dice, win EXP!</p>
                    </div>
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>
        <p className="home-foot">Earn EXP by chatting, sharing, and hanging out in voice. New classes appear here as you climb.</p>
      </div>
    </div>
  );
}
