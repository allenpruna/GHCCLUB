import { useState, useEffect, useRef } from "react";

const WORDS = ["speed", "focus", "react", "kilo", "class", "typing", "rapid", "arena"];

export default function TypingGame({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"menu" | "solo" | "duel">("menu");
  const [word, setWord] = useState("");
  const [input, setInput] = useState("");
  const [score, setScore] = useState(0);
  const [time, setTime] = useState(30);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function startSolo() {
    setMode("solo");
    setScore(0);
    setTime(30);
    setRunning(true);
    setWord(WORDS[Math.floor(Math.random() * WORDS.length)]);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (mode !== "solo" || !running) return;
    const t = setInterval(() => {
      setTime((v) => {
        if (v <= 1) { setRunning(false); return 0; }
        return v - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [mode, running]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (input.trim().toLowerCase() === word) {
      setScore((s) => s + 1);
      setWord(WORDS[Math.floor(Math.random() * WORDS.length)]);
    }
    setInput("");
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="modal-head"><h3>Typing Duel</h3><button className="mini-btn" onClick={onClose}>✕</button></div>
        <div className="modal-body" style={{ textAlign: "center" }}>
          {mode === "menu" && (
            <>
              <p style={{ color: "var(--muted)", marginBottom: 16 }}>Choose a mode</p>
              <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
                <button className="mini-btn" onClick={startSolo}>Solo (farm EXP)</button>
                <button className="mini-btn" onClick={() => setMode("duel")}>Duel (request)</button>
              </div>
            </>
          )}
          {mode === "duel" && (
            <>
              <p style={{ color: "var(--muted)" }}>Duel requests coming soon.</p>
              <button className="mini-btn" onClick={() => setMode("menu")}>Back</button>
            </>
          )}
          {mode === "solo" && (
            <>
              <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 8 }}>Time: {time}s · Score: {score}</div>
              <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 16 }}>{word}</div>
              <form onSubmit={submit}>
                <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)}
                  placeholder="type the word" style={{ width: "100%", padding: 10, fontSize: 16, borderRadius: 8 }} disabled={!running} />
              </form>
              {!running && <div style={{ marginTop: 12, fontWeight: 700 }}>Finished! Score {score}<br /><button className="mini-btn" onClick={() => setMode("menu")}>Back</button></div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
