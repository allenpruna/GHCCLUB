import { useCallback, useEffect, useState } from "react";
import { api, type Channel, type Notif, type User } from "../lib/api";
import Avatar from "./Avatar";
import GlitchLogo from "./GlitchLogo";
import NotificationsPanel from "./NotificationsPanel";
import ProfilePopup from "./ProfilePopup";

interface Props {
  me: any; channels: Channel[]; channelUsers: Record<string, { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]>;
  onEnter: (c: Channel) => void; onLocked: (c: Channel) => void;
  onProfile: () => void; onSettings: () => void; onLogout: () => void;
  onProfileChange?: () => void;
  onViewUser?: (u: User) => void;
  allUsers?: User[];
  notifications?: Notif[]; notifUnread?: number; onOpenNotification?: (n: Notif) => void; onMarkAllNotifications?: () => void;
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

export default function HomePage({ me, channels, channelUsers, onEnter, onLocked, onProfile, onSettings, onLogout, notifications = [], notifUnread = 0, onOpenNotification, onMarkAllNotifications, onProfileChange, onViewUser, allUsers }: Props) {
  const [selectedLocked, setSelectedLocked] = useState<Channel | null>(null);
  const [lbTab, setLbTab] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [localMe, setLocalMe] = useState<User | null>(me as User);

  useEffect(() => { setLocalMe(me as User); }, [me]);

  async function refreshMe() {
    try {
      const d = await api.me();
      setLocalMe(d.user);
      onProfileChange?.();
    } catch {}
  }
  // Auto-switch leaderboard tabs every 10s (manual click restarts the countdown).
  useEffect(() => {
    const t = setInterval(() => setLbTab((v) => (v + 1) % 3), 10_000);
    return () => clearInterval(t);
  }, [lbTab]);
  // Leaderboard data: Top Players = current EXP (creator excluded, in the sort
  // below); Top Gamblers = net EXP gained through games, Losers Hall = net EXP
  // lost through games, both aggregated server-side from the experience ledger.
  // All refresh every 30s.
  const [lbUsers, setLbUsers] = useState<any[]>([]);
  const [topGamblers, setTopGamblers] = useState<any[]>([]);
  const [topLosers, setTopLosers] = useState<any[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => {
      api.users().then((r) => { if (alive) setLbUsers(r.users ?? []); }).catch(() => {});
      api.gamblers().then((r) => { if (alive) setTopGamblers(r.players ?? []); }).catch(() => {});
      api.losers().then((r) => { if (alive) setTopLosers(r.players ?? []); }).catch(() => {});
    };
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const topPlayers = [...lbUsers]
    .filter((u) => u.role !== "creator")
    .sort((a, b) => ((b.exp ?? 0) - (a.exp ?? 0)) || String(a.username).localeCompare(String(b.username)))
    .slice(0, 10);
  const lbRows = (list: any[], expOf: (u: any) => number, prefix = "") => list.map((u, i) => {
    const fullUser = allUsers?.find((a: any) => a.id === u.id) ?? u;
    const handleView = () => onViewUser?.(fullUser);
    return (
      <div key={u.id} className={`lb-row rank${i + 1}`} style={{ cursor: "pointer" }} onClick={handleView}>
        <span className="lb-rank" aria-label={`Rank ${i + 1}`}>{i + 1}</span>
        <div style={{ cursor: "pointer" }} onClick={handleView}><Avatar username={u.username} avatarUrl={u.avatarUrl} size={i === 0 ? 44 : 32} presence={u.online ? "online" : "offline"} rank={u.class} /></div>
        <span className="lb-name" style={{ cursor: "pointer" }} onClick={handleView}>{u.username}</span>
        <span className="lb-exp">{prefix}{(expOf(u) ?? 0).toLocaleString()} EXP</span>
      </div>
    );
  });
  const [showProfilePopup, setShowProfilePopup] = useState(false);
  const sorted = [...channels].sort((a, b) => a.required_exp - b.required_exp);
  const currentClass = [...sorted].reverse().find((c) => c.unlocked);
  const nextClass = sorted.find((c) => !c.unlocked);
  const levelPct = Math.round(((me as any).levelProgress ?? 0) * 100);
  const rankColors: Record<string, string> = { class_d: "#9ca3af", class_c: "#3b82f6", class_b: "#8b5cf6", class_a: "#ef4444", class_s: "#f59e0b" };
  const rankColor = rankColors[me.class ?? "class_d"];
  const rankLetter = (me.class ?? "class_d").replace("class_", "").toUpperCase();

  return (
    <div className="home-shell">
      <header className="home-top">
        <div className="brand" style={{ border: 0, padding: 0 }}><span className="logo-full"><GlitchLogo /></span><span className="logo-short"><GlitchLogo text="GHC" /></span><p>TUNAY LANG MANANATILI</p></div>
        <span style={{ flex: 1 }} />
        <button className="profile-chip hdr-item" onClick={() => setShowProfilePopup(true)} aria-label="View profile">
          <Avatar username={me.username} avatarUrl={me.avatarUrl} size={30} presence="online" rank={me.class} />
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
              <button type="button" className="hdr-menu-profile" onClick={() => { setShowMenu(false); setShowProfilePopup(true); }}>
                <Avatar username={me.username} avatarUrl={me.avatarUrl} size={30} presence="online" rank={me.class} />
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
        <section className="home-hero" style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginBottom: 10 }}>
          <h2>Welcome back, <span style={{ color: rankColor }}>{me.username}</span>.</h2>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 4 }}>
            <span style={{ background: rankColor, color: "#fff", borderRadius: "99px", padding: "2px 8px", fontSize: 12, fontWeight: 800 }} aria-hidden>{rankLetter}</span>
            <span style={{ fontWeight: 600, color: "var(--text)" }}>{currentClass?.display_name ?? "Class D"}</span>
          </span>
          <p style={{ marginTop: 8, color: "var(--muted)", maxWidth: "800px" }}>
            You&apos;re in <span style={{ color: rankColor, fontWeight: 600 }}>{rankLetter}</span>. Earn EXP by chatting, sharing media, and voice time — unlock Class C at 250 EXP, Class B at 750, Class A at 1500, and Class S at 3000.
          </p>
          <div className="home-stats" style={{ width: "100%", maxWidth: "900px", marginTop: 20 }}>
            <div className="stat-box" style={{ flex: 1, textAlign: "center", alignItems: "center", borderColor: rankColor, borderWidth: 2, borderStyle: "solid", background: rankColor + "08" }}><span className="stat-label">Current class</span><b>{currentClass?.display_name ?? "—"}</b></div>
            <div className="stat-box" style={{ flex: 1, textAlign: "center", alignItems: "center", borderColor: rankColor, borderWidth: 2, borderStyle: "solid", background: rankColor + "08" }}><span className="stat-label">Level</span><b>{me.level}</b></div>
            <div className="stat-box" style={{ flex: 1, textAlign: "center", alignItems: "center", borderColor: rankColor, borderWidth: 2, borderStyle: "solid", background: rankColor + "08" }}><span className="stat-label">Experience</span><b>{me.exp} EXP</b>
              <span style={{ fontSize: 12.5, color: "var(--muted)", display: "block", marginTop: 2 }}>{nextClass ? `${nextClass.required_exp - me.exp} to ${nextClass.display_name}` : "All classes unlocked"}</span></div>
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
            const cardColor = {
              class_d: "#9ca3af", class_c: "#3b82f6", class_b: "#8b5cf6", class_a: "#ef4444", class_s: "#f59e0b",
            }[c.id] ?? "#9ca3af";
            return (
              <button key={c.id} className={`channel-card${locked ? " locked" : ""}`}
                onClick={() => locked ? setSelectedLocked(c) : onEnter(c)}
                aria-label={locked ? `${c.display_name}, locked, needs ${c.required_exp} EXP` : `Enter ${c.display_name}`}
                style={{ borderColor: locked ? "var(--border)" : cardColor }}>
                <span className="card-watermark" aria-hidden={true} style={{ color: locked ? "rgba(233,237,242,.04)" : cardColor + "44" }}>{letter}</span>
                <span className="card-main">
                    <span className="card-top">
                    <span className="card-name" style={{ color: locked ? "var(--muted)" : cardColor }}>{c.display_name}</span>
                    {locked && <span className="lock-badge big" style={{ background: "#3a2f18", color: cardColor, borderColor: "#5a4a22" }}>🔒 {c.required_exp.toLocaleString()} EXP</span>}
                  </span>
                  <span className="card-desc">{c.description}</span>
                  {locked && <span className="expbar"><i style={{ width: `${Math.min(100, Math.round((me.exp / Math.max(1, c.required_exp)) * 100))}%` }} /></span>}
                </span>
                <span className="card-side">
                  {!locked && <span className="open-badge" style={{ background: cardColor, color: "#fff" }}>● OPEN</span>}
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

          <aside className="home-side" aria-label="Leaderboards">
            <div className="home-sec-title">LEADERBOARDS</div>
            <div className="home-placeholder lb-placeholder">
              <div className="lb-tabs" role="tablist" aria-label="Leaderboard categories">
                <button type="button" role="tab" aria-selected={lbTab === 0} className={`lb-tab${lbTab === 0 ? " active" : ""}`} onClick={() => setLbTab(0)}>Top Players</button>
                <button type="button" role="tab" aria-selected={lbTab === 1} className={`lb-tab${lbTab === 1 ? " active" : ""}`} onClick={() => setLbTab(1)}>Top Gamblers</button>
                <button type="button" role="tab" aria-selected={lbTab === 2} className={`lb-tab${lbTab === 2 ? " active" : ""}`} onClick={() => setLbTab(2)}>Losers Hall</button>
              </div>
              {lbTab === 0 && topPlayers.length > 0 ? (
                <div className="lb-body listed" role="tabpanel">
                  <div className="lb-list">{lbRows(topPlayers, (u) => u.exp ?? 0)}</div>
                </div>
              ) : lbTab === 1 && topGamblers.length > 0 ? (
                <div className="lb-body listed" role="tabpanel">
                  <div className="lb-list">{lbRows(topGamblers, (u) => u.gameExp ?? 0, "+")}</div>
                </div>
              ) : lbTab === 2 && topLosers.length > 0 ? (
                <div className="lb-body listed" role="tabpanel">
                  <div className="lb-list losers">{lbRows(topLosers, (u) => u.gameExp ?? 0)}</div>
                </div>
              ) : (
                <div className="lb-body" role="tabpanel" key={lbTab}>
                  <div className="home-ph-icon" aria-hidden>🏆</div>
                  <h3>Feature coming soon</h3>
                  <p>Leaderboards are on the way.</p>
                </div>
              )}
            </div>
          </aside>
        </div>
        <p className="home-foot">Earn EXP by chatting, sharing, and hanging out in voice. New classes appear here as you climb.</p>
      </div>

      {showProfilePopup && (
        <ProfilePopup open={showProfilePopup} user={localMe ?? me} me={localMe ?? me} onClose={() => setShowProfilePopup(false)} onProfileChange={refreshMe} />
      )}
    </div>
  );
}
