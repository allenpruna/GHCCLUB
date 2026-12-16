import { useState, useEffect, useRef } from "react";
import { api } from "../lib/api";

const COLORS = [
  { id: "red", name: "Red", hex: "#FF4444" },
  { id: "blue", name: "Blue", hex: "#4488FF" },
  { id: "green", name: "Green", hex: "#44FF88" },
  { id: "yellow", name: "Yellow", hex: "#FFDD44" },
  { id: "purple", name: "Purple", hex: "#AA44FF" },
  { id: "orange", name: "Orange", hex: "#FF8844" },
] as const;

type ColorId = (typeof COLORS)[number]["id"];

export interface ColorGameSignal { nonce: number; type: string; gameId?: string | null; [key: string]: any }

interface Props {
  me: { id: string; username: string; exp: number; level?: number };
  sendWS: (m: any) => void;
  wsOpen: boolean;
  colorGameSignal: ColorGameSignal | null;
  acceptedGameId: string | null;
  channelId?: string;
  onExpChange?: (exp: number, level: number) => void;
  onClose: () => void;
}

type Mode = "menu" | "betting" | "spinning" | "result";

export default function ColorGame({ me, sendWS, wsOpen, colorGameSignal, acceptedGameId, channelId, onExpChange, onClose }: Props) {
  const [mode, setMode] = useState<Mode>("menu");
  const [bets, setBets] = useState<Record<ColorId, number>>({
    red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0,
  });
  const [timeLeft, setTimeLeft] = useState(20);
  const [diceResults, setDiceResults] = useState<(ColorId | null)[]>([null, null, null]);
  const [spinningIndex, setSpinningIndex] = useState(-1);
  const [gameId, setGameId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<{ matches: number; winnings: number; totalBet: number } | null>(null);

  const betInputRefs = useRef<Record<ColorId, HTMLInputElement | null>>({
    red: null, blue: null, green: null, yellow: null, purple: null, orange: null,
  });
  const handledNonceRef = useRef<number>(0);
  const gameIdRef = useRef<string | null>(null);
  const bettingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const modeRef = useRef<Mode>("menu");
  modeRef.current = mode;
  gameIdRef.current = gameId;
  const onExpChangeRef = useRef(onExpChange); onExpChangeRef.current = onExpChange;

  const totalBet = Object.values(bets).reduce((a, b) => a + b, 0);
  const canBet = totalBet > 0 && totalBet <= me.exp;

  useEffect(() => {
    if (!colorGameSignal || colorGameSignal.nonce === handledNonceRef.current) return;
    handledNonceRef.current = colorGameSignal.nonce;
    const s = colorGameSignal;
    const sid = s.gameId ?? null;
    const mine = !!sid && (sid === gameIdRef.current || sid === acceptedGameId);
    switch (s.type) {
      case "color_game_created": {
        if (s.gameId) {
          setGameId(s.gameId); gameIdRef.current = s.gameId;
          setTimeLeft(s.timeLeft ?? 20);
          setMode("betting");
        }
        break;
      }
      case "color_game_bet_accepted": {
        if (s.color && typeof s.amount === "number") {
          setBets(prev => ({ ...prev, [s.color]: s.amount }));
        }
        break;
      }
      case "color_game_start": {
        if (!mine) break;
        setMode("spinning");
        setDiceResults([null, null, null]);
        setResult(null);
        break;
      }
      case "color_game_dice": {
        if (!mine) break;
        if (typeof s.index === "number" && s.color) {
          setDiceResults(prev => {
            const next = [...prev];
            next[s.index!] = s.color as ColorId;
            return next;
          });
        }
        break;
      }
      case "color_game_finish": {
        if (!mine) break;
        setMode("result");
        setResult({ matches: s.matches ?? 0, winnings: s.winnings ?? 0, totalBet: s.totalBet ?? 0 });
        if (typeof s.exp === "number" && typeof s.level === "number") {
          onExpChangeRef.current?.(s.exp, s.level);
        }
        break;
      }
      case "color_game_error": {
        if (s.error) {
          const relevant = !sid || sid === gameIdRef.current || sid === acceptedGameId;
          if (modeRef.current === "betting" && relevant) setNotice(s.error);
        }
        break;
      }
    }
  }, [colorGameSignal, acceptedGameId, me.id]);

  useEffect(() => {
    if (mode !== "betting") return;
    const tick = () => setTimeLeft(v => {
      if (v <= 1) return 0;
      return v - 1;
    });
    bettingTimerRef.current = setInterval(tick, 1000);
    return () => { if (bettingTimerRef.current) clearInterval(bettingTimerRef.current); };
  }, [mode]);

  useEffect(() => {
    if (mode === "spinning" && spinningIndex < 2) {
      const delay = spinningIndex === -1 ? 500 : 800;
      const t = setTimeout(() => {
        setSpinningIndex(i => i + 1);
      }, delay);
      return () => clearTimeout(t);
    }
    if (mode === "spinning" && spinningIndex === 2) {
      const t = setTimeout(() => {
        sendWS({ type: "color_game_finish", gameId });
      }, 1000);
      return () => clearTimeout(t);
    }
  }, [mode, spinningIndex, gameId, sendWS]);

  function createGame() {
    setNotice(null);
    setBets({ red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0 });
    setDiceResults([null, null, null]);
    setSpinningIndex(-1);
    setResult(null);
    sendWS({ type: "color_game_create", channelId });
  }

  function placeBet(color: ColorId, amount: number) {
    const num = Math.floor(amount);
    if (!Number.isInteger(num) || num < 1) return;
    if (num > me.exp) { setNotice(`You only have ${me.exp} EXP`); return; }
    const newTotal = totalBet - bets[color] + num;
    if (newTotal > me.exp) { setNotice(`Total bet cannot exceed ${me.exp} EXP`); return; }
    sendWS({ type: "color_game_bet", gameId, color, amount: num });
  }

  function handleBetInput(color: ColorId, e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value === "" ? 0 : Number(e.target.value);
    if (val < 0) return;
    setBets(prev => ({ ...prev, [color]: val }));
  }

  function handleClose() {
    if (modeRef.current === "betting" && gameIdRef.current) {
      sendWS({ type: "color_game_cancel", gameId: gameIdRef.current });
    }
    onClose();
  }

  const getMultiplier = (matches: number) => {
    if (matches === 1) return 2;
    if (matches === 2) return 3;
    if (matches === 3) return 4;
    return 0;
  };

  const btn = "color-btn";

  return (
    <div className="overlay" onClick={handleClose} style={{ zIndex: 70 }}>
      <style>{`
        .color-btn{background:linear-gradient(180deg,#6b4a2f,#3e2a1a);border:1px solid #8b6f47;color:#fff;padding:12px;font-size:16px;border-radius:8px;cursor:pointer;transition:transform .1s,filter .15s}
        .color-btn:hover{filter:brightness(1.2);transform:translateY(-1px)}
        .color-btn:active{transform:translateY(1px)}
        .color-btn:disabled{opacity:.45;cursor:not-allowed;transform:none}
        .color-swatch{width:48px;height:48px;border-radius:8px;border:2px solid #8b6f47;display:inline-block;vertical-align:middle}
        .dice-face{width:60px;height:60px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:#fff;text-shadow:0 2px 4px rgba(0,0,0,.5);box-shadow:inset 0 -4px 8px rgba(0,0,0,.3),0 4px 12px rgba(0,0,0,.4);transition:transform .3s ease-out}
        .dice-face.spinning{animation:diceSpin .6s ease-out}
        @keyframes diceSpin{0%{transform:rotateX(0) rotateY(0)}25%{transform:rotateX(180deg) rotateY(90deg)}50%{transform:rotateX(360deg) rotateY(180deg)}75%{transform:rotateX(540deg) rotateY(270deg)}100%{transform:rotateX(720deg) rotateY(360deg)}}
        .color-input{width:100%;padding:8px;font-size:16px;border-radius:6px;color:#fff;background:#1a120b;border:1px solid #8b6f47;text-align:center}
        .color-input:focus{outline:none;border-color:#fbbf24;box-shadow:0 0 0 2px rgba(251,191,36,.2)}
        .bet-row{display:flex;align-items:center;gap:10px;padding:8px 0}
        .bet-color{width:40px;height:40px;border-radius:6px;border:2px solid #8b6f47;flex:none}
        .timer-bar{height:8px;background:#1a120b;border:1px solid #8b6f47;border-radius:999px;overflow:hidden}
        .timer-fill{height:100%;background:linear-gradient(90deg,#fbbf24,#f59e0b);transition:width 1s linear}
      `}</style>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480, background: "#2b1f14", border: "2px solid #8b6f47", color: "#fff", fontFamily: "Georgia, serif" }}>
        <div className="modal-head" style={{ justifyContent: "center", position: "relative" }}><h3 style={{ margin: 0, textAlign: "center" }}>🎨 Color Game 🎨</h3><button className="mini-btn" onClick={onClose} style={{ position: "absolute", right: 8, top: 8 }}>✕</button></div>
        <div className="modal-body" style={{ textAlign: "center" }}>
          {notice && <p role="status" style={{ color: "#f87171", fontSize: 14, margin: "0 0 12px" }}>{notice}</p>}

          {mode === "menu" && (
            <>
              <p style={{ color: "#d4b896", marginBottom: 16, fontSize: 18, fontWeight: 700 }}>PLACE YOUR BETS</p>
              <p style={{ color: "#d4b896", fontSize: 14, marginBottom: 16 }}>
                Bet on colors. 3 dice will roll. Match your color to win!
              </p>
              <p style={{ color: "#d4b896", fontSize: 13, marginBottom: 20 }}>
                1 match = 2× bet · 2 matches = 3× bet · 3 matches = 4× bet
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 20 }}>
                {COLORS.map(c => (
                  <button key={c.id} className={btn} style={{ width: "100%", padding: 16, display: "flex", flexDirection: "column", gap: 8 }} onClick={createGame}>
                    <span className="color-swatch" style={{ background: c.hex }} />
                    <span style={{ fontSize: 16, fontWeight: 600, textTransform: "capitalize" }}>{c.name}</span>
                  </button>
                ))}
              </div>
              <p style={{ color: "#d4b896", fontSize: 13 }}>You have <b style={{ color: "#fff" }}>{me.exp} EXP</b></p>
              {!wsOpen && <p role="alert" style={{ color: "#f87171", fontSize: 14, margin: "10px 0" }}>Not connected — can't play right now.</p>}
            </>
          )}

          {mode === "betting" && (
            <>
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", color: "#d4b896", fontSize: 14, marginBottom: 6 }}>
                  <span>Time Left</span><span>{timeLeft}s</span>
                </div>
                <div className="timer-bar"><div className="timer-fill" style={{ width: `${(timeLeft / 20) * 100}%` }} /></div>
              </div>
              <p style={{ color: "#d4b896", fontSize: 14, marginBottom: 12 }}>
                Total Bet: <b style={{ color: "#fff" }}>{totalBet} EXP</b> / {me.exp} EXP
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16, textAlign: "left" }}>
                {COLORS.map(c => (
                  <div key={c.id} className="bet-row">
                    <span className="bet-color" style={{ background: c.hex }} />
                    <span style={{ flex: 1, textAlign: "left", fontWeight: 600, textTransform: "capitalize", color: "#fff" }}>{c.name}</span>
                    <input ref={el => { betInputRefs.current[c.id] = el; }} className="color-input" type="number" min="0" max={me.exp} step="1" value={bets[c.id] || ""} onChange={e => handleBetInput(c.id, e)} placeholder="0" style={{ width: 80 }} />
                    <button className={btn} style={{ padding: "8px 12px", fontSize: 14 }} disabled={!canBet || (bets[c.id] || 0) >= me.exp} onClick={() => placeBet(c.id, (bets[c.id] || 0) + 10)}>+10</button>
                    <button className={btn} style={{ padding: "8px 12px", fontSize: 14 }} disabled={!canBet || (bets[c.id] || 0) <= 0} onClick={() => placeBet(c.id, Math.max(0, (bets[c.id] || 0) - 10))}>−10</button>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className={btn} style={{ flex: 1 }} onClick={() => { sendWS({ type: "color_game_cancel", gameId }); setMode("menu"); }}>CANCEL</button>
                <button className={btn} style={{ flex: 1 }} disabled={!canBet || !wsOpen} onClick={() => {}}>WAITING FOR ROLL…</button>
              </div>
            </>
          )}

          {mode === "spinning" && (
            <>
              <p style={{ color: "#d4b896", fontSize: 20, fontWeight: 700, marginBottom: 20 }}>ROLLING DICE…</p>
              <div style={{ display: "flex", justifyContent: "center", gap: 16, marginBottom: 24 }}>
                {diceResults.map((color, i) => (
                  <div key={i} style={{ textAlign: "center" }}>
                    <div className={`dice-face ${spinningIndex >= i ? "spinning" : ""}`} style={{ background: color ? COLORS.find(c => c.id === color)?.hex ?? "#555" : "#333", transform: spinningIndex >= i ? "rotateX(720deg) rotateY(360deg)" : "none" }}>
                      {color ? "■" : "?"}
                    </div>
                    <p style={{ color: "#d4b896", fontSize: 12, marginTop: 6 }}>Dice {i + 1}</p>
                  </div>
                ))}
              </div>
              <p style={{ color: "#fbbf24", fontSize: 14 }}>{spinningIndex >= 0 ? `Dice ${spinningIndex + 1} rolling…` : "Starting…"}</p>
            </>
          )}

          {mode === "result" && result && (
            <>
              <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 16, color: result.winnings > 0 ? "#4ade80" : "#f87171" }}>
                {result.winnings > 0 ? "🏆 YOU WIN!" : result.matches > 0 ? "😐 PARTIAL MATCH" : "💀 NO MATCH"}
              </div>
              <div style={{ fontSize: 16, marginBottom: 8 }}>Matches: {result.matches} / 3</div>
              <div style={{ fontSize: 16, marginBottom: 8 }}>Multiplier: ×{getMultiplier(result.matches)}</div>
              <div style={{ fontSize: 16, marginBottom: 12 }}>Total Bet: {result.totalBet} EXP</div>
              {result.winnings > 0 ? (
                <p style={{ color: "#4ade80", fontSize: 20, fontWeight: 700, marginBottom: 16 }}>+{result.winnings} EXP</p>
              ) : (
                <p style={{ color: "#f87171", fontSize: 18, fontWeight: 700, marginBottom: 16 }}>−{result.totalBet} EXP</p>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button className={btn} style={{ flex: 1 }} onClick={() => { setMode("menu"); setResult(null); }}>PLAY AGAIN</button>
                <button className={btn} style={{ flex: 1 }} onClick={() => onClose()}>EXIT</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}