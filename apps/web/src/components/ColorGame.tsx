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
}

type Phase = "idle" | "betting" | "spinning" | "result";
type BetInputState = null | { color: ColorId; inputValue: string };

interface GameResult {
  matches: number;
  winnings: number;
  totalBet: number;
  diceResults: ColorId[];
}

export default function ColorGame({ me, sendWS, wsOpen, colorGameSignal, acceptedGameId, channelId, onExpChange, onClose }: Props) {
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
  const [playerResults, setPlayerResults] = useState<any[]>([]);
  const [betInput, setBetInput] = useState<BetInputState>(null);
  const [totalWinnings, setTotalWinnings] = useState(0);
  const [showStartButton, setShowStartButton] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [voteState, setVoteState] = useState<{ yes: number; no: number; timeLeft: number; userVote: boolean | null; players: string[] } | null>(null);
  const voteTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const endedNoticeRef = useRef<string | null>(null); // detailed vote-end notice, preferred over generic auto-stop text

  const handledNonceRef = useRef<number>(0);
  const handledFinishRef = useRef<string | null>(null); // gameId+dice key of last applied finish (channel+individual msgs dedupe)
  const gameIdRef = useRef<string | null>(null);
  const bettingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const spinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  gameIdRef.current = gameId;
  const onExpChangeRef = useRef(onExpChange); onExpChangeRef.current = onExpChange;
  const totalBetRef = useRef(0);
  totalBetRef.current = Object.values(bets).reduce((a, b) => a + b, 0);

  // Request current game state when component mounts or channel changes
  useEffect(() => {
    if (wsOpen && channelId) {
      sendWS({ type: "color_game_get_state", channelId });
    }
  }, [wsOpen, channelId, sendWS]);

  useEffect(() => {
    if (!colorGameSignal || colorGameSignal.nonce === handledNonceRef.current) return;
    handledNonceRef.current = colorGameSignal.nonce;
    const s = colorGameSignal;
    const sid = s.gameId ?? null;
    const isMyGame = !!sid && (sid === gameIdRef.current || sid === acceptedGameId);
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
          setIsCollapsed(false);
        }
        break;
      }
      case "color_game_bet_accepted": {
        if (!isMyGame) break;
        if (s.color && typeof s.amount === "number") {
          setBets(prev => ({ ...prev, [s.color]: s.amount }));
        }
        break;
      }
      case "color_game_start": {
        if (!isMyGame) break;
        setPhase("spinning");
        setDiceResults([null, null, null]);
        setSpinningIndex(0);
        setResult(null);
        break;
      }
      case "color_game_dice": {
        if (!isMyGame) break;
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
        const diceResults = s.diceResults as ColorId[] ?? [];
        const playerResults = s.playerResults ?? [];
        // Shared standings from whichever finish message carries them.
        if (playerResults.length > 0) {
          setPlayerResults(playerResults);
          setDiceResults(diceResults);
        }
        // The server sends a channel + an individual finish per round; apply
        // the result/session-winnings only once per round.
        const finishKey = `${s.gameId ?? ""}:${diceResults.join(",")}`;
        if (handledFinishRef.current !== finishKey) {
          handledFinishRef.current = finishKey;
          const myResult = playerResults.find((r: any) => r.userId === me.id);
          if (myResult) {
            setPhase("result");
            setResult({
              matches: myResult.matches ?? 0,
              winnings: myResult.winnings ?? 0,
              totalBet: myResult.totalBet ?? 0,
              diceResults
            });
            setTotalWinnings(prev => prev + (myResult.winnings ?? 0) - (myResult.totalBet ?? 0));
          } else if (s.matches !== undefined) {
            // Individual result (fallback when shared standings are absent)
            setPhase("result");
            setResult({
              matches: s.matches ?? 0,
              winnings: s.winnings ?? 0,
              totalBet: s.totalBet ?? 0,
              diceResults
            });
            setTotalWinnings(prev => prev + (s.winnings ?? 0) - (s.totalBet ?? 0));
          } else if (diceResults.length > 0) {
            // Spectator — just show dice results
            setPhase("result");
            setResult({
              matches: 0,
              winnings: 0,
              totalBet: 0,
              diceResults
            });
            setDiceResults(diceResults);
          }
        }
        if (typeof s.exp === "number" && typeof s.level === "number") {
          onExpChangeRef.current?.(s.exp, s.level);
        }
        break;
      }
      case "color_game_state": {
        // Initial state sync for users joining an active game
        if (s.gameId) {
          setGameId(s.gameId); gameIdRef.current = s.gameId;
          // Also update acceptedGameId via a callback or by dispatching to parent
          // For now, we'll rely on gameIdRef.current for mine checks
          setTimeLeft(s.timeLeft ?? 0);
          const mappedPhase: Phase = s.status === "betting" ? "betting" : s.status === "spinning" ? "spinning" : s.status === "voting" ? "result" : "idle";
          setPhase(mappedPhase);
          if (mappedPhase === "idle") {
            // Unknown/ended status — fall back to the start screen instead of a blank body
            setShowStartButton(true);
            setGameId(null); gameIdRef.current = null;
            setVoteState(null);
          } else {
            setShowStartButton(false);
          }
          setIsCollapsed(false);
          
          // Convert bets from Map-like object to Record
          if (s.bets) {
            const betRecord: Record<ColorId, number> = { red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0 };
            for (const [userId, userBets] of Object.entries(s.bets)) {
              if (userId === me.id && Array.isArray(userBets)) {
                for (const bet of userBets) {
                  betRecord[bet.color as ColorId] = bet.amount;
                }
              }
            }
            setBets(betRecord);
          }
          
          if (s.diceResults) {
            setDiceResults(s.diceResults as ColorId[]);
            if (s.status === "spinning") {
              setSpinningIndex(s.diceResults.length - 1);
            }
          }

          // Late joiners during voting/results: synthesize this round's result
          // and shared standings from the snapshot so the result view (and the
          // vote box inside it) renders instead of a blank popup.
          if (mappedPhase === "result" && Array.isArray(s.diceResults) && s.diceResults.length) {
            const dice = s.diceResults as ColorId[];
            const myBets: any[] = Array.isArray(s.bets?.[me.id]) ? s.bets[me.id] : [];
            let winnings = 0;
            const byColor = new Map<string, number>();
            for (const b of myBets) byColor.set(b.color, (byColor.get(b.color) ?? 0) + (b.amount ?? 0));
            for (const [color, amount] of byColor) {
              const matches = dice.filter((c) => c === color).length;
              if (matches > 0) winnings += amount * (matches === 1 ? 2 : matches === 2 ? 3 : 4);
            }
            const maxMatches = Math.max(...dice.map((c) => dice.filter((x) => x === c).length), 0);
            setResult({ matches: maxMatches, winnings, totalBet: myBets.reduce((a: number, b: any) => a + (b.amount ?? 0), 0), diceResults: dice });
            if (Array.isArray(s.playerResults) && s.playerResults.length) setPlayerResults(s.playerResults);
          }

          // Handle voting state for late joiners
          if (s.status === "voting" && s.votes) {
            const votes = Object.entries(s.votes) as [string, boolean][];
            const yesVotes = votes.filter(([, v]) => v).length;
            const noVotes = votes.filter(([, v]) => !v).length;
            const userVote = s.votes[me.id] ?? null;
            setVoteState({ yes: yesVotes, no: noVotes, timeLeft: s.timeLeft ?? 10, userVote, players: Array.isArray(s.players) ? s.players : [] });
          }
        }
        break;
      }
      case "color_game_new_round": {
        // Broadcast to channel - all users in channel should start new betting round
        setPhase("betting");
        setTimeLeft(s.timeLeft ?? 20);
        setBets({ red: 0, blue: 0, green: 0, yellow: 0, purple: 0, orange: 0 });
        setDiceResults([null, null, null]);
        setSpinningIndex(-1);
        setResult(null);
        setPlayerResults([]);
        handledFinishRef.current = null;
        setVoteState(null);
        setBetInput(null);
        setIsCollapsed(false);
        if (s.gameId) { setGameId(s.gameId); gameIdRef.current = s.gameId; }
        break;
      }
      case "color_game_auto_stop": {
        if (!isMyGame) break;
        setPhase("idle");
        setShowStartButton(true);
        setGameId(null);
        gameIdRef.current = null;
        setVoteState(null);
        setNotice(endedNoticeRef.current ?? "Game ended.");
        endedNoticeRef.current = null;
        setTimeout(() => setNotice(null), 5000);
        break;
      }
      case "color_game_vote_start": {
        setVoteState({ yes: 0, no: 0, timeLeft: s.timeLeft ?? 10, userVote: null, players: Array.isArray(s.players) ? s.players : [] });
        break;
      }
      case "color_game_vote_update": {
        setVoteState(prev => {
          if (!prev) return null;
          return {
            ...prev,
            yes: typeof s.yesVotes === "number" ? s.yesVotes : prev.yes + (s.vote ? 1 : 0),
            no: typeof s.noVotes === "number" ? s.noVotes : prev.no + (!s.vote ? 1 : 0),
            userVote: s.userId === me.id ? s.vote : prev.userVote,
            players: Array.isArray(s.players) && s.players.length ? s.players : prev.players,
          };
        });
        break;
      }
      case "color_game_vote_end": {
        setVoteState(null);
        if (!s.continueGame) {
          endedNoticeRef.current = s.totalVotes === 0
            ? "Game ended — no votes to continue"
            : `Game ended — ${s.yesVotes} voted continue, ${s.noVotes} voted stop`;
        }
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

  // Vote countdown timer
  useEffect(() => {
    if (!voteState) {
      if (voteTimerRef.current) {
        clearInterval(voteTimerRef.current);
        voteTimerRef.current = null;
      }
      return;
    }
    voteTimerRef.current = setInterval(() => {
      setVoteState(prev => {
        if (!prev) return null;
        if (prev.timeLeft <= 1) {
          if (voteTimerRef.current) {
            clearInterval(voteTimerRef.current);
            voteTimerRef.current = null;
          }
          return { ...prev, timeLeft: 0 };
        }
        return { ...prev, timeLeft: prev.timeLeft - 1 };
      });
    }, 1000);
    return () => {
      if (voteTimerRef.current) {
        clearInterval(voteTimerRef.current);
        voteTimerRef.current = null;
      }
    };
  }, [voteState]);

  const totalBet = Object.values(bets).reduce((a, b) => a + b, 0);
  const canBet = totalBet > 0 && totalBet <= me.exp;

  function startGame() {
    setNotice(null);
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

  function handleClose() {
    if (gameIdRef.current && (phase === "betting" || phase === "spinning")) {
      sendWS({ type: "color_game_cancel", gameId: gameIdRef.current });
    }
    setPhase("idle");
    setShowStartButton(true);
    setGameId(null);
    gameIdRef.current = null;
    setTotalWinnings(0);
    setNotice(null);
    setIsCollapsed(false);
    onClose();
  }

  function handleCollapse() {
    setIsCollapsed(!isCollapsed);
  }

  function handleVote(vote: boolean) {
    if (gameIdRef.current && voteState && voteState.userVote === null) {
      sendWS({ type: "color_game_vote", gameId: gameIdRef.current, vote });
    }
  }

  const getMultiplier = (matches: number) => {
    if (matches === 1) return 2;
    if (matches === 2) return 3;
    if (matches === 3) return 4;
    return 0;
  };

  const winColor = result && result.winnings > 0 ? "#00ffc8" : result && result.winnings < 0 ? "#ff3366" : "#ffaa00";
  const winColorDim = result && result.winnings > 0 ? "#00cc99" : result && result.winnings < 0 ? "#cc2244" : "#cc8800";

  const containerStyle: React.CSSProperties = {
    background: "linear-gradient(145deg, #0a0f14, #111820)",
    border: "1px solid #00ffc844",
    borderRadius: 12,
    boxShadow: "0 0 0 1px #00ffc844, 0 4px 16px rgba(0,0,0,0.4), 0 0 24px rgba(0,255,200,0.06), inset 0 1px 0 rgba(0,255,200,0.08)",
    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
    color: "#e8f4f0",
    overflow: "hidden",
    marginBottom: 12,
    transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
  };

  const headerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 14px",
    background: "linear-gradient(90deg, rgba(0,255,200,0.1), transparent)",
    borderBottom: "1px solid #00ffc844",
    cursor: "pointer",
  };

  const bodyStyle: React.CSSProperties = {
    padding: isCollapsed ? 0 : 14,
    maxHeight: isCollapsed ? 0 : 500,
    overflow: "hidden",
    transition: "max-height 0.3s cubic-bezier(0.4, 0, 0.2, 1), padding 0.3s",
  };

  if (phase === "idle") {
    return (
      <div style={containerStyle}>
        <div style={headerStyle} onClick={handleCollapse}>
          <div style={{
            display: "flex", alignItems: "center", gap: 8,
            fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em",
            color: "#00ffc8", textShadow: "0 0 8px #00ffc8",
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: 2,
              background: "#00ffc8", boxShadow: "0 0 10px #00ffc8",
              animation: "pulse 2s ease-in-out infinite",
            }} />
            Color Game
          </div>
          <div style={{display: "flex", alignItems: "center", gap: 8}}>
            <button
              style={{
                width: 28, height: 28, borderRadius: 6,
                border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
                color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 14, cursor: "pointer", lineHeight: 1,
                transition: "all 0.15s",
              }}
              onClick={handleCollapse}
              title={isCollapsed ? "Expand" : "Collapse"}
            >
              <span style={{fontSize: 20, color: "#ffffff", textTransform: "uppercase", letterSpacing: "0.1em", display: "block", lineHeight: 1}}>
                {isCollapsed ? "▸" : "▾"}
              </span>
            </button>
          </div>
        </div>
        <div style={bodyStyle}>
          <div style={{
            display: "flex", flexDirection: "column", alignItems: "center", gap: 12,
            textAlign: "center", padding: "20px 16px",
          }}>
            <div style={{
              width: 64, height: 64, borderRadius: 16,
              background: "linear-gradient(135deg, rgba(0,255,200,0.15), rgba(0,200,255,0.1))",
              border: "1px solid #00ffc844",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 28, animation: "float 3s ease-in-out infinite",
            }}>🎲</div>
            <h3 style={{margin:0,fontSize:16,fontWeight:600,background:"linear-gradient(90deg,#00ffc8,#00ccff)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",backgroundClip:"text"}}>Color Game</h3>
            <p style={{margin:0,fontSize:11,color:"#6a8a82",lineHeight:1.5,maxWidth:280}}>Bet on colors. 3 dice roll. Match your color to win.<br/><span style={{color:"#00ffc8"}}>1× = 2× · 2× = 3× · 3× = 4×</span></p>
            <button style={{
              marginTop: 6, padding: "12px 28px", fontSize: 13, fontWeight: 600,
              textTransform: "uppercase", letterSpacing: "0.15em", color: "#0a0f14",
              background: "linear-gradient(90deg,#00ffc8,#00ccff)", border: "none",
              borderRadius: 8, cursor: "pointer", transition: "all 0.2s",
              boxShadow: "0 3px 16px rgba(0,255,200,0.3), inset 0 1px 0 rgba(255,255,255,0.2)",
            }} onClick={startGame} disabled={!wsOpen}>Start Game</button>
            {!wsOpen && <p style={{margin:"6px 0 0",fontSize:"10px",color:"#ff3366"}}>Not connected</p>}
          </div>
        </div>
        <style>{`
          @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
          @keyframes float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        `}</style>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div style={headerStyle} onClick={handleCollapse}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em",
          color: "#00ffc8", textShadow: "0 0 8px #00ffc8",
        }}>
          <span style={{
            width: 7, height: 7, borderRadius: 2,
            background: "#00ffc8", boxShadow: "0 0 10px #00ffc8",
            animation: "pulse 2s ease-in-out infinite",
          }} />
          Color Game
        </div>
        <div style={{display: "flex", alignItems: "center", gap: 12, fontSize: 10, color: "#6a8a82"}}>
          <span style={{display:"flex",alignItems:"center",gap:4,textTransform:"uppercase",letterSpacing:"0.05em"}}>Balance <span style={{color:"#00ffc8",fontWeight:600}}>{me.exp.toLocaleString()}</span> EXP</span>
          {totalWinnings !== 0 && <span style={{display:"flex",alignItems:"center",gap:4,textTransform:"uppercase",letterSpacing:"0.05em"}}>Session <span style={{color:totalWinnings>=0?"#00ffc8":"#ff3366",fontWeight:600}}>{totalWinnings>=0?"+":""}{totalWinnings.toLocaleString()}</span> EXP</span>}
        </div>
        <div style={{display: "flex", alignItems: "center", gap: 8}}>
          <button
            style={{
              width: 28, height: 28, borderRadius: 6,
              border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
              color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 14, cursor: "pointer", lineHeight: 1,
              transition: "all 0.15s",
            }}
            onClick={handleCollapse}
            title={isCollapsed ? "Expand" : "Collapse"}
          >
            <span style={{fontSize: 20, color: "#ffffff", textTransform: "uppercase", letterSpacing: "0.1em", display: "block", lineHeight: 1}}>
              {isCollapsed ? "▸" : "▾"}
            </span>
          </button>
          <button style={{
            width: 24, height: 24, borderRadius: 6,
            border: "1px solid #00ffc844", background: "rgba(0,0,0,0.4)",
            color: "#e8f4f0", display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 12, cursor: "pointer", lineHeight: 1,
          }} onClick={(e)=>{e.stopPropagation();handleClose()}} title="Close">✕</button>
        </div>
      </div>
      <div style={bodyStyle}>
        {notice && <div style={{
          padding: "8px 10px", marginBottom: 10, borderRadius: 6, fontSize: 11, textAlign: "center",
          background: notice.startsWith("Game stopped") ? "rgba(255,170,0,0.15)" : notice.startsWith("You") ? "rgba(255,51,102,0.15)" : "rgba(0,255,200,0.1)",
          border: `1px solid ${notice.startsWith("Game stopped") ? "#ffaa00" : notice.startsWith("You") ? "#ff3366" : "#00ffc8"}`,
          color: notice.startsWith("Game stopped") ? "#ffaa00" : notice.startsWith("You") ? "#ff3366" : "#00ffc8",
        }}>{notice}</div>}
        
        {phase === "betting" && (
          <>
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              marginBottom: 12, paddingBottom: 10, borderBottom: "1px solid #00ffc844",
            }}>
              <div style={{
                display: "flex", alignItems: "center", gap: 6,
                fontSize: 10, textTransform: "uppercase", letterSpacing: "0.1em",
                color: "#00ffc8",
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: "50%",
                  background: "#00ffc8", boxShadow: "0 0 6px #00ffc8",
                  animation: "pulse 1s infinite",
                }} />
                Betting Phase
              </div>
              <div style={{display: "flex", alignItems: "center", gap: 8, fontSize: 12}}>
                <div style={{width: 80, height: 3, background: "rgba(0,0,0,0.5)", borderRadius: 2, overflow: "hidden", border: "1px solid #00ffc844"}}>
                  <div style={{
                    height: "100%",
                    width: `${(timeLeft/20)*100}%`,
                    background: timeLeft <= 5 ? "linear-gradient(90deg,#ff3366,#ff6688)" : timeLeft <= 10 ? "linear-gradient(90deg,#ffaa00,#ffcc00)" : "linear-gradient(90deg,#00ffc8,#00ccff)",
                    borderRadius: 2, transition: "width 1s linear, background 0.3s",
                    boxShadow: timeLeft <= 5 ? "0 0 6px #ff3366" : timeLeft <= 10 ? "0 0 6px #ffaa00" : "0 0 6px #00ffc8",
                  }} />
                </div>
                <span style={{color: "#00ffc8", fontWeight: 600, minWidth: 24}}>{timeLeft}s</span>
              </div>
            </div>
            <div style={{fontSize: 11, color: "#6a8a82", marginBottom: 10}}>
              Your Balance: <span style={{color:"#00ffc8",fontWeight:600}}>{me.exp.toLocaleString()}</span> EXP · Total Bet: <span style={{color:"#00ffc8",fontWeight:600}}>{totalBet.toLocaleString()}</span> EXP
            </div>
            <div style={{display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap", marginBottom: 10, padding: "6px 2px"}}>
              {COLORS.map(c => (
                <button
                  key={c.id}
                  style={{
                    position: "relative", width: 34, height: 34, borderRadius: 8,
                    border: `2px solid ${bets[c.id] > 0 ? "#00ffc8" : betInput?.color === c.id ? "#00ffc8" : "transparent"}`,
                    background: "#0a0f14", cursor: "pointer",
                    transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                    overflow: "hidden", boxShadow: bets[c.id] > 0 || betInput?.color === c.id ? "0 0 12px #00ffc8" : "none",
                  }}
                  onClick={() => openBetInput(c.id)}
                  disabled={phase !== "betting"}
                  aria-label={`Bet on ${c.name} (${bets[c.id] || 0} EXP)`}
                >
                  <div style={{
                    width: "100%", height: "100%", borderRadius: 6,
                    background: c.hex,
                    boxShadow: "inset 0 -3px 6px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
                  }} />
                  {bets[c.id] > 0 && (
                    <span style={{
                      position: "absolute", bottom: -2, right: -2,
                      minWidth: 16, height: 16, borderRadius: 8,
                      background: "#00ffc8", color: "#0a0f14",
                      fontSize: 9, fontWeight: 700,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      padding: "0 4px", boxShadow: "0 2px 6px rgba(0,0,0,0.5)",
                    }}>{bets[c.id].toLocaleString()}</span>
                  )}
                </button>
              ))}
            </div>
            <p style={{fontSize:"10px",color:"#6a8a82",textAlign:"center",margin:0}}>Click a color to place bet · Auto-rolls when timer ends</p>
          </>
        )}
        
        {phase === "spinning" && (
          <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "14px 10px"}}>
            <h3 style={{margin:0,fontSize:14,textTransform:"uppercase",letterSpacing:"0.1em",color:"#00ffc8"}}>Rolling Dice</h3>
            <div style={{display: "flex", gap: 12, justifyContent: "center", perspective: 500}}>
              {diceResults.map((color, i) => {
                const c = color ? COLORS.find(x => x.id === color) : null;
                const rot = diceRotation[i];
                return (
                  <div key={i} style={{
                    width: 60, height: 60, borderRadius: 12, position: "relative",
                    transformStyle: "preserve-3d",
                    transform: `rotateX(${rot.x}deg) rotateY(${rot.y}deg)`,
                    transition: "transform 0.8s cubic-bezier(0.23, 1, 0.32, 1)",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05), inset 0 1px 0 rgba(255,255,255,0.1)",
                  }}>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(0deg) translateZ(30px)",boxShadow:"inset 0 -3px 10px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.1)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(180deg) translateZ(30px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(90deg) translateZ(30px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateY(-90deg) translateZ(30px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateX(90deg) translateZ(30px)"}}>{c?"●":"?"}</div>
                    <div style={{position:"absolute",inset:0,borderRadius:12,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,fontWeight:700,color:"#fff",textShadow:"0 2px 8px rgba(0,0,0,0.6)",backfaceVisibility:"hidden",background:c?.hex??"linear-gradient(135deg,#1a1a2e,#16213e)",transform:"rotateX(-90deg) translateZ(30px)"}}>{c?"●":"?"}</div>
                    <div style={{marginTop:8,fontSize:10,color:"#6a8a82",textTransform:"uppercase",letterSpacing:"0.05em",minHeight:12}}>Die {i+1}</div>
                  </div>
                );
              })}
            </div>
            <div style={{fontSize:11,color:"#ffaa00",minHeight:16}}>{spinningIndex >= 0 ? `Die ${spinningIndex + 1} spinning…` : "Starting…"}</div>
          </div>
        )}
        
        {phase === "result" && (result || voteState) && (
          <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "14px 10px", textAlign: "center"}}>
            <div style={{display: "flex", gap: 8, justifyContent: "center", marginBottom: 6}}>
              {(result?.diceResults?.length ? result.diceResults : diceResults).map((color, i) => {
                const c = COLORS.find(x => x.id === color);
                return (
                  <div key={i} style={{
                    width: 48, height: 48, borderRadius: 10,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 24, fontWeight: 700, color: "#fff",
                    textShadow: "0 2px 8px rgba(0,0,0,0.6)",
                    boxShadow: "0 6px 18px rgba(0,0,0,0.4), inset 0 -3px 10px rgba(0,0,0,0.3)",
                    background: c?.hex ?? "#333",
                    animation: `resultPop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) ${i * 100}ms both`,
                  }}>{c?"●":"?"}</div>
                );
              })}
            </div>
            
            {playerResults.length > 0 ? (
              // Shared results view - all players
              <div style={{width: "100%", maxWidth: 400}}>
                <div style={{
                  fontSize: 14, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em",
                  color: "#00ffc8", marginBottom: 10,
                }}>Round Results</div>
                <div style={{
                  maxHeight: 200, overflowY: "auto",
                  border: "1px solid #00ffc844", borderRadius: 8,
                  background: "rgba(0,0,0,0.3)",
                }}>
                  {playerResults.map((pr, idx) => {
                    const net = (pr.winnings ?? 0) - (pr.totalBet ?? 0);
                    const userBetColors = (pr.bets ?? []).map((b: any) => b.color).join(", ").toUpperCase() || "No bet";
                    return (
                      <div key={idx} style={{
                        display: "flex", alignItems: "center", justifyContent: "space-between",
                        padding: "8px 12px", borderBottom: `1px solid ${idx < playerResults.length - 1 ? "#00ffc844" : "transparent"}`,
                        fontSize: 11,
                      }}>
                        <div style={{display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2}}>
                          <span style={{fontWeight: 600, color: "#e8f4f0"}}>{pr.username || `Player ${idx + 1}`}</span>
                          <span style={{color: "#6a8a82", fontSize: 9}}>Bet: {userBetColors} · Total: {pr.totalBet?.toLocaleString() || 0} EXP</span>
                        </div>
                        <div style={{textAlign: "right"}}>
                          <span style={{
                            fontWeight: 600,
                            color: net > 0 ? "#00ffc8" : net < 0 ? "#ff3366" : "#ffaa00"
                          }}>
                            {net > 0 ? "+" : ""}{net.toLocaleString()} EXP
                          </span>
                          <div style={{fontSize: 9, color: "#6a8a82"}}>
                            {pr.matches ?? 0} match{pr.matches === 1 ? "" : "es"} · ×{getMultiplier(pr.matches ?? 0)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : result ? (
              // Individual result view
              <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: 12}}>
                <div style={{
                  fontSize: 18, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em",
                  background: `linear-gradient(90deg,${winColor},${winColorDim})`,
                  WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", backgroundClip: "text",
                }}>
                  {result.winnings > 0 ? "VICTORY" : result.matches > 0 ? "PARTIAL MATCH" : "NO MATCH"}
                </div>
                <div style={{display: "flex", gap: 16, fontSize: 11, color: "#6a8a82"}}>
                  <div style={{display: "flex", flexDirection: "column", gap: 2}}>
                    <span style={{textTransform:"uppercase",letterSpacing:"0.05em",fontSize:9}}>Matches</span>
                    <span style={{fontWeight:600,color:"#e8f4f0"}}>{result.matches} / 3</span>
                  </div>
                  <div style={{display: "flex", flexDirection: "column", gap: 2}}>
                    <span style={{textTransform:"uppercase",letterSpacing:"0.05em",fontSize:9}}>Multiplier</span>
                    <span style={{fontWeight:600,color:"#e8f4f0"}}>×{getMultiplier(result.matches)}</span>
                  </div>
                  <div style={{display: "flex", flexDirection: "column", gap: 2}}>
                    <span style={{textTransform:"uppercase",letterSpacing:"0.05em",fontSize:9}}>Bet</span>
                    <span style={{fontWeight:600,color:"#e8f4f0"}}>{result.totalBet.toLocaleString()} EXP</span>
                  </div>
                  <div style={{display: "flex", flexDirection: "column", gap: 2}}>
                    <span style={{textTransform:"uppercase",letterSpacing:"0.05em",fontSize:9}}>Net</span>
                    <span style={{fontWeight:600,color:result.winnings>0?"#00ffc8":"#ff3366"}}>{result.winnings>0?"+":""}{(result.winnings - result.totalBet).toLocaleString()} EXP</span>
                  </div>
                </div>
                {totalWinnings !== 0 && (
                  <div style={{
                    fontSize: 11, fontWeight: 600, padding: "6px 12px", borderRadius: 6,
                    background: "linear-gradient(90deg,rgba(0,255,200,0.15),rgba(0,200,255,0.1))",
                    border: "1px solid #00ffc844", color: "#00ffc8",
                  }}>Session: {totalWinnings >= 0 ? "+" : ""}{totalWinnings.toLocaleString()} EXP</div>
                )}
              </div>
            ) : null}
            
            <div style={{fontSize: 11, color: "#ffaa00", marginTop: 8}}>
              {voteState ? "Waiting for players to vote…" : "Next round starting…"}
            </div>
            
            {voteState && (
              <div style={{marginTop: 16, padding: 12, border: "1px solid #00ffc844", borderRadius: 8, background: "rgba(0,0,0,0.3)", textAlign: "center"}}>
                <div style={{fontSize: 12, fontWeight: 600, color: "#00ffc8", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.1em"}}>
                  Continue to next round?
                </div>
                <div style={{display: "flex", justifyContent: "center", gap: 16, marginBottom: 8, fontSize: 11, color: "#e8f4f0"}}>
                  <span style={{color: "#00ffc8"}}>Yes: {voteState.yes}</span>
                  <span style={{color: "#ff3366"}}>No: {voteState.no}</span>
                </div>
                <div style={{fontSize: 10, color: "#ffaa00", marginBottom: 10}}>
                  Time left: {voteState.timeLeft}s
                </div>
                {voteState.userVote !== null ? (
                  <div style={{fontSize: 11, color: voteState.userVote ? "#00ffc8" : "#ff3366"}}>
                    You voted: {voteState.userVote ? "Continue" : "Stop"}
                  </div>
                ) : voteState.players.includes(me.id) ? (
                  <div style={{display: "flex", gap: 8, justifyContent: "center"}}>
                    <button
                      style={{
                        flex: 1, padding: 10, fontSize: 11, fontWeight: 600,
                        textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 8,
                        border: "1px solid #00ffc844", background: "#0a0f14", color: "#e8f4f0",
                        cursor: "pointer", transition: "all 0.15s",
                      }}
                      onClick={() => handleVote(true)}
                    >
                      Continue
                    </button>
                    <button
                      style={{
                        flex: 1, padding: 10, fontSize: 11, fontWeight: 600,
                        textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 8,
                        border: "1px solid #ff336644", background: "#0a0f14", color: "#ff3366",
                        cursor: "pointer", transition: "all 0.15s",
                      }}
                      onClick={() => handleVote(false)}
                    >
                      Stop
                    </button>
                  </div>
                ) : (
                  <div style={{fontSize: 11, color: "#8fa3b0"}}>
                    Waiting for players to vote…
                  </div>
                )}
              </div>
            )}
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
            width: "90%", maxWidth: 300,
            background: "#111820", border: "1px solid #00ffc844", borderRadius: 14,
            padding: 20, boxShadow: "0 0 32px rgba(0,255,200,0.15), 0 12px 40px rgba(0,0,0,0.6)",
            animation: "slideUp 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          }} onClick={e => e.stopPropagation()}>
            <div style={{
              width: 48, height: 48, borderRadius: 12, margin: "0 auto 12px",
              background: COLORS.find(c => c.id === betInput.color)?.hex ?? "#333",
              boxShadow: `0 0 20px ${COLORS.find(c => c.id === betInput.color)?.glow ?? "#00ffc8"}, inset 0 -3px 10px rgba(0,0,0,0.4)`,
              border: "2px solid #00ffc8",
            }} />
            <h4 style={{margin:"0 0 6px",fontSize:13,textTransform:"uppercase",letterSpacing:"0.1em",color:"#00ffc8",textAlign:"center"}}>
              Bet on {COLORS.find(c => c.id === betInput.color)?.name.toUpperCase()}
            </h4>
            <p style={{margin:"0 0 16px",fontSize:11,color:"#6a8a82",textAlign:"center"}}>
              Available: {me.exp.toLocaleString()} EXP · Current bet: {(bets[betInput.color] || 0).toLocaleString()} EXP
            </p>
            <div style={{position: "relative", marginBottom: 16}}>
              <span style={{position:"absolute",left:14,top:"50%",transform:"translateY(-50%)",fontSize:16,fontWeight:600,color:"#00ffc8"}}>
                EXP
              </span>
              <input
                style={{
                  width: "100%", padding: "14px 14px 14px 42px", fontSize: 22,
                  fontWeight: 600, fontFamily: "inherit", textAlign: "center",
                  color: "#e8f4f0", background: "#0a0f14",
                  border: "2px solid #00ffc844", borderRadius: 10, outline: "none",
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
            <div style={{display: "flex", gap: 8}}>
              <button style={{
                flex: 1, padding: 12, fontSize: 12, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 8,
                border: "1px solid #00ffc844", background: "#0a0f14", color: "#e8f4f0",
                cursor: "pointer", transition: "all 0.15s",
              }} onClick={() => setBetInput(null)}>Cancel</button>
              <button style={{
                flex: 1, padding: 12, fontSize: 12, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.1em", borderRadius: 8,
                border: "none", background: "linear-gradient(90deg,#00ffc8,#00ccff)",
                color: "#0a0f14", cursor: "pointer", transition: "all 0.15s",
                boxShadow: "0 3px 12px rgba(0,255,200,0.3)",
              }} onClick={submitBetInput} disabled={!betInput.inputValue || Number(betInput.inputValue) < 1}>Place Bet</button>
            </div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
        @keyframes float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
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