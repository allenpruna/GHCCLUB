import { useEffect, useRef, useState } from "react";
import type { MusicPoll } from "../lib/api";

interface Props {
  poll: MusicPoll; myUserId: string;
  onVote: (choice: "skip" | "retain") => void;
  onExpire: () => void;
}

/** Centered skip-vs-retain poll over the chat box. Server clock (poll.endsAt) is authoritative;
 *  when the countdown ends the server concludes the vote and broadcasts poll=null, which unmounts this.
 *  Minimizing is local to this user: it docks a compact countdown pill at the top of the chat so the
 *  chat remains usable; clicking the pill expands it again to vote/change vote. The countdown and
 *  expiry handling keep running while minimized. */
export default function SkipPollPopup({ poll, myUserId, onVote, onExpire }: Props) {
  const endsAtMs = new Date(poll.endsAt).getTime();
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, endsAtMs - Date.now()));
  const [minimized, setMinimized] = useState(false);
  const firedForRef = useRef<string | null>(null);

  useEffect(() => {
    setRemainingMs(Math.max(0, endsAtMs - Date.now()));
    const t = setInterval(() => setRemainingMs(Math.max(0, endsAtMs - Date.now())), 200);
    return () => clearInterval(t);
  }, [endsAtMs]);

  useEffect(() => {
    if (remainingMs <= 0 && firedForRef.current !== poll.endsAt) {
      firedForRef.current = poll.endsAt;
      onExpire(); // fetch the concluded state promptly (server also broadcasts it over WS)
    }
  }, [remainingMs, poll.endsAt, onExpire]);

  const totalMs = Math.max(1, poll.durationSec * 1000);
  const secs = Math.ceil(remainingMs / 1000);
  const myVote = poll.votes?.[myUserId] as "skip" | "retain" | undefined;

  if (minimized) {
    return (
      <button className="skip-poll-mini" onClick={() => setMinimized(false)}
        aria-label={`Skip vote on “${poll.title}” minimized, ${secs} seconds left. Click to expand and vote.`}
        title="Skip vote in progress — click to expand and vote">
        <span aria-hidden>🗳️</span>
        <span className="skip-poll-mini-title">Skip “{poll.title}”?</span>
        <strong>{secs}s</strong>
        <span aria-hidden>⏭ {poll.skipVotes} · 👍 {poll.retainVotes}</span>
        {myVote && <span className="skip-poll-mini-voted">✓ voted</span>}
        <span aria-hidden>▴</span>
      </button>
    );
  }

  return (
    <div className="skip-poll" role="dialog" aria-live="polite" aria-label="Vote: skip this song or retain it">
      <div className="skip-poll-head">
        <span className="skip-poll-title">🗳️ Skip this song?</span>
        <button className="mini-btn skip-poll-min" onClick={() => setMinimized(true)}
          aria-label="Minimize skip vote" title="Minimize — keep the countdown up top and use the chat">
          —
        </button>
      </div>
      <div className="skip-poll-track">“{poll.title}”</div>
      <div className="skip-poll-meta">
        requested by {poll.requestedBy} · started by {poll.initiatorName} · <strong>{secs}s</strong> left
      </div>
      <div className="skip-poll-bar" aria-hidden><i style={{ width: `${Math.min(100, (remainingMs / totalMs) * 100)}%` }} /></div>
      <div className="skip-poll-btns">
        <button className={`mini-btn skip-poll-btn${myVote === "skip" ? " voted" : ""}`} onClick={() => onVote("skip")} aria-pressed={myVote === "skip"}>
          ⏭ Skip ({poll.skipVotes})
        </button>
        <button className={`mini-btn skip-poll-btn${myVote === "retain" ? " voted" : ""}`} onClick={() => onVote("retain")} aria-pressed={myVote === "retain"}>
          👍 Retain ({poll.retainVotes})
        </button>
      </div>
      <div className="skip-poll-hint">
        {myVote ? "Your vote is in — you can change it until time runs out. " : ""}
        Whichever option has more votes when the countdown ends wins; a tie keeps the song.
      </div>
    </div>
  );
}
