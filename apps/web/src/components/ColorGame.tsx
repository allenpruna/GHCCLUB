import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../lib/api";

const COLORS = [
  { id: "red", name: "Red", hex: "#FF4444", glow: "#FF6666" },
  { id: "blue", name: "Blue", hex: "#4488FF", glow: "#66AAFF" },
  { id: "green", name: "Green", hex: "#44FF88", glow: "#66FF99" },
  { id: "yellow", name: "Yellow", hex: "#FFDD44", glow: "#FFEE66" },
  { id: "purple", name: "Purple", hex: "#AA44FF", glow: "#CC66FF" },
  { id: "orange", name: "Orange", hex: "#FF8844", glow: "#FFAA66" },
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
  isMinimized?: boolean;
  onMinimize?: () => void;
  onMaximize?: () => void;
}

type Phase = "idle" | "betting" | "spinning" | "result";
type BetInputState = null | { color: ColorId; inputValue: string };

interface GameResult {
  matches: number;
  winnings: number;
  totalBet: number;
  diceResults: ColorId[];
}

export default function ColorGame({ me, sendWS, wsOpen, colorGameSignal, acceptedGameId, channelId, onExpChange, onClose, isMinimized = false, onMinimize, onMaximize }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [bets, setBets] = useState<Record<ColorId, number>>({
    red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0,
  });
  const [timeLeft, setTimeLeft] = useState(20);
  const [diceResults, setDiceResults] = useState<(ColorId | null)[]>([null, null, null]);
  const [spinningIndex, setSpinningIndex] = useState(-1);
  const [diceRotation, setDiceRotation] = useState<{x: number, y: number}[]>([{x:0,y:0}, {x:0,y:0}, {x:0,y:0}]);
  const [gameId, setGameId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<GameResult | null>(null);
  const [betInput, setBetInput] = useState<BetInputState>(null);
  const [emptyBetRounds, setEmptyBetRounds] = useState(0);
  const [totalWinnings, setTotalWinnings] = useState(0);
  const [showStartButton, setShowStartButton] = useState(true);

  const handledNonceRef = useRef<number>(0);
  const gameIdRef = useRef<string | null>(null);
  const bettingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const spinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  gameIdRef.current = gameId;
  const onExpChangeRef = useRef(onExpChange); onExpChangeRef.current = onExpChange;
  const emptyBetRoundsRef = useRef(0); emptyBetRoundsRef.current = emptyBetRounds;
  const totalBetRef = useRef(0);
  totalBetRef.current = Object.values(bets).reduce((a, b) => a + b, 0);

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
          setPhase("betting");
          setShowStartButton(false);
          setBets({ red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0 });
          setResult(null);
          setBetInput(null);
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
        setPhase("spinning");
        setDiceResults([null, null, null]);
        setSpinningIndex(0);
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
        const diceResults = s.diceResults as ColorId[] ?? [];
        setPhase("result");
        setResult({ 
          matches: s.matches ?? 0, 
          winnings: s.winnings ?? 0, 
          totalBet: s.totalBet ?? 0,
          diceResults
        });
        setTotalWinnings(prev => prev + (s.winnings ?? 0) - (s.totalBet ?? 0));
        if (typeof s.exp === "number" && typeof s.level === "number") {
          onExpChangeRef.current?.(s.exp, s.level);
        }
        if ((s.totalBet ?? 0) === 0) {
          setEmptyBetRounds(prev => prev + 1);
        } else {
          setEmptyBetRounds(0);
        }
        break;
      }
      case "color_game_new_round": {
        if (!mine) break;
        setPhase("betting");
        setTimeLeft(s.timeLeft ?? 20);
        setBets({ red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0 });
        setDiceResults([null, null, null]);
        setSpinningIndex(-1);
        setResult(null);
        setBetInput(null);
        break;
      }
      case "color_game_auto_stop": {
        if (!mine) break;
        setPhase("idle");
        setShowStartButton(true);
        setGameId(null);
        gameIdRef.current = null;
        setNotice("Game stopped — no bets placed for 2 consecutive rounds.");
        setTimeout(() => setNotice(null), 4000);
        break;
      }
      case "color_game_error": {
        if (s.error) {
          const relevant = !sid || sid === gameIdRef.current || sid === acceptedGameId;
          if (phaseRef.current === "betting" && relevant) setNotice(s.error);
        }
        break;
      }
    }
  }, [colorGameSignal, acceptedGameId, me.id]);

  useEffect(() => {
    if (phase !== "betting") return;
    const tick = () => setTimeLeft(v => {
      if (v <= 1) return 0;
      return v - 1;
    });
    bettingTimerRef.current = setInterval(tick, 1000);
    return () => { if (bettingTimerRef.current) clearInterval(bettingTimerRef.current); };
  }, [phase]);

  useEffect(() => {
    if (phase !== "spinning") return;
    
    const spinDice = (index: number) => {
      const rotations = [
        { x: 720 + Math.random() * 360, y: 360 + Math.random() * 360 },
        { x: 1080 + Math.random() * 360, y: 720 + Math.random() * 360 },
        { x: 1440 + Math.random() * 360, y: 1080 + Math.random() * 360 },
      ];
      
      const startRotation = { x: diceRotation[index].x, y: diceRotation[index].y };
      const endRotation = rotations[index];
      const duration = 800;
      const startTime = Date.now();
      
      const animate = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        
        setDiceRotation(prev => {
          const next = [...prev];
          next[index] = {
            x: startRotation.x + (endRotation.x - startRotation.x) * eased,
            y: startRotation.y + (endRotation.y - startRotation.y) * eased,
          };
          return next;
        });
        
        if (progress < 1) {
          requestAnimationFrame(animate);
        } else {
          if (index < 2) {
            setTimeout(() => spinDice(index + 1), 400);
          } else {
            setTimeout(() => {
              sendWS({ type: "color_game_finish", gameId });
            }, 600);
          }
        }
      };
      animate();
    };

    spinDice(0);
    return () => { if (spinTimerRef.current) clearTimeout(spinTimerRef.current); };
  }, [phase, gameId, sendWS, diceRotation]);

  const totalBet = Object.values(bets).reduce((a, b) => a + b, 0);
  const canBet = totalBet > 0 && totalBet <= me.exp;

  function startGame() {
    setNotice(null);
    setEmptyBetRounds(0);
    setTotalWinnings(0);
    sendWS({ type: "color_game_create", channelId });
  }

  function placeBet(color: ColorId, amount: number) {
    const num = Math.floor(amount);
    if (!Number.isInteger(num) || num < 1) return;
    if (num > me.exp) { setNotice(`You only have ${me.exp} EXP`); return; }
    const newTotal = totalBet - (bets[color] || 0) + num;
    if (newTotal > me.exp) { setNotice(`Total bet cannot exceed ${me.exp} EXP`); return; }
    sendWS({ type: "color_game_bet", gameId, color, amount: num });
    setBetInput(null);
  }

  function openBetInput(color: ColorId) {
    if (phase !== "betting") return;
    setBetInput({ color, inputValue: "" });
  }

  function handleBetInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    if (val && !/^\d*$/.test(val)) return;
    setBetInput(prev => prev ? { ...prev, inputValue: val } : null);
  }

  function submitBetInput() {
    if (!betInput) return;
    const amount = betInput.inputValue === "" ? 0 : Number(betInput.inputValue);
    if (amount > 0) placeBet(betInput.color, amount);
    setBetInput(null);
  }

  function handleMinimize() {
    onMinimize?.();
  }

  function handleMaximize() {
    onMaximize?.();
  }

  function handleClose() {
    if (gameIdRef.current && (phase === "betting" || phase === "spinning")) {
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

  const winColor = result && result.winnings > 0 ? "#00ffc8" : result && result.winnings < 0 ? "#ff3366" : "#ffaa00";
  const winColorDim = result && result.winnings > 0 ? "#00cc99" : result && result.winnings < 0 ? "#cc2244" : "#cc8800";

  const popupStyle: React.CSSProperties = {
    position: "fixed",
    top: 100,
    right: 20,
    width: 340,
    minWidth: 320,
    maxWidth: 380,
    background: "linear-gradient(145deg, #0a0f14, #111820)",
    border: "1px solid #00ffc844",
    borderRadius: 14,
    boxShadow: "0 0 0 1px #00ffc844, 0 8px 32px rgba(0,0,0,0.6), 0 0 40px rgba(0,255,200,0.08), inset 0 1px 0 rgba(0,255,200,0.1)",
    zIndex: 100,
    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
    color: "#e8f4f0",
    overflow: "hidden",
    transition: "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s",
    backdropFilter: "blur(20px)",
    transform: isMinimized ? "translateX(calc(100% - 48px))" : "none",
    opacity: isMinimized ? 0.9 : 1,
  };

  if (isMinimized) {
    return (
      <div style={popupStyle} onClick={handleMaximize}>
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "12px 16px",
          background: "linear-gradient(90deg, rgba(0,255,200,0.1), transparent)",
          borderBottom: "1px solid #00ffc844",
          cursor: "pointer",
        }}>
          <div style={{
            display: "flex", alignItems: "center", gap: 8,
            fontSize: 13, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em",
            color: "#00ffc8", textShadow: "0 0 8px #00ffc8",
          }}>
            <span style={{
              width: 8, height: 8, borderRadius: 2,
              background: "#00ffc8", boxShadow: "0 0 12px #00ffc8",
              animation: "pulse 2s ease-in-out infinite",
            }} />
            Color Game
          </div>
          <div style={{display: "flex", gap: 6}}>
            <button style={{
              width: 28, height: 28, borderRadius: 8,
              border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
              color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 14, cursor: "pointer",
            }} onClick={(e)=>{e.stopPropagation();handleClose()}}>✕</button>
          </div>
        </div>
        <style>{`
          @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
        `}</style>
      </div>
    );
  }

  return (
    <div style={popupStyle}>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "12px 16px",
        background: "linear-gradient(90deg, rgba(0,255,200,0.1), transparent)",
        borderBottom: "1px solid #00ffc844",
        cursor: "grab",
      }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          fontSize: 13, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em",
          color: "#00ffc8", textShadow: "0 0 8px #00ffc8",
        }}>
          <span style={{
            width: 8, height: 8, borderRadius: 2,
            background: "#00ffc8", boxShadow: "0 0 12px #00ffc8",
            animation: "pulse 2s ease-in-out infinite",
          }} />
          Color Game
        </div>
        <div style={{display: "flex", gap: 16, fontSize: 11, color: "#6a8a82"}}>
          {gameId && <span style={{display:"flex",alignItems:"center",gap:4}}>Round <span style={{color:"#00ffc8",fontWeight:600}}>{emptyBetRoundsRef.current < 2 ? "Active" : "Ended"}</span></span>}
          <span style={{display:"flex",alignItems:"center",gap:4}}>Balance <span style={{color:"#00ffc8",fontWeight:600}}>{me.exp.toLocaleString()}</span> EXP</span>
          {totalWinnings !== 0 && <span style={{display:"flex",alignItems:"center",gap:4}}>Session <span style={{color:totalWinnings>=0?"#00ffc8":"#ff3366",fontWeight:600}}>{totalWinnings>=0?"+":""}{totalWinnings.toLocaleString()}</span> EXP</span>}
        </div>
        <div style={{display: "flex", gap: 6}}>
          <button style={{
            width: 28, height: 28, borderRadius: 8,
            border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
            color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 14, cursor: "pointer",
          }} onClick={handleMinimize} title="Minimize">−</button>
          <button style={{
            width: 28, height: 28, borderRadius: 8,
            border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
            color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 14, cursor: "pointer",
          }} onClick={handleClose} title="Close">✕</button>
        </div>
      </div>
      <div style={{padding: 16, maxHeight: 500, overflowY: "auto"}}>
        {notice && <div style={{
          padding: "10px 12px", marginBottom: 12, borderRadius: 8, fontSize: 12, textAlign: "center",
          background: notice.startsWith("Game stopped") ? "rgba(255,170,0,0.15)" : notice.startsWith("You") ? "rgba(255,51,102,0.15)" : "rgba(0,255,200,0.1)",
          border: `1px solid ${notice.startsWith("Game stopped") ? "#ffaa00" : notice.startsWith("You") ? "#ff3366" : "#00ffc8"}`,
          color: notice.startsWith("Game stopped") ? "#ffaa00" : notice.startsWith("You") ? "#ff3366" : "#00ffc8",
        }}>{notice}</div>}
        
        {phase === "idle" && showStartButton && (
          <div style={{
            display: "flex", flexDirection: "column", alignItems: "center", gap: 16,
            textAlign: "center", padding: "24px 16px",
          }}>
            <div style={{
              width: 80, height: 80, borderRadius: 20,
              background: "linear-gradient(135deg, rgba(0,255,200,0.15), rgba(0,200,255,0.1))",
              border: "1px solid #00ffc844",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 36, animation: "float 3s ease-in-out infinite",
            }}>🎲</div>
            <h3 style={{margin:0,fontSize:18,fontWeight:600,background:"linear-gradient(90deg,#00ffc8,#00ccff)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",backgroundClip:"text"}}>Color Game</h3>
            <p style={{margin:0,fontSize:12,color:"#6a8a82",lineHeight:1.5,maxWidth:280}}>Bet on colors. 3 dice roll. Match your color to win.<br/><span style={{color:"#00ffc8"}}>1× = 2× · 2× = 3× · 3× = 4×</span></p>
            <button style={{
              marginTop: 8, padding: "14px 32px", fontSize: 14, fontWeight: 600,
              textTransform: "uppercase", letterSpacing: "0.15em", color: "#0a0f14",
              background: "linear-gradient(90deg,#00ffc8,#00ccff)", border: "none",
              borderRadius: 10, cursor: "pointer", transition: "all 0.2s",
              boxShadow: "0 4px 20px rgba(0,255,200,0.3), inset 0 1px 0 rgba(255,255,255,0.2)",
            }} onClick={startGame} disabled={!wsOpen}>Start Game</button>
            {!wsOpen && <p style={{margin:"8px 0 0",fontSize:"11px",color:"#ff3366"}}>Not connected</p>}
          </div>
        )}
        
        {phase === "betting" && (
          <>
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #00ffc844",
            }}>
              <div style={{
                display: "flex", alignItems: "center", gap: 8,
                fontSize: 11, textTransform: "uppercase", letterSpacing: "0.15em",
                color: "#00ffc8",
              }}>
                <span style={{
                  width: 8, height: 8, borderRadius: "50%",
                  background: "#00ffc8", boxShadow: "0 0 8px #00ffc8",
                  animation: "pulse 1s infinite",
                }} />
                Betting Phase
              </div>
              <div style={{display: "flex", alignItems: "center", gap: 10, fontSize: 13}}>
                <div style={{width: 100, height: 4, background: "rgba(0,0,0,0.5)", borderRadius: 2, overflow: "hidden", border: "1px solid #00ffc844"}}>
                  <div style={{
                    height: "100%",
                    width: `${(timeLeft/20)*100}%`,
                    background: timeLeft <= 5 ? "linear-gradient(90deg,#ff3366,#ff6688)" : timeLeft <= 10 ? "linear-gradient(90deg,#ffaa00,#ffcc00)" : "linear-gradient(90deg,#00ffc8,#00ccff)",
                    borderRadius: 2, transition: "width 1s linear, background 0.3s",
                    boxShadow: timeLeft <= 5 ? "0 0 8px #ff3366" : timeLeft <= 10 ? "0 0 8px #ffaa00" : "0 0 8px #00ffc8",
                  }} />
                </div>
                <span style={{color: "#00ffc8", fontWeight: 600, minWidth: 28}}>{timeLeft}s</span>
              </div>
            </div>
            <div style={{fontSize: 12, color: "#6a8a82", marginBottom: 16}}>
              Your Balance: <span style={{color:"#00ffc8",fontWeight:600}}>{me.exp.toLocaleString()}</span> EXP · Total Bet: <span style={{color:"#00ffc8",fontWeight:600}}>{totalBet.toLocaleString()}</span> EXP
            </div>
            <div style={{display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginBottom: 16, padding: "8px 4px"}}>
              {COLORS.map(c => (
                <button
                  key={c.id}
                  style={{
                    position: "relative", width: 40, height: 40, borderRadius: 10,
                    border: `2px solid ${bets[c.id] > 0 ? "#00ffc8" : betInput?.color === c.id ? "#00ffc8" : "transparent"}`,
                    background: "#0a0f14", cursor: "pointer",
                    transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                    overflow: "hidden", boxShadow: bets[c.id] > 0 || betInput?.color === c.id ? "0 0 16px #00ffc8" : "none",
                  }}
                  onClick={() => openBetInput(c.id)}
                  disabled={phase !== "betting"}
                  aria-label={`Bet on ${c.name} (${bets[c.id] || 0} EXP)`}
                >
                  <div style={{
                    width: "100%", height: "100%", borderRadius: 8,
                    background: c.hex,
                    boxShadow: "inset 0 -4px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
                  }} />
                  {bets[c.id] > 0 && (
                    <span style={{
                      position: "absolute", bottom: -2, right: -2,
                      minWidth: 18, height: 18, borderRadius: 9,
                      background: "#00ffc8", color: "#0a0f14",
                      fontSize: 10, fontWeight: 700,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      padding: "0 5px", boxShadow: "0 2px 8px rgba(0,0,0,0.5)",
                    }}>{bets[c.id].toLocaleString()}</span>
                  )}
                </button>
              ))}
            </div>
            <p style={{fontSize:"11px",color:"#6a8a82",textAlign:"center",margin:0}}>Click a color to place bet · Auto-rolls when timer ends</p>
          </>
        )}
        
        {phase === "spinning" && (
          <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: 20, padding: "20px 16px"}}>
            <h3 style={{margin:0,fontSize:16,textTransform:"uppercase",letterSpacing:"0.15em",color:"#00ffc8"}}>Rolling Dice</h3>
            <div style={{display: "flex", gap: 16, justifyContent: "center", perspective: 600}}>
              {diceResults.map((color, i) => {
                const c = color ? COLORS.find(x => x.id === color) : null;
                const rot = diceRotation[i];
                return (
                  <div key={i} style={{
                    width: 72, height: 72, borderRadius: 16, position: "relative",
                    transformStyle: "preserve-3d",
                    transform: `rotateX(${rot.x}deg) rotateY(${rot.y}deg)`,
                    transition: "transform 0.8s cubic-bezier(0.23, 1, 0.32, 1)",
                    boxShadow: "0 12px 32px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05), inset 0 1px 0 rgba(255,255,255,0.1)",
                  }}>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(0deg) translateZ(36px)",boxShadow:"inset 0 -4px 12px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.1)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(180deg) translateZ(36px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(90deg) translateZ(36px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(-90deg) translateZ(36px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateX(90deg) translateZ(36px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateX(-90deg) translateZ(36px)"}}>{c?"●":"?"}</div>
                    <div style={{marginTop:10,fontSize:11,color:"#6a8a82",textTransform:"uppercase",letterSpacing:"0.1em",minHeight:14}}>Die {i+1}</div>
                  </div>
                );
              })}
            </div>
            <div style={{fontSize:12,color:"#ffaa00",minHeight:18}}>{spinningIndex >= 0 ? `Die ${spinningIndex + 1} spinning…` : "Starting…"}</div>
          </div>
        )}
        
        {phase === "result" && result && (
          <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: 16, padding: "20px 16px", textAlign: "center"}}>
            <div style={{display: "flex", gap: 10, justifyContent: "center", marginBottom: 8}}>
              {result.diceResults.map((color, i) => {
                const c = COLORS.find(x => x.id === color);
                return (
                  <div key={i} style={{
                    width: 56, height: 56, borderRadius: 12,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 28, fontWeight: 700, color: "#fff",
                    textShadow: "0 2px 8px rgba(0,0,0,0.6)",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.4), inset 0 -4px 12px rgba(0,0,0,0.3)",
                    background: c?.hex ?? "#333",
                    animation: `resultPop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) ${i * 100}ms both`,
                  }}>{c?"●":"?"}</div>
                );
              })}
            </div>
            <div style={{
              fontSize: 20, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em",
              background: `linear-gradient(90deg,${winColor},${winColorDim})`,
              WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", backgroundClip: "text",
            }}>
              {result.winnings > 0 ? "VICTORY" : result.matches > 0 ? "PARTIAL MATCH" : "NO MATCH"}
            </div>
            <div style={{display: "flex", gap: 24, fontSize: 12, color: "#6a8a82"}}>
              <div style={{display: "flex", flexDirection: "column", gap: 4}}>
                <span style={{textTransform:"uppercase",letterSpacing:"0.1em",fontSize:10}}>Matches</span>
                <span style={{fontWeight:600,color:"#e8f4f0"}}>{result.matches} / 3</span>
              </div>
              <div style={{display: "flex", flexDirection: "column", gap: 4}}>
                <span style={{textTransform:"uppercase",letterSpacing:"0.1em",fontSize:10}}>Multiplier</span>
                <span style={{fontWeight:600,color:"#e8f4f0"}}>×{getMultiplier(result.matches)}</span>
              </div>
              <div style={{display: "flex", flexDirection: "column", gap: 4}}>
                <span style={{textTransform:"uppercase",letterSpacing:"0.1em",fontSize:10}}>Bet</span>
                <span style={{fontWeight:600,color:"#e8f4f0"}}>{result.totalBet.toLocaleString()} EXP</span>
              </div>
              <div style={{display: "flex", flexDirection: "column", gap: 4}}>
                <span style={{textTransform:"uppercase",letterSpacing:"0.1em",fontSize:10}}>Net</span>
                <span style={{fontWeight:600,color:result.winnings>0?"#00ffc8":"#ff3366"}}>{result.winnings>0?"+":""}{(result.winnings - result.totalBet).toLocaleString()} EXP</span>
              </div>
            </div>
            {totalWinnings !== 0 && (
              <div style={{
                fontSize: 13, fontWeight: 600, padding: "8px 16px", borderRadius: 8,
                background: "linear-gradient(90deg,rgba(0,255,200,0.15),rgba(0,200,255,0.1))",
                border: "1px solid #00ffc844", color: "#00ffc8",
              }}>Session: {totalWinnings >= 0 ? "+" : ""}{totalWinnings.toLocaleString()} EXP</div>
            )}
            <div style={{display: "flex", gap: 10, width: "100%", marginTop: 8}}>
              <button style={{
                flex: 1, padding: 12, fontSize: 12, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 10,
                border: "1px solid #00ffc844", background: "#0a0f14", color: "#e8f4f0",
                cursor: "pointer", transition: "all 0.15s",
              }} onClick={handleClose}>Close</button>
              <button style={{
                flex: 1, padding: 12, fontSize: 12, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 10,
                border: "none", background: "linear-gradient(90deg,#00ffc8,#00ccff)",
                color: "#0a0f14", cursor: "pointer", transition: "all 0.15s",
                boxShadow: "0 4px 16px rgba(0,255,200,0.3)",
              }} onClick={() => {}} disabled={emptyBetRounds >= 2}>Next Round</button>
            </div>
          </div>
        )}
      </div>
      
      {/* Bet Input Modal */}
      {betInput && (
        <div style={{
          position: "fixed", inset: 0,
          background: "rgba(0,0,0,0.8)", backdropFilter: "blur(8px)",
          display: "flex", alignItems: "center", justifyContent: "center",
          zIndex: 1000, animation: "fadeIn 0.15s ease-out",
        }} onClick={() => setBetInput(null)}>
          <div style={{
            width: "90%", maxWidth: 320,
            background: "#111820", border: "1px solid #00ffc844", borderRadius: 16,
            padding: 24, boxShadow: "0 0 40px rgba(0,255,200,0.15), 0 16px 48px rgba(0,0,0,0.6)",
            animation: "slideUp 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          }} onClick={e => e.stopPropagation()}>
            <div style={{
              width: 56, height: 56, borderRadius: 14, margin: "0 auto 16px",
              background: COLORS.find(c => c.id === betInput.color)?.hex ?? "#333",
              boxShadow: `0 0 24px ${COLORS.find(c => c.id === betInput.color)?.glow ?? "#00ffc8"}, inset 0 -4px 12px rgba(0,0,0,0.4)`,
              border: "2px solid #00ffc8",
            }} />
            <h4 style={{margin:"0 0 8px",fontSize:14,textTransform:"uppercase",letterSpacing:"0.1em",color:"#00ffc8",textAlign:"center"}}>
              Bet on {COLORS.find(c => c.id === betInput.color)?.name.toUpperCase()}
            </h4>
            <p style={{margin:"0 0 20px",fontSize:12,color:"#6a8a82",textAlign:"center"}}>
              Available: {me.exp.toLocaleString()} EXP · Current bet: {(bets[betInput.color] || 0).toLocaleString()} EXP
            </p>
            <div style={{position: "relative", marginBottom: 20}}>
              <span style={{position:"absolute",left:16,top:"50%",transform:"translateY(-50%)",fontSize:18,fontWeight:600,color:"#00ffc8"}}>
                EXP
              </span>
              <input
                style={{
                  width: "100%", padding: "16px 16px 16px 48px", fontSize: 24,
                  fontWeight: 600, fontFamily: "inherit", textAlign: "center",
                  color: "#e8f4f0", background: "#0a0f14",
                  border: "2px solid #00ffc844", borderRadius: 12, outline: "none",
                  transition: "all 0.2s",
                }}
                type="text"
                value={betInput.inputValue}
                onChange={handleBetInputChange}
                onKeyDown={e => e.key === "Enter" && submitBetInput()}
                placeholder="Amount"
                autoFocus
                inputMode="numeric"
              />
            </div>
            <div style={{display: "flex", gap: 10}}>
              <button style={{
                flex: 1, padding: 14, fontSize: 13, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 10,
                border: "1px solid #00ffc844", background: "#0a0f14", color: "#e8f4f0",
                cursor: "pointer", transition: "all 0.15s",
              }} onClick={() => setBetInput(null)}>Cancel</button>
              <button style={{
                flex: 1, padding: 14, fontSize: 13, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 10,
                border: "none", background: "linear-gradient(90deg,#00ffc8,#00ccff)",
                color: "#0a0f14", cursor: "pointer", transition: "all 0.15s",
                boxShadow: "0 4px 16px rgba(0,255,200,0.3)",
              }} onClick={submitBetInput} disabled={!betInput.inputValue || Number(betInput.inputValue) < 1}>Place Bet</button>
            </div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
        @keyframes float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: none; } }
        @keyframes resultPop { 
          0% { transform: scale(0.5) rotateX(-90deg); opacity: 0; }
          60% { transform: scale(1.1); }
          100% { transform: scale(1); opacity: 1; }
        }
      `}</style>
    </div>
  );
}