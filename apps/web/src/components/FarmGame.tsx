import { useState, useEffect, useRef } from "react";

export interface FarmSignal { nonce: number; type: string; farm?: any; error?: string; [key: string]: any }

interface Props {
  me: { id: string; username: string; exp: number; level?: number };
  sendWS: (m: any) => void;
  wsOpen: boolean;
  farmSignal: FarmSignal | null;
  users: { id: string; username: string }[];
  onClose: () => void;
}

// Mirrors server/src/lib/farm.ts constants.
const CROPS: Record<string, { name: string; emoji: string; seedCost: number; yieldExp: number; growMs: number }> = {
  carrot: { name: "Carrot", emoji: "🥕", seedCost: 5, yieldExp: 14, growMs: 60_000 },
  wheat: { name: "Wheat", emoji: "🌾", seedCost: 15, yieldExp: 42, growMs: 5 * 60_000 },
  corn: { name: "Corn", emoji: "🌽", seedCost: 40, yieldExp: 115, growMs: 15 * 60_000 },
  pumpkin: { name: "Pumpkin", emoji: "🎃", seedCost: 100, yieldExp: 330, growMs: 45 * 60_000 },
  melon: { name: "Golden Melon", emoji: "🍈", seedCost: 250, yieldExp: 920, growMs: 2 * 60 * 60_000 },
};
const ANIMALS: Record<string, { name: string; emoji: string; cost: number; productEmoji: string; productValue: number; intervalMs: number }> = {
  chicken: { name: "Chicken", emoji: "🐔", cost: 50, productEmoji: "🥚", productValue: 26, intervalMs: 10 * 60_000 },
  cow: { name: "Cow", emoji: "🐄", cost: 200, productEmoji: "🥛", productValue: 95, intervalMs: 30 * 60_000 },
  pig: { name: "Pig", emoji: "🐖", cost: 500, productEmoji: "🍄", productValue: 270, intervalMs: 60 * 60_000 },
};
const DECORATIONS: Record<string, { name: string; emoji: string; cost: number }> = {
  tree: { name: "Oak Tree", emoji: "🌳", cost: 30 },
  flowers: { name: "Flowers", emoji: "🌸", cost: 45 },
  fence: { name: "Fence", emoji: "🪵", cost: 60 },
  pond: { name: "Duck Pond", emoji: "🦆", cost: 120 },
  statue: { name: "Golden Statue", emoji: "🗿", cost: 300 },
};
const PLOT_UNLOCK_COSTS = [25, 50, 85, 130, 190, 270, 380, 520, 700, 950]; // plots 6..15
const ANIMAL_UNLOCK_COSTS = [150, 300, 550, 900]; // pens 2..5
const START_PLOTS = 6;
const START_ANIMAL_SLOTS = 2;

function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export default function FarmGame({ me, sendWS, wsOpen, farmSignal, users, onClose }: Props) {
  const [farm, setFarm] = useState<any | null>(null);
  const [viewingId, setViewingId] = useState<string>(me.id);
  const [selectedCrop, setSelectedCrop] = useState<string>("carrot");
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const handledNonceRef = useRef(0);
  const viewingRef = useRef(me.id);
  viewingRef.current = viewingId;

  // Tick growth bars / timers locally; the server stays authoritative on actions.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (wsOpen) sendWS({ type: "farm_get_state", ownerId: viewingRef.current });
  }, [wsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!farmSignal || farmSignal.nonce === handledNonceRef.current) return;
    handledNonceRef.current = farmSignal.nonce;
    if (farmSignal.type === "farm_state" && farmSignal.farm) {
      setFarm(farmSignal.farm);
      setNotice(null);
    } else if (farmSignal.type === "farm_error" && farmSignal.error) {
      setNotice(farmSignal.error);
    }
  }, [farmSignal]);

  const viewFarm = (ownerId: string) => {
    setViewingId(ownerId);
    setFarm(null);
    setNotice(null);
    if (wsOpen) sendWS({ type: "farm_get_state", ownerId });
  };

  const isMine = !!farm && farm.ownerId === me.id;

  const plotProgress = (p: any): number => {
    if (!p.plantedAt || !p.readyAt || p.readyAt <= p.plantedAt) return p.cropId ? 1 : 0;
    return Math.min(1, Math.max(0, (now - p.plantedAt) / (p.readyAt - p.plantedAt)));
  };

  const onPlotClick = (p: any) => {
    if (!farm || !isMine) return;
    if (!p.unlocked) {
      if (p.index === farm.unlockedPlots) sendWS({ type: "farm_unlock_plot", plotIndex: p.index });
      return;
    }
    if (!p.cropId) sendWS({ type: "farm_plant", plotIndex: p.index, cropId: selectedCrop });
    else if (p.readyAt && p.readyAt <= now) sendWS({ type: "farm_harvest", plotIndex: p.index });
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide farm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>🚜 {isMine ? "My Farm" : `${farm?.ownerUsername ?? "Farmer"}'s Farm`}</h2>
          <span className="farm-exp">⭐ {me.exp} EXP</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="farm-toolbar">
            <label>
              Visit:{" "}
              <select className="farm-select" value={viewingId} onChange={(e) => viewFarm(e.target.value)}>
                <option value={me.id}>My farm</option>
                {users.filter((u) => u.id !== me.id).map((u) => (
                  <option key={u.id} value={u.id}>{u.username}</option>
                ))}
              </select>
            </label>
            {!isMine && <span className="farm-hint">💧 Water growing crops to earn +2 EXP</span>}
          </div>

          {notice && <div className="notice error farm-notice">{notice}</div>}

          {!farm ? (
            <div className="farm-loading">Loading farm…</div>
          ) : (
            <>
              {isMine && (
                <div className="farm-shop">
                  <div className="farm-shop-title">Seeds — pick one, then click a plot</div>
                  <div className="farm-seeds">
                    {Object.entries(CROPS).map(([id, c]) => (
                      <button
                        key={id}
                        className={`farm-seed${selectedCrop === id ? " sel" : ""}`}
                        onClick={() => setSelectedCrop(id)}
                      >
                        <span className="farm-seed-emoji">{c.emoji}</span>
                        <span className="farm-seed-name">{c.name}</span>
                        <span className="farm-seed-meta">{c.seedCost} → {c.yieldExp} EXP · {fmtDuration(c.growMs)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="farm-plots">
                {farm.plots.map((p: any) => {
                  const crop = p.cropId ? CROPS[p.cropId] : null;
                  const ready = !!p.cropId && !!p.readyAt && p.readyAt <= now;
                  const prog = plotProgress(p);
                  const stage = !p.cropId ? "" : ready ? crop!.emoji : prog < 0.34 ? "🌱" : prog < 0.75 ? "🌿" : crop!.emoji;
                  return (
                    <div
                      key={p.index}
                      className={`farm-plot${ready ? " ready" : ""}${!p.unlocked ? " locked" : ""}`}
                      onClick={() => onPlotClick(p)}
                      title={!p.unlocked ? "Locked" : !p.cropId ? (isMine ? `Plant ${CROPS[selectedCrop].name}` : "Empty plot") : ready ? (isMine ? "Harvest!" : "Ready!") : `${crop!.name} growing`}
                    >
                      {!p.unlocked ? (
                        <>
                          <span className="farm-plot-emoji">🔒</span>
                          {isMine && p.index === farm.unlockedPlots && (
                            <span className="farm-plot-cost">Buy {PLOT_UNLOCK_COSTS[p.index - START_PLOTS] ?? ""} EXP</span>
                          )}
                        </>
                      ) : !p.cropId ? (
                        <>
                          <span className="farm-plot-emoji soil">🟫</span>
                          {isMine && <span className="farm-plot-sub">Plant</span>}
                        </>
                      ) : (
                        <>
                          <span className="farm-plot-emoji">{stage}</span>
                          {ready ? (
                            <span className="farm-plot-sub ready-txt">{isMine ? "Harvest!" : "Ready!"}</span>
                          ) : (
                            <>
                              <span className="farm-bar"><span className="farm-bar-fill" style={{ width: `${Math.round(prog * 100)}%` }} /></span>
                              <span className="farm-plot-sub">{fmtDuration((p.readyAt ?? now) - now)}{p.watered ? " 💧" : ""}</span>
                            </>
                          )}
                          {!ready && !p.watered && (
                            <button
                              className="farm-water-btn"
                              onClick={(e) => { e.stopPropagation(); sendWS({ type: "farm_water", ownerId: farm.ownerId, plotIndex: p.index }); }}
                            >
                              💧 Water
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="farm-section-title">🐄 Animal pens</div>
              <div className="farm-animals">
                {farm.animals.map((a: any) => {
                  const animal = a.animalId ? ANIMALS[a.animalId] : null;
                  const ready = !!animal && !!a.readyAt && a.readyAt <= now;
                  return (
                    <div key={a.slot} className={`farm-animal${ready ? " ready" : ""}${!a.unlocked ? " locked" : ""}`}>
                      {!a.unlocked ? (
                        <>
                          <span className="farm-plot-emoji">🔒</span>
                          {isMine && a.slot === farm.unlockedAnimalSlots && (
                            <button className="farm-mini-btn" onClick={() => sendWS({ type: "farm_unlock_animal_slot", slotIndex: a.slot })}>
                              Buy {ANIMAL_UNLOCK_COSTS[a.slot - START_ANIMAL_SLOTS]} EXP
                            </button>
                          )}
                        </>
                      ) : !animal ? (
                        isMine ? (
                          <>
                            <span className="farm-plot-emoji">🛖</span>
                            <span className="farm-animal-buy">
                              {Object.entries(ANIMALS).map(([id, an]) => (
                                <button key={id} className="farm-mini-btn" onClick={() => sendWS({ type: "farm_buy_animal", slotIndex: a.slot, animalId: id })}>
                                  {an.emoji} {an.cost}
                                </button>
                              ))}
                            </span>
                          </>
                        ) : (
                          <span className="farm-plot-emoji">🛖</span>
                        )
                      ) : (
                        <>
                          <span className="farm-plot-emoji">{animal.emoji}</span>
                          {ready ? (
                            isMine ? (
                              <button className="farm-mini-btn collect" onClick={() => sendWS({ type: "farm_collect", slotIndex: a.slot })}>
                                {animal.productEmoji} Collect +{animal.productValue}
                              </button>
                            ) : (
                              <span className="farm-plot-sub ready-txt">Ready!</span>
                            )
                          ) : (
                            <span className="farm-plot-sub">{animal.productEmoji} in {fmtDuration((a.readyAt ?? now) - now)}</span>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="farm-section-title">🌳 Decorations</div>
              <div className="farm-decorations">
                {Object.entries(farm.decorations ?? {}).filter(([, n]: any) => Number(n) > 0).length === 0 ? (
                  <span className="farm-hint">None yet — put some lipstick on this farm.</span>
                ) : (
                  Object.entries(farm.decorations ?? {})
                    .filter(([, n]: any) => Number(n) > 0)
                    .map(([id, n]: any) => (
                      <span key={id} className="farm-deco-owned">{DECORATIONS[id]?.emoji ?? "✨"} ×{Number(n)}</span>
                    ))
                )}
              </div>
              {isMine && (
                <div className="farm-seeds">
                  {Object.entries(DECORATIONS).map(([id, d]) => (
                    <button key={id} className="farm-seed" onClick={() => sendWS({ type: "farm_buy_decoration", decorationId: id })}>
                      <span className="farm-seed-emoji">{d.emoji}</span>
                      <span className="farm-seed-name">{d.name}</span>
                      <span className="farm-seed-meta">{d.cost} EXP</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
