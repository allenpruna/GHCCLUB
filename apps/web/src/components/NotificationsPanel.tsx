import { fmtTime, type Notif } from "../lib/api";
import Avatar from "./Avatar";

interface Props {
  notifications: Notif[];
  className?: string;
  onOpen: (n: Notif) => void;
  onMarkAll: () => void;
}

export default function NotificationsPanel({ notifications, className = "", onOpen, onMarkAll }: Props) {
  const hasUnread = notifications.some((n) => !n.readAt);
  return (
    <div className={`notif-panel ${className}`} role="dialog" aria-label="Notifications">
      <div className="notif-head">
        <b>Notifications</b>
        {hasUnread && <button type="button" className="mini-btn" onClick={onMarkAll}>Mark all read</button>}
      </div>
      <div className="notif-list">
        {notifications.length === 0 ? (
          <div className="notif-empty">
            <div style={{ fontSize: 26 }} aria-hidden>🔔</div>
            <div>No notifications yet.<br />When someone tags you with @, it will show up here.</div>
          </div>
        ) : notifications.map((n) => (
          <button key={n.id} type="button" className={`notif-item${n.readAt ? "" : " unread"}`} onClick={() => onOpen(n)}>
            <Avatar username={n.actorUsername} size={28} />
            <span className="notif-body">
              <span className="notif-text"><b>{n.actorUsername}</b> mentioned you{n.channelName ? <> in <b>{n.channelName}</b></> : null}</span>
              {n.preview && <span className="notif-preview">{n.preview}</span>}
            </span>
            <span className="notif-time">{fmtTime(n.createdAt)}</span>
            {!n.readAt && <span className="notif-dot" aria-label="Unread" />}
          </button>
        ))}
      </div>
    </div>
  );
}
