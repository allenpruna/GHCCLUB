import { useState, useEffect, useRef } from "react";
import { api } from "../lib/api";

const EASY = ["speed", "focus", "react", "kilo", "class", "rapid", "arena", "quick"];
const HARD = ["challenge", "keyboard", "accuracy", "velocity", "precision"];
const CALAMITY = ["extraordinary", "achievement", "phenomenal", "unbelievable"];

function wordsFor(d: string) { return d === "easy" ? EASY : d === "hard" ? HARD : CALAMITY; }
function timeFor(d: string) { return d === "easy" ? 10 : d === "hard" ? 20 : 30; }
function expFor(d: string, score: number) { return d === "easy" ? score * 2 : d === "hard" ? score * 5 : score * 10; }

export default function TypingGame({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"menu" | "solo" | "duel" | "difficulty" | "result" | "wager">("menu");
  const [opponent, setOpponent] = useState<any>(null);
  const [wager, setWager] = useState(10);
  const [users, setUsers] = useState<any[]>([]);
  const [difficulty, setDifficulty] = useState("");
  const [word, setWord] = useState("");
  const [input, setInput] = useState("");
  const [score, setScore] = useState(0);
  const [time, setTime] = useState(0);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<"ok" | "bad" | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const awardedRef = useRef(false);
  useEffect(() => {
    if (mode === "duel") {
      api.users().then((r: any) => setUsers(r.users || [])).catch(() => {});
    }
  }, [mode]);
  useEffect(() => {
    if (mode === "result" && !awardedRef.current) {
      awardedRef.current = true;
      api.awardTypingExp(expFor(difficulty, score), `typing:${difficulty}:${Date.now()}`).catch(() => {});
    }
    if (running) awardedRef.current = false;
  }, [mode, running, time, difficulty, score]);

  function startSolo(d: string) {
    setDifficulty(d);
    setMode("solo");
    setScore(0);
    setTime(timeFor(d));
    setRunning(true);
    awardedRef.current = false;
    const w = wordsFor(d);
    setWord(w[Math.floor(Math.random() * w.length)]);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (mode !== "solo" || !running) return;
    const t = setInterval(() => {
      setTime((v) => {
        if (v <= 1) { setRunning(false); setMode("result"); return 0; }
        return v - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [mode, running]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const w = wordsFor(difficulty);
    if (input.trim().toLowerCase() === word) {
      setScore((s) => s + 1);
      const w = wordsFor(difficulty);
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

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, background: "#2b1f14", border: "2px solid #8b6f47", color: "#ffffff", fontFamily: "Georgia, serif" }}>
        <style>{`.wordsmith-btn{background:linear-gradient(180deg,#6b4a2f,#3e2a1a);border:1px solid #8b6f47;color:#f5e6c8;padding:12px;font-size:16px;border-radius:8px;cursor:pointer;transition:transform .1s,filter .15s}.wordsmith-btn:hover{filter:brightness(1.2);transform:translateY(-1px)}.wordsmith-btn:active{transform:translateY(1px)}`}</style>
        <div className="modal-head" style={{ fontFamily: "Georgia, serif", justifyContent: "space-between" }}><h3 style={{ flex: 1, margin: 0, fontFamily: "Georgia, serif" }}>⚔️ Wordsmith ⚔️</h3><button className="mini-btn" onClick={onClose} style={{ marginLeft: "auto" }}>✕</button></div>
        <div className="modal-body" style={{ textAlign: "center", fontFamily: "Georgia, serif" }}>
          {mode === "menu" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 16, fontSize: 20, fontWeight: 700 }}>CHOOSE A MODE</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
                <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => setMode("difficulty")}>SOLO (FARM EXP)</button>
                <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => setMode("duel")}>DUEL (REQUEST)</button>
              </div>
            </>
          )}
          {mode === "difficulty" && (
            <>
              <p style={{ color: "var(--muted)", marginBottom: 16 }}>CHOOSE DIFFICULTY</p>
              <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
                <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => startSolo("easy")}>EASY (10S)</button>
                <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => startSolo("hard")}>HARD (20S)</button>
                <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => startSolo("calamity")}>CALAMITY (30S)</button>
              </div>
              <div style={{ marginTop: 12 }}><button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button></div>
            </>
          )}
          {mode === "wager" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>WAGER VS {opponent?.username}</p>
              <input type="number" value={wager} onChange={(e) => setWager(Number(e.target.value))} style={{ width: "100%", padding: 10, marginBottom: 12, color: "#fff", background: "#1a120b" }} />
              <div style={{ display: "flex", gap: 8 }}>
                <button className="wordsmith-btn" style={{ flex: 1 }} onClick={() => setMode("duel")}>BACK</button>
                <button className="wordsmith-btn" style={{ flex: 1 }} onClick={() => setMode("menu")}>SEND</button>
              </div>
            </>
          )}
            <>
              <p style={{ color: "#d4b896", marginBottom: 12, fontSize: 18, fontWeight: 700 }}>CHOOSE OPPONENT</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 220, overflow: "auto" }}>
                {users.filter((u) => !u.isMe).map((u) => (
                  <button key={u.id} className="wordsmith-btn" style={{ width: "100%" }} onClick={() => { setOpponent(u); setMode("wager"); }}>
                    {u.username}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 12 }}><button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button></div>
            </>
          )}
          {mode === "solo" && (
            <>
              <div style={{ fontSize: 24, color: "var(--muted)", marginBottom: 8 }}>Time: {time}s · Score: {score}</div>
              <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 16, color: "#fff" }}>{word}</div>
              <form onSubmit={submit}>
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
              <button className="wordsmith-btn" style={{ width: "100%" }} onClick={() => setMode("menu")}>BACK</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
