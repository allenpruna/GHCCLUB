import { useState, useEffect, useRef } from "react";

const WORDS = ["speed", "focus", "react", "kilo", "class", "typing", "rapid", "arena"];

export default function TypingGame({ onClose }: { onClose: () => void }) {
  const [word, setWord] = useState("");
  const [input, setInput] = useState("");
  const [score, setScore] = useState(0);
  const [time, setTime] = useState(30);
  const [running, setRunning] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setWord(WORDS[Math.floor(Math.random() * WORDS.length)]);
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setTime((v) => {
        if (v <= 1) { setRunning(false); return 0; }
        return v - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [running]);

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
          <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 8 }}>Time: {time}s · Score: {score}</div>
          <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 16 }}>{word}</div>
          <form onSubmit={submit}>
            <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)}
              placeholder="type the word" style={{ width: "100%", padding: 10, fontSize: 16, borderRadius: 8 }} disabled={!running} />
          </form>
          {!running && <div style={{ marginTop: 12, fontWeight: 700 }}>Finished! Score {score}</div>}
        </div>
      </div>
    </div>
  );
}
