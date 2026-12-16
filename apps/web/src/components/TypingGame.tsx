import { useState, useEffect, useRef } from "react";
import { api } from "../lib/api";

const EASY = ["speed", "focus", "react", "kilo", "class", "rapid", "arena", "quick", "swift", "brave", "storm", "flame", "quest", "blade", "spark", "drift"];
const HARD = ["challenge", "keyboard", "accuracy", "velocity", "precision", "midnight", "thunder", "captain", "journey", "whisper", "crimson", "fortune"];
const CALAMITY = ["extraordinary", "achievement", "phenomenal", "unbelievable", "kaleidoscope", "quintessence", "silhouette", "bureaucracy"];

function wordsFor(d: string) { return d === "easy" ? EASY : d === "hard" ? HARD : CALAMITY; }
function timeFor(d: string) { return d === "easy" ? 10 : d === "hard" ? 20 : 30; }
function expFor(d: string, score: number) { return d === "easy" ? score * 2 : d === "hard" ? score * 5 : score * 10; }
function fmtElapsed(ms: number) {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;
}
const DIFFS = [
  { id: "easy", label: "EASY", hint: "10 words" },
  { id: "hard", label: "HARD", hint: "8 words" },
  { id: "calamity", label: "CALAMITY", hint: "6 words" },
] as const;

export interface DuelSignal { nonce: number; type: string; duelId?: string | null; [key: string]: any }

interface Props {
  me: { id: string; username: string; exp: number; level?: number };
  sendWS: (m: any) => void;
  wsOpen: boolean;
  duelSignal: DuelSignal | null;
  acceptedDuelId: string | null;
  tournamentSignal?: DuelSignal | null;
  acceptedTournamentId?: string | null;
  channelId?: string;
  onExpChange?: (exp: number, level: number) => void;
  onClose: () => void;
}

type Mode = "menu" | "difficulty" | "solo" | "result" | "duelList" | "wager" | "waiting" | "race" | "duelResult" | "tournSetup" | "tournLobby";

export default function TypingGame({ me, sendWS, wsOpen, duelSignal, acceptedDuelId, tournamentSignal, acceptedTournamentId, channelId, onExpChange, onClose }: Props) {
  const [mode, setMode] = useState<Mode>("menu");
  const [difficulty, setDifficulty] = useState("");
  const [word, setWord] = useState("");
  const [input, setInput] = useState("");
  const [score, setScore] = useState(0);
  const [time, setTime] = useState(0);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<"ok" | "bad" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Duel (outgoing + race)
  const [users, setUsers] = useState<any[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [opponent, setOpponent] = useState<any>(null);
  const [wager, setWager] = useState(10);
  const [duelDifficulty, setDuelDifficulty] = useState<string>("easy");
  const [duelId, setDuelId] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [raceWords, setRaceWords] = useState<string[]>([]);
  const [raceIndex, setRaceIndex] = useState(0);
  const [raceInput, setRaceInput] = useState("");
  const [raceFeedback, setRaceFeedback] = useState<"ok" | "bad" | null>(null);
  const [opponentName, setOpponentName] = useState("");
  const [opponentCompleted, setOpponentCompleted] = useState(0);
  const [raceStartedAt, setRaceStartedAt] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [awaitingResult, setAwaitingResult] = useState(false);
  const [duelResult, setDuelResult] = useState<{ outcome: "win" | "lose" | "draw"; winnerUsername?: string; wager: number; lossAmount?: number; reason?: string; myTimeMs?: number | null } | null>(null);
  const [startedFor, setStartedFor] = useState<string | null>(null); // duelId whose race start we've consumed

  // Tournament (reuses race/duelResult modes with isTourney=true)
  const [isTourney, setIsTourney] = useState(false);
  const [tourneyId, setTourneyId] = useState<string | null>(null);
  const [tourneyFee, setTourneyFee] = useState(10);
  const [tourneyStandings, setTourneyStandings] = useState<Record<string, { username: string; completed: number }>>({});
  const [tourneyLobby, setTourneyLobby] = useState<any>(null);
  const [tourneyCreating, setTourneyCreating] = useState(false);
  const [lobbyNow, setLobbyNow] = useState(Date.now());
  const tourneyIdRef = useRef<string | null>(null);
  const tourneyHandledNonceRef = useRef<number>(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const raceInputRef = useRef<HTMLInputElement>(null);
  const scoreRef = useRef(0);
  const soloAwardedRef = useRef(false);
  const handledNonceRef = useRef<number>(0);
  const duelIdRef = useRef<string | null>(null);
  const awaitingAckRef = useRef(false); // true only between SEND and its duel_invited ack
  const finishedSentRef = useRef(false);
  const modeRef = useRef<Mode>("menu");
  modeRef.current = mode;
  duelIdRef.current = duelId;
  tourneyIdRef.current = tourneyId;
  const onExpChangeRef = useRef(onExpChange); onExpChangeRef.current = onExpChange;
  // True only between clicking ACCEPT on an invite and the race actually starting.
  const awaitingAcceptedStart = !!acceptedDuelId && startedFor !== acceptedDuelId && !duelId;

  const myExp = users.find((u) => u.isMe)?.exp ?? me.exp;
  const wagerNum = Math.floor(Number(wager));
  const wagerValid = Number.isInteger(wagerNum) && wagerNum >= 1 && wagerNum <= 500;
  const wagerError = !opponent ? null
    : !wagerValid ? "Wager must be a whole number between 1 and 500 EXP."
    : wagerNum > myExp ? `You only have ${myExp} EXP — you can't wager ${wagerNum}.`
    : typeof opponent.exp === "number" && wagerNum > opponent.exp ? `${opponent.username} only has ${opponent.exp} EXP and can't cover that wager.`
    : null;

  const resetPending = () => {
    setDuelId(null); duelIdRef.current = null; setExpiresAt(null); setAwaitingResult(false); finishedSentRef.current = false;
  };
  const resetTourney = () => {
    setTourneyId(null); tourneyIdRef.current = null; setIsTourney(false); setTourneyStandings({}); setTourneyLobby(null);
  };

  function startSolo(d: string) {
    setDifficulty(d);
    setMode("solo");
    setScore(0); scoreRef.current = 0;
    setTime(timeFor(d));
    setRunning(true);
    soloAwardedRef.current = false;
    const w = wordsFor(d);
    setWord(w[Math.floor(Math.random() * w.length)]);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (mode === "duelList") {
      setUsersLoading(true);
      api.users().then((r: any) => setUsers(r.users || [])).catch(() => {}).finally(() => setUsersLoading(false));
    }
  }, [mode]);

  useEffect(() => {
    if (mode === "solo" && running) {
      const t = setInterval(() => {
        setTime((v) => {
          if (v <= 1) {
            setRunning(false);
            setMode("result");
            if (!soloAwardedRef.current) {
              soloAwardedRef.current = true;
              const amt = expFor(difficulty, scoreRef.current);
              if (amt > 0) api.awardTypingExp(amt, `typing:${scoreRef.current}:${Date.now()}`)
                .then((r: any) => { if (typeof r?.exp === "number") onExpChangeRef.current?.(r.exp, r.level); })
                .catch(() => {});
            }
            return 0;
          }
          return v - 1;
        });
      }, 1000);
      return () => clearInterval(t);
    }
  }, [mode, running, difficulty]);

  // Count-up race clock (from the server start time).
  useEffect(() => {
    if (mode !== "race") return;
    const t = setInterval(() => setElapsedMs(Math.max(0, Date.now() - raceStartedAt)), 100);
    return () => clearInterval(t);
  }, [mode, raceStartedAt]);

  // Waiting-for-accept countdown.
  useEffect(() => {
    if (mode !== "waiting" || !expiresAt) return;
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [mode, expiresAt]);

  // Server duel events (forwarded from App's socket). Nonce-guarded so a
  // stale signal replayed on (re)mount can't restart an old duel; duelId
  // must match this session's pending/accepted duel.
  useEffect(() => {
    if (!duelSignal || duelSignal.nonce === handledNonceRef.current) return;
    handledNonceRef.current = duelSignal.nonce;
    const s = duelSignal;
    const sid = (s.duelId as string | undefined) ?? null;
    const mine = !!sid && (sid === duelIdRef.current || sid === acceptedDuelId);
    switch (s.type) {
      case "duel_invited": {
        // Ignore stale acks replayed on a fresh mount: only the ack for an
        // invite THIS mount just sent counts. If that invite was already
        // abandoned (cancel/close before ack), cancel it server-side.
        if (!awaitingAckRef.current) break;
        awaitingAckRef.current = false;
        if (modeRef.current === "waiting") {
          setDuelId(sid); duelIdRef.current = sid;
          if (typeof s.expiresAt === "number") {
            // Clamp to the known 30s TTL so client/server clock skew can't
            // make a fresh invite read as instantly expired.
            const now = Date.now();
            const remaining = Math.min(30_000, Math.max(1_000, s.expiresAt - now));
            setExpiresAt(now + remaining);
          }
        }
        else if (sid) sendWS({ type: "duel_cancel", duelId: sid });
        break;
      }
      case "duel_start": {
        if (!mine) break;
        setStartedFor(sid);
        setDuelId(sid); duelIdRef.current = sid;
        setRaceWords(Array.isArray(s.words) ? s.words : []);
        setRaceIndex(0); setRaceInput(""); setRaceFeedback(null);
        setOpponentCompleted(0); setOpponentName(s.opponentUsername ?? "Opponent");
        setRaceStartedAt(typeof s.startedAt === "number" ? s.startedAt : Date.now());
        setElapsedMs(0); setAwaitingResult(false); finishedSentRef.current = false;
        setNotice(null); setMode("race");
        setTimeout(() => raceInputRef.current?.focus(), 0);
        break;
      }
      case "duel_declined":
        if (!mine && modeRef.current !== "waiting") break;
        resetPending();
        setNotice(`${s.byUsername ?? "Your opponent"} declined your duel invite. No EXP was wagered.`);
        setMode("duelList");
        break;
      case "duel_expired":
        if (modeRef.current === "waiting" && mine) {
          resetPending();
          setNotice(`Your invite to ${opponent?.username ?? "your opponent"} expired. No EXP was wagered.`);
          setMode("duelList");
        } else if (mine && sid === acceptedDuelId) {
          resetPending(); setNotice("That duel invite expired before it started."); setMode("menu");
        }
        break;
      case "duel_cancelled":
        if (mine && sid === acceptedDuelId) { resetPending(); setNotice("The challenger cancelled that duel."); setMode("menu"); }
        break;
      case "duel_progress":
        if (sid && sid === duelIdRef.current && typeof s.completed === "number") setOpponentCompleted(s.completed);
        break;
      case "duel_finish": {
        if (!mine) break;
        const myFinish = s.times?.[me.id];
        setDuelResult({
          outcome: s.winnerUserId === me.id ? "win" : "lose",
          winnerUsername: s.winnerUsername, wager: s.wager ?? wagerNum, reason: s.reason,
          myTimeMs: typeof myFinish === "number" && raceStartedAt ? myFinish - raceStartedAt : (finishedSentRef.current ? Math.max(0, Date.now() - raceStartedAt) : null),
        });
        setAwaitingResult(false);
        setMode("duelResult");
        break;
      }
      case "duel_draw":
        if (!mine) break;
        setDuelResult({ outcome: "draw", wager: s.wager ?? wagerNum, reason: s.reason, myTimeMs: null });
        setAwaitingResult(false);
        setMode("duelResult");
        break;
      case "duel_error":
        if (s.error) {
          // Pre-ack errors (invite rejected) carry no duelId; later errors
          // carry the duel's id. Ignore errors for other/stale duels.
          const relevant = !sid || sid === duelIdRef.current || sid === acceptedDuelId;
          if (modeRef.current === "waiting" && relevant) { awaitingAckRef.current = false; resetPending(); setNotice(s.error); setMode("duelList"); }
          else if (mine && sid === acceptedDuelId) { resetPending(); setNotice(s.error); setMode("menu"); }
          else if (modeRef.current === "wager" && relevant) setNotice(s.error);
        }
        break;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelSignal, acceptedDuelId, me.id]);

  // Server tournament events (forwarded from App's socket). Nonce-guarded
  // like duels; start/finish only handled for this mount's tournament
  // (created here, joined via acceptedTournamentId from the chat card).
  useEffect(() => {
    if (!tournamentSignal || tournamentSignal.nonce === tourneyHandledNonceRef.current) return;
    tourneyHandledNonceRef.current = tournamentSignal.nonce;
    const s = tournamentSignal;
    const tid = (s.tournamentId as string | undefined) ?? null;
    const mine = !!tid && (tid === tourneyIdRef.current || tid === acceptedTournamentId);
    switch (s.type) {
      case "tournament_start": {
        if (!mine) break;
        // Reconnect resync after a deploy/page refresh: if this mount is
        // already racing this tournament, keep the local race untouched.
        if (modeRef.current === "race" && tourneyIdRef.current === tid) break;
        setIsTourney(true);
        setTourneyId(tid); tourneyIdRef.current = tid;
        setTourneyFee(typeof s.entryFee === "number" ? s.entryFee : 0);
        setWager(typeof s.entryFee === "number" ? s.entryFee : 0);
        setRaceWords(Array.isArray(s.words) ? s.words : []);
        setRaceIndex(0); setRaceInput(""); setRaceFeedback(null);
        const standings: Record<string, { username: string; completed: number }> = {};
        for (const e of s.entrants ?? []) standings[e.userId] = { username: e.username, completed: e.progress ?? 0 };
        setTourneyStandings(standings);
        setRaceStartedAt(typeof s.startedAt === "number" ? s.startedAt : Date.now());
        setElapsedMs(0); setAwaitingResult(false); finishedSentRef.current = false;
        setNotice(null); setMode("race");
        setTimeout(() => raceInputRef.current?.focus(), 0);
        break;
      }
      case "tournament_progress": {
        if (tid === tourneyIdRef.current && s.userId && typeof s.completed === "number") {
          setTourneyStandings((p) => ({ ...p, [s.userId]: { username: s.username ?? p[s.userId]?.username ?? "Player", completed: s.completed } }));
        }
        break;
      }
      case "tournament_finish": {
        if (!mine) break;
        if (s.status === "forfeited") {
          resetTourney();
          setNotice("You forfeited the tournament — your entry fee is lost.");
          setMode("menu");
          break;
        }
        setDuelResult({
          outcome: s.winnerId === me.id ? "win" : s.winnerId ? "lose" : "draw",
          winnerUsername: s.winnerUsername ?? undefined,
          wager: typeof s.pot === "number" ? s.pot : tourneyFee,
          lossAmount: typeof s.entryFee === "number" ? s.entryFee : tourneyFee,
          reason: s.reason,
          myTimeMs: s.winnerId === me.id && raceStartedAt ? Math.max(0, Date.now() - raceStartedAt) : null,
        });
        setAwaitingResult(false);
        setMode("duelResult");
        break;
      }
      case "tournament_cancelled": {
        if (!mine && modeRef.current !== "tournLobby") break;
        resetTourney();
        setNotice("That tournament was cancelled — entry fees were refunded.");
        setMode("menu");
        break;
      }
      case "tournament_error": {
        if (!s.error) break;
        const relevant = !tid || mine || modeRef.current === "tournLobby" || modeRef.current === "tournSetup";
        if (!relevant) break;
        setNotice(s.error);
        if (modeRef.current === "tournLobby" && /not found|already started|already closed|ended/i.test(s.error)) {
          resetTourney(); setMode("menu");
        }
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentSignal, acceptedTournamentId, me.id]);

  // Lobby polling while waiting for entrants / the join window to close.
  useEffect(() => {
    if (mode !== "tournLobby" || !tourneyId) return;
    let alive = true;
    const fetchLobby = () => api.getTournament(tourneyId).then((r: any) => { if (alive) setTourneyLobby(r.tournament); }).catch(() => {});
    fetchLobby();
    const t = setInterval(() => { setLobbyNow(Date.now()); fetchLobby(); }, 2000);
    const tick = setInterval(() => setLobbyNow(Date.now()), 250);
    return () => { alive = false; clearInterval(t); clearInterval(tick); };
  }, [mode, tourneyId]);

  function submitSolo(e: React.FormEvent) {
    e.preventDefault();
    const w = wordsFor(difficulty);
    if (input.trim().toLowerCase() === word) {
      setScore((s) => { scoreRef.current = s + 1; return s + 1; });
      let next = w[Math.floor(Math.random() * w.length)];
      while (next === word && w.length > 1) next = w[Math.floor(Math.random() * w.length)];
      setWord(next);
      setFeedback("ok");
    } else {
      setFeedback("bad");
    }
    setTimeout(() => setFeedback(null), 400);
    setInput("");
  }

  function submitRace(e: React.FormEvent) {
    e.preventDefault();
    if (mode !== "race" || awaitingResult) return;
    const cur = raceWords[raceIndex];
    if (!cur) return;
    if (raceInput.trim().toLowerCase() === cur.toLowerCase()) {
      const done = raceIndex + 1;
      setRaceIndex(done);
      setRaceFeedback("ok");
      if (isTourney) {
        if (tourneyIdRef.current) sendWS({ type: "tournament_progress", tournamentId: tourneyIdRef.current, completed: done });
        setTourneyStandings((p) => ({ ...p, [me.id]: { username: me.username, completed: done } }));
        if (done >= raceWords.length && !finishedSentRef.current) {
          finishedSentRef.current = true;
          setAwaitingResult(true);
          sendWS({ type: "tournament_finish", tournamentId: tourneyIdRef.current });
        }
      } else {
        sendWS({ type: "duel_progress", duelId: duelIdRef.current, completed: done });
        if (done >= raceWords.length && !finishedSentRef.current) {
          finishedSentRef.current = true;
          setAwaitingResult(true);
          sendWS({ type: "duel_finish", duelId: duelIdRef.current });
        }
      }
    } else {
      setRaceFeedback("bad");
    }
    setTimeout(() => setRaceFeedback(null), 400);
    setRaceInput("");
  }

  function sendInvite() {
    if (!opponent || wagerError || !wsOpen) return;
    setNotice(null);
    resetPending();
    awaitingAckRef.current = true;
    setExpiresAt(Date.now() + 30_000);
    setSecondsLeft(30);
    setMode("waiting");
    sendWS({ type: "duel_invite", toUserId: opponent.id, wager: wagerNum, difficulty: duelDifficulty });
  }

  function cancelInvite() {
    if (duelIdRef.current) sendWS({ type: "duel_cancel", duelId: duelIdRef.current });
    resetPending();
    setMode("duelList");
  }

  function forfeitRace() {
    if (isTourney) {
      if (!tourneyIdRef.current || awaitingResult) return;
      finishedSentRef.current = true;
      setAwaitingResult(true);
      sendWS({ type: "tournament_forfeit", tournamentId: tourneyIdRef.current });
      return;
    }
    if (!duelIdRef.current || awaitingResult) return;
    finishedSentRef.current = true;
    setAwaitingResult(true);
    sendWS({ type: "duel_forfeit", duelId: duelIdRef.current });
  }

  async function createTournament() {
    if (tourneyCreating || !wsOpen) return;
    const fee = Math.floor(Number(tourneyFee));
    if (!Number.isInteger(fee) || fee < 1 || fee > 500) { setNotice("Entry fee must be a whole number between 1 and 500 EXP."); return; }
    if (fee > me.exp) { setNotice(`You only have ${me.exp} EXP — you can't pay a ${fee} EXP entry fee.`); return; }
    setTourneyCreating(true); setNotice(null);
    try {
      const r = await api.createTournament(channelId ?? "class_d", fee, duelDifficulty);
      setIsTourney(true);
      setTourneyId(r.tournament.id); tourneyIdRef.current = r.tournament.id;
      setTourneyFee(fee); setWager(fee);
      setTourneyLobby(r.tournament);
      setMode("tournLobby");
    } catch (e: any) {
      setNotice(e?.message ?? "Could not create the tournament.");
    } finally { setTourneyCreating(false); }
  }

  function handleClose() {
    const m = modeRef.current;
    if (m === "waiting" && duelIdRef.current) sendWS({ type: "duel_cancel", duelId: duelIdRef.current });
    else if (m === "race" && isTourney && tourneyIdRef.current && !finishedSentRef.current) sendWS({ type: "tournament_forfeit", tournamentId: tourneyIdRef.current });
    else if (m === "race" && duelIdRef.current && !finishedSentRef.current) sendWS({ type: "duel_forfeit", duelId: duelIdRef.current });
    else if (m === "menu" && awaitingAcceptedStart && acceptedDuelId) sendWS({ type: "duel_decline", duelId: acceptedDuelId });
    onClose();
  }

  const btn = "wordsmith-btn";
  const raceTotal = raceWords.length;
  const progressBar = (done: number, color: string) => (
    <div style={{ height: 10, borderRadius: 5, background: "#1a120b", border: "1px solid #8b6f47", overflow: "hidden" }}>
      <div style={{ height: "100%", width: `${raceTotal ? Math.round((done / raceTotal) * 100) : 0}%`, background: color, transition: "width .2s" }} />
    </div>
  );

  return (
    <div className="overlay" onClick={handleClose} style={{ zIndex: 70 }}>
      <style>{`.wordsmith-btn{background:linear-gradient(180deg,#6b4a2f,#3e2a1a);border:1px solid #8b6f47;color:#fff;padding:12px;font-size:16px;border-radius:8px;cursor:pointer;transition:transform .1s,filter .15s}.wordsmith-btn:hover{filter:brightness(1.2);transform:translateY(-1px)}.wordsmith-btn:active{transform:translateY(1px)}.wordsmith-btn:disabled{opacity:.45;cursor:not-allowed;transform:none}`}</style>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, background: "#2b1f14", border: "2px solid #8b6f47", color: "#fff", fontFamily: "Georgia, serif" }}>
        <div className="modal-head" style={{ justifyContent: "center", position: "relative" }}><h3 style={{ margin: 0, textAlign: "center" }}>⚔️ Wordsmith ⚔️</h3><button className="mini-btn" onClick={onClose} style={{ position: "absolute", right: 8, top: 8 }}>✕</button></div>
        <div className="modal-body" style={{ textAlign: "center" }}>
          {notice && <p role="status" style={{ color: "#fbbf24", fontSize: 14, margin: "0 0 12px" }}>{notice}</p>}

          {mode === "menu" && (
            awaitingAcceptedStart || (acceptedTournamentId && tourneyId !== acceptedTournamentId) ? (
              <p style={{ color: "#d4b896", fontSize: 16 }}>{awaitingAcceptedStart ? "Starting your duel…" : "Starting your tournament…"}</p>
            ) : (
              <>
                <p style={{ color: "#d4b896", marginBottom: 16, fontSize: 20, fontWeight: 700 }}>CHOOSE A MODE</p>
                <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
                  <button className={btn} style={{ width: "100%" }} onClick={() => { setNotice(null); setMode("difficulty"); }}>SOLO (FARM EXP)</button>
                  <button className={btn} style={{ width: "100%" }} onClick={() => { setNotice(null); setMode("duelList"); }}>DUEL (REQUEST)</button>
                  <button className={btn} style={{ width: "100%" }} onClick={() => { setNotice(null); setMode("tournSetup"); }}>🏆 TOURNAMENT</button>
                </div>
                {!wsOpen && <p style={{ color: "#f87171", fontSize: 13, marginTop: 10 }}>Reconnecting… duels need a live connection.</p>}
              </>
            )
          )}

          {mode === "tournSetup" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>🏆 HOST A TOURNAMENT</p>
              <p style={{ color: "#d4b896", fontSize: 14, margin: "0 0 10px" }}>Posts a joinable card in the current channel. Everyone pays the entry fee — winner takes the whole pot. You have <b style={{ color: "#fff" }}>{me.exp} EXP</b>.</p>
              <label style={{ color: "#d4b896", fontSize: 14, display: "block", textAlign: "left", marginBottom: 4 }} htmlFor="tourney-fee">Entry fee (EXP)</label>
              <input id="tourney-fee" type="number" min={1} max={Math.min(500, me.exp)} step={1} value={tourneyFee}
                onChange={(e) => setTourneyFee(e.target.value === "" ? 0 : Number(e.target.value))}
                style={{ width: "100%", padding: 10, marginBottom: 12, color: "#fff", background: "#1a120b", border: "1px solid #8b6f47", borderRadius: 8, fontSize: 16 }} />
              <p style={{ color: "#d4b896", fontSize: 14, textAlign: "left", margin: "0 0 6px" }}>Difficulty — everyone races the same words</p>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                {DIFFS.map((d) => (
                  <button key={d.id} className={btn} onClick={() => setDuelDifficulty(d.id)}
                    style={{ flex: 1, fontSize: 14, padding: "10px 6px", outline: duelDifficulty === d.id ? "2px solid #fbbf24" : "none" }}>
                    {d.label}<br /><span style={{ fontSize: 11, color: "#d4b896" }}>{d.hint}</span>
                  </button>
                ))}
              </div>
              <p style={{ color: "#d4b896", fontSize: 13, margin: "0 0 12px" }}>Players have 60s to join. Race starts automatically — or hit START NOW once at least 2 players are in.</p>
              {!wsOpen && <p role="alert" style={{ color: "#f87171", fontSize: 14, margin: "0 0 10px" }}>Not connected — can't host right now.</p>}
              <div style={{ display: "flex", gap: 8 }}>
                <button className={btn} style={{ flex: 1 }} onClick={() => setMode("menu")}>BACK</button>
                <button className={btn} style={{ flex: 1 }} disabled={tourneyCreating || !wsOpen} onClick={() => void createTournament()}>{tourneyCreating ? "POSTING…" : "HOST TOURNAMENT"}</button>
              </div>
            </>
          )}

          {mode === "tournLobby" && tourneyId && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>🏆 TOURNAMENT LOBBY</p>
              <p style={{ color: "#d4b896", fontSize: 15, margin: "0 0 6px" }}>{tourneyFee} EXP entry · {DIFFS.find((d) => d.id === duelDifficulty)?.label} · pot <b style={{ color: "#fff" }}>{tourneyLobby ? tourneyLobby.pot : tourneyFee} EXP</b></p>
              <p style={{ color: "#d4b896", fontSize: 15, margin: "0 0 10px" }}>
                {tourneyLobby?.joinEndsAt ? <>Registration closes in <b style={{ color: "#fff" }}>{Math.max(0, Math.ceil((tourneyLobby.joinEndsAt - lobbyNow) / 1000))}s</b></> : "Waiting for players…"}
              </p>
              <div style={{ textAlign: "left", marginBottom: 12 }}>
                {(tourneyLobby?.entrants ?? []).map((e: any) => (
                  <div key={e.userId} style={{ color: "#fff", fontSize: 15, margin: "3px 0" }}>👤 {e.username}{e.userId === me.id ? " (you)" : ""}</div>
                ))}
                {(tourneyLobby?.entrants ?? []).length === 0 && <p style={{ color: "#d4b896", textAlign: "center" }}>Just you so far…</p>}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className={btn} style={{ flex: 1 }} disabled={(tourneyLobby?.entrants ?? []).length < 2} onClick={() => sendWS({ type: "tournament_start_now", tournamentId: tourneyId })}>START NOW</button>
                <button className={btn} style={{ flex: 1 }} disabled={(tourneyLobby?.entrants ?? []).length > 1} onClick={() => sendWS({ type: "tournament_cancel", tournamentId: tourneyId })}>CANCEL</button>
                <button className={btn} style={{ flex: 1 }} onClick={() => { setMode("menu"); }}>BACK</button>
              </div>
              <p style={{ color: "#d4b896", fontSize: 12, marginTop: 10 }}>Going back keeps your entry — the race opens automatically when it starts.</p>
            </>
          )}

          {mode === "difficulty" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 16, fontSize: 20, fontWeight: 700 }}>CHOOSE DIFFICULTY</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
                <button className={btn} style={{ width: "100%" }} onClick={() => startSolo("easy")}>EASY (10S)</button>
                <button className={btn} style={{ width: "100%" }} onClick={() => startSolo("hard")}>HARD (20S)</button>
                <button className={btn} style={{ width: "100%" }} onClick={() => startSolo("calamity")}>CALAMITY (30S)</button>
              </div>
              <div style={{ marginTop: 12 }}><button className={btn} style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button></div>
            </>
          )}

          {mode === "solo" && (
            <>
              <div style={{ fontSize: 24, color: "var(--muted)", marginBottom: 8 }}>Time: {time}s · Score: {score}</div>
              <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 16, color: "#fff" }}>{word}</div>
              <form onSubmit={submitSolo}>
                <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)}
                  placeholder="type the word" style={{ width: "100%", padding: 10, fontSize: 16, borderRadius: 8, color: "#fff", background: "#1a120b", border: `2px solid ${feedback === "ok" ? "#4ade80" : feedback === "bad" ? "#f87171" : "#8b6f47"}` }} disabled={!running} />
              </form>
            </>
          )}

          {mode === "result" && (
            <>
              <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>FINISHED!</div>
              <div style={{ fontSize: 16, marginBottom: 4 }}>Score: {score}</div>
              <div style={{ fontSize: 16, marginBottom: 12 }}>EXP Gained: +{expFor(difficulty, score)}</div>
              <button className={btn} style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button>
            </>
          )}

          {mode === "duelList" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>CHOOSE OPPONENT</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflow: "auto", textAlign: "left" }}>
                {usersLoading && <p style={{ color: "#d4b896", textAlign: "center" }}>Loading members…</p>}
                {!usersLoading && users.filter((u) => !u.isMe).length === 0 && <p style={{ color: "#d4b896", textAlign: "center" }}>No other members yet.</p>}
                {users.filter((u) => !u.isMe).map((u) => (
                  <button key={u.id} className={btn} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}
                    disabled={!u.online} onClick={() => { setOpponent(u); setNotice(null); setMode("wager"); }}>
                    <span>{u.username}</span>
                    <span style={{ fontSize: 13, color: "#d4b896" }}>{u.online ? `${u.exp} EXP · Lv ${u.level}` : "offline"}</span>
                  </button>
                ))}
              </div>
              <p style={{ color: "#d4b896", fontSize: 13, marginTop: 10 }}>Only online members can receive a duel invite.</p>
              <div style={{ marginTop: 12 }}><button className={btn} style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button></div>
            </>
          )}

          {mode === "wager" && opponent && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>DUEL VS {opponent.username.toUpperCase()}</p>
              <p style={{ color: "#d4b896", fontSize: 14, margin: "0 0 10px" }}>You have <b style={{ color: "#fff" }}>{myExp} EXP</b> · {opponent.username} has <b style={{ color: "#fff" }}>{opponent.exp} EXP</b></p>
              <label style={{ color: "#d4b896", fontSize: 14, display: "block", textAlign: "left", marginBottom: 4 }} htmlFor="duel-wager">Wager (EXP) — winner takes the pot</label>
              <input id="duel-wager" type="number" min={1} max={Math.min(500, myExp)} step={1} value={wager}
                onChange={(e) => setWager(e.target.value === "" ? 0 : Number(e.target.value))}
                style={{ width: "100%", padding: 10, marginBottom: 12, color: "#fff", background: "#1a120b", border: "1px solid #8b6f47", borderRadius: 8, fontSize: 16 }} />
              <p style={{ color: "#d4b896", fontSize: 14, textAlign: "left", margin: "0 0 6px" }}>Difficulty — first to finish all words wins</p>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                {DIFFS.map((d) => (
                  <button key={d.id} className={btn} onClick={() => setDuelDifficulty(d.id)}
                    style={{ flex: 1, fontSize: 14, padding: "10px 6px", outline: duelDifficulty === d.id ? "2px solid #fbbf24" : "none" }}>
                    {d.label}<br /><span style={{ fontSize: 11, color: "#d4b896" }}>{d.hint}</span>
                  </button>
                ))}
              </div>
              {wagerError && <p role="alert" style={{ color: "#f87171", fontSize: 14, margin: "0 0 10px" }}>{wagerError}</p>}
              {!wsOpen && <p role="alert" style={{ color: "#f87171", fontSize: 14, margin: "0 0 10px" }}>Not connected — can't send invites right now.</p>}
              <div style={{ display: "flex", gap: 8 }}>
                <button className={btn} style={{ flex: 1 }} onClick={() => setMode("duelList")}>BACK</button>
                <button className={btn} style={{ flex: 1 }} disabled={!!wagerError || !wsOpen} onClick={sendInvite}>SEND DUEL</button>
              </div>
            </>
          )}

          {mode === "waiting" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>WAITING FOR {opponent?.username?.toUpperCase() ?? "OPPONENT"}</p>
              <p style={{ color: "#d4b896", fontSize: 15, margin: "0 0 6px" }}>Wager <b style={{ color: "#fff" }}>{wagerNum} EXP</b> · {DIFFS.find((d) => d.id === duelDifficulty)?.label}</p>
              <p style={{ color: "#d4b896", fontSize: 15, margin: "0 0 16px" }}>Invite expires in <b style={{ color: "#fff" }}>{secondsLeft}s</b> — no EXP leaves your account until they accept.</p>
              <button className={btn} style={{ width: "100%" }} onClick={cancelInvite}>CANCEL INVITE</button>
            </>
          )}

          {mode === "race" && (
            <>
              <div style={{ fontSize: 20, color: "#d4b896", marginBottom: 6 }}>⏱ {fmtElapsed(elapsedMs)}</div>
              <div style={{ textAlign: "left", marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#d4b896", marginBottom: 3 }}>
                  <span>You</span><span>{raceIndex}/{raceTotal}</span>
                </div>
                {progressBar(raceIndex, "#4ade80")}
                {isTourney ? (
                  Object.entries(tourneyStandings)
                    .filter(([uid]) => uid !== me.id)
                    .sort((a, b) => b[1].completed - a[1].completed)
                    .map(([uid, st]) => (
                      <div key={uid}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#d4b896", margin: "8px 0 3px" }}>
                          <span>{st.username}</span><span>{st.completed}/{raceTotal}</span>
                        </div>
                        {progressBar(st.completed, "#f87171")}
                      </div>
                    ))
                ) : (<>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#d4b896", margin: "8px 0 3px" }}>
                    <span>{opponentName}</span><span>{opponentCompleted}/{raceTotal}</span>
                  </div>
                  {progressBar(opponentCompleted, "#f87171")}
                </>)}
              </div>
              <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 6, color: "#fff" }}>{raceWords[raceIndex] ?? "—"}</div>
              <div style={{ fontSize: 13, color: "#d4b896", marginBottom: 12 }}>{raceWords.slice(raceIndex + 1, raceIndex + 6).join(" · ")}</div>
              {awaitingResult
                ? <p style={{ color: "#fbbf24", fontSize: 15 }}>All words done — settling with the server…</p>
                : (
                  <form onSubmit={submitRace}>
                    <input ref={raceInputRef} value={raceInput} onChange={(e) => setRaceInput(e.target.value)}
                      placeholder="type the word" autoFocus
                      style={{ width: "100%", padding: 10, fontSize: 16, borderRadius: 8, color: "#fff", background: "#1a120b", border: `2px solid ${raceFeedback === "ok" ? "#4ade80" : raceFeedback === "bad" ? "#f87171" : "#8b6f47"}` }} />
                  </form>
                )}
              <div style={{ marginTop: 12 }}>
                <button className={btn} style={{ width: "100%" }} disabled={awaitingResult} onClick={forfeitRace}>GIVE UP (-{wagerNum} EXP)</button>
              </div>
            </>
          )}

          {mode === "duelResult" && duelResult && (
            <>
              <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 10 }}>
                {duelResult.outcome === "win" ? "🏆 VICTORY!" : duelResult.outcome === "lose" ? "DEFEAT" : "DRAW"}
              </div>
              {duelResult.outcome === "draw" ? (
                <p style={{ color: "#d4b896", fontSize: 16, margin: "0 0 16px" }}>{isTourney ? "The tournament timed out — entry fees were refunded." : "The duel timed out — both wagers were refunded."} <b style={{ color: "#fff" }}>±0 EXP</b></p>
              ) : (
                <>
                  <p style={{ color: "#d4b896", fontSize: 16, margin: "0 0 6px" }}>{duelResult.winnerUsername} wins the {isTourney ? "tournament" : "duel"}{duelResult.reason === "forfeit" || duelResult.reason === "last-standing" ? " by forfeit" : ""}.</p>
                  {duelResult.outcome === "win" && <p style={{ color: "#4ade80", fontSize: 18, fontWeight: 700, margin: "0 0 6px" }}>+{duelResult.wager} EXP</p>}
                  {duelResult.outcome === "lose" && <p style={{ color: "#f87171", fontSize: 18, fontWeight: 700, margin: "0 0 6px" }}>-{duelResult.lossAmount ?? duelResult.wager} EXP</p>}
                  {typeof duelResult.myTimeMs === "number" && duelResult.myTimeMs >= 0 && duelResult.outcome === "win" && (
                    <p style={{ color: "#d4b896", fontSize: 14, margin: "0 0 16px" }}>You finished in {fmtElapsed(duelResult.myTimeMs)}</p>
                  )}
                </>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                {!isTourney && <button className={btn} style={{ flex: 1 }} onClick={() => { resetPending(); setNotice(null); setMode("duelList"); }}>DUEL AGAIN</button>}
                {isTourney ? (
                  <button className={btn} style={{ flex: 1 }} onClick={() => { resetPending(); resetTourney(); onClose(); }}>EXIT</button>
                ) : (
                  <button className={btn} style={{ flex: 1 }} onClick={() => { resetPending(); resetTourney(); setMode("menu"); }}>BACK</button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
