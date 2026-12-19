import { useState } from "react";
import { type Channel, type Notif, userClass } from "../lib/api";
import Avatar from "./Avatar";
import GlitchLogo from "./GlitchLogo";
import NotificationsPanel from "./NotificationsPanel";

interface Props {
  channels: Channel[]; channelUsers?: Record<string, { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[]>; activeId: string; me: any; onSelect: (c: Channel) => void;
  inVoice: boolean; muted: boolean; deafened: boolean;
  onToggleMute: () => void; onToggleDeafen: () => void; onLeaveVoice: () => void;
  onProfile: () => void; onSettings: () => void; onHome?: () => void; isHome?: boolean; onWordsmith?: () => void; onColorGame?: () => void; onFarm?: () => void;
  notifications?: Notif[]; notifUnread?: number; onOpenNotification?: (n: Notif) => void; onMarkAllNotifications?: () => void;
}export default function LeftSidebar(p: Props) {
  const [showNotifs, setShowNotifs] = useState(false);
  const sorted = [...p.channels].sort((a: any, b: any) => (b.required_exp - a.required_exp));
  return (
    <>
      <div className="brand"><GlitchLogo /><p>TUNAY LANG MANANATILI</p></div>
      <div className="channel-list" role="navigation" aria-label="Channels">
        {p.onHome && (
          <button className={`channel-row${p.isHome ? " active" : ""}`} onClick={p.onHome} aria-current={p.isHome}>
            <span className="cicon" aria-hidden>⌂</span>
            <span className="cmeta"><span className="cname">Home</span><span className="csub">All classes</span></span>
          </button>
        )}
        <div className="section-label">Classes</div>
        {sorted.map((c: any) => {
          const locked = !c.unlocked;
          const pct = c.required_exp ? Math.min(100, Math.round(((p.me.exp ?? 0) / c.required_exp) * 100)) : 100;
          const inside: { userId: string; username: string; avatarUrl?: string | null; inVoice?: boolean; muted?: boolean }[] = p.channelUsers?.[c.id] ?? [];
          const shown = inside.slice(0, 5);
          const extra = inside.length - shown.length;
          return (
            <button key={c.id} className={`channel-row${c.id === p.activeId ? " active" : ""}${locked ? " locked" : ""}`}
              onClick={() => p.onSelect(c)} aria-current={c.id === p.activeId} aria-label={`${c.display_name}${locked ? `, locked, needs ${c.required_exp} EXP` : `, ${inside.length} user${inside.length === 1 ? "" : "s"} inside`}`}>
              <span className="cicon">{locked ? "🔒" : "#"}</span>
              <span className="cmeta">
                <span className="cname">{c.display_name}{locked && <span className="lock-badge">{c.required_exp.toLocaleString()} EXP</span>}</span>
                {locked ? (
                  <>
                    <span className="csub">{(p.me.exp ?? 0).toLocaleString()} / {c.required_exp.toLocaleString()} EXP</span>
                    <span className="expbar"><i style={{ width: `${pct}%` }} /></span>
                  </>
                ) : inside.length ? (
                  <span className="avatar-stack" title={inside.map((u) => u.username).join(", ")}>
                    {shown.map((u) => (
                      <Avatar key={u.userId} username={u.username} avatarUrl={u.avatarUrl} size={24} className="avatar-mini" presence="active" mic={!!u.inVoice} micMuted={!!u.muted} />
                    ))}
                    {extra > 0 && <span className="avatar avatar-mini avatar-more">+{extra}</span>}
                  </span>
                ) : (
                  <span className="csub">No one here yet</span>
                )}
              </span>
            </button>
            );
          })}
      </div>
      {p.onWordsmith && (
        <div className="games-section">
          <div className="section-label">Games</div>
          <button className="channel-row games-row" onClick={p.onWordsmith} aria-label="Play Wordsmith">
            <span className="cicon" aria-hidden>⌨️</span>
            <span className="cmeta"><span className="cname">Wordsmith</span><span className="csub">Challenge others in a fast typing race.</span></span>
          </button>
          {p.onColorGame && (
            <button className="channel-row games-row" onClick={p.onColorGame} aria-label="Play Color Game">
              <span className="cicon" aria-hidden>🎨</span>
              <span className="cmeta"><span className="cname">Color Game</span><span className="csub">Bet on colors, roll 3 dice, win EXP!</span></span>
            </button>
          )}
          {p.onFarm && (
            <button className="channel-row games-row" onClick={p.onFarm} aria-label="Open your farm">
              <span className="cicon" aria-hidden>🚜</span>
              <span className="cmeta"><span className="cname">Farm</span><span className="csub">Plant crops, raise animals, grow your EXP.</span></span>
            </button>
          )}
        </div>
      )}
      <div style={{ flex: 1 }} />
      {p.inVoice && (
        <div className="voice-controls" aria-label="Voice controls">
          <div className="vc-row">
            <span className="vc-status"><span className="dot" /> Voice connected</span>
            <button className={`icon-btn${p.muted ? " on-danger" : ""}`} onClick={p.onToggleMute} aria-label={p.muted ? "Unmute microphone" : "Mute microphone"} title={p.muted ? "Unmute" : "Mute"}>{p.muted ? "🔇" : "🎙"}</button>
            <button className={`icon-btn${p.deafened ? " on-warn" : ""}`} onClick={p.onToggleDeafen} aria-label={p.deafened ? "Undeafen" : "Deafen"} title="Deafen">🎧</button>
            <button className="icon-btn on-danger" onClick={p.onLeaveVoice} aria-label="Disconnect from voice" title="Disconnect">📞</button>
          </div>
        </div>
      )}
      <div className="profile-footer" style={{ display: "flex", borderTop: "1px solid var(--border)", position: "relative" }}>
        <button className="profile-bar" style={{ flex: 1, borderTop: 0 }} onClick={p.onProfile} aria-label="View profile">
          <Avatar username={p.me.username} avatarUrl={p.me.avatarUrl} presence="online" rank={userClass(p.me.exp ?? 0)} />
          <span className="pmeta"><span className="pname" style={{ display: "block" }}>{p.me.username}</span>
            <span className="psub">Lv {p.me.level} · {p.me.exp} EXP</span></span>
        </button>
        <button className="icon-btn bell-btn" style={{ alignSelf: "center" }} onClick={() => setShowNotifs((v) => !v)}
          aria-label={`Notifications${p.notifUnread ? `, ${p.notifUnread} unread` : ""}`} title="Notifications">
          🔔{(p.notifUnread ?? 0) > 0 && <span className="bell-badge">{(p.notifUnread ?? 0) > 99 ? "99+" : p.notifUnread}</span>}
        </button>
        <button className="icon-btn settings-btn" style={{ alignSelf: "center", marginLeft: 8, marginRight: 10 }} onClick={p.onSettings} aria-label="Settings" title="Settings">⚙</button>
        {showNotifs && (
          <>
            <div className="notif-backdrop" onClick={() => setShowNotifs(false)} />
            <NotificationsPanel className="side" notifications={p.notifications ?? []}
              onOpen={(n) => { setShowNotifs(false); p.onOpenNotification?.(n); }} onMarkAll={() => p.onMarkAllNotifications?.()} />
          </>
        )}
      </div>
    </>
  );
}
export function LockedNotice({ channel, me, onExplore, backLabel = "Back to Class D" }: { channel: Channel; me: any; onExplore: () => void; backLabel?: string }) {
  const remaining = Math.max(0, channel.required_exp - (me.exp ?? 0));
  return (
    <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 20 }}>
      <div className="locked-notice">
        <div style={{ fontSize: 30 }} aria-hidden>🔒</div>
        <h3>{channel.display_name} is locked</h3>
        <p>This class needs <b style={{ color: "var(--text)" }}>{channel.required_exp.toLocaleString()} EXP</b>.<br />
          You have <b style={{ color: "var(--text)" }}>{(me.exp ?? 0).toLocaleString()} EXP</b> — {remaining.toLocaleString()} to go.</p>
        <p style={{ fontSize: 14 }}>Earn EXP by chatting (+2), sharing images & files (+5), and hanging out in voice. Once unlocked, a class stays yours.</p>
        <button className="mini-btn primary" onClick={onExplore}>{backLabel}</button>
      </div>
    </div>
  );
}
