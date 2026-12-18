/* ---------------- Farm 2D Game Component ---------------- */

import { useEffect, useRef, useState } from 'react';
import { useFarm2D } from '../hooks/useFarm2D';

interface Props {
  me: { id: string; username: string; exp: number; level?: number };
  sendWS: (m: any) => void;
  wsOpen: boolean;
  farmSignal: { nonce: number; type: string; farm?: any; error?: string } | null;
  users: { id: string; username: string }[];
  onClose: () => void;
}

const CROPS: Record<string, { name: string; emoji: string; seedCost: number; qty: number; unitPrice: number; growMs: number }> = {
  carrot: { name: 'Carrot', emoji: '🥕', seedCost: 5, qty: 3, unitPrice: 5, growMs: 60_000 },
  wheat: { name: 'Wheat', emoji: '🌾', seedCost: 15, qty: 4, unitPrice: 11, growMs: 5 * 60_000 },
  corn: { name: 'Corn', emoji: '🌽', seedCost: 40, qty: 3, unitPrice: 38, growMs: 15 * 60_000 },
  pumpkin: { name: 'Pumpkin', emoji: '🎃', seedCost: 100, qty: 2, unitPrice: 165, growMs: 45 * 60_000 },
  melon: { name: 'Golden Melon', emoji: '🍈', seedCost: 250, qty: 1, unitPrice: 920, growMs: 2 * 60 * 60_000 },
  sprout: { name: 'Sprout', emoji: '🌱', seedCost: 5, qty: 2, unitPrice: 6, growMs: 60_000 },
  cabbage: { name: 'Cabbage', emoji: '🥬', seedCost: 12, qty: 3, unitPrice: 9, growMs: 3 * 60_000 },
  eggplant: { name: 'Eggplant', emoji: '🍆', seedCost: 25, qty: 3, unitPrice: 18, growMs: 6 * 60_000 },
  lemon: { name: 'Lemon', emoji: '🍋', seedCost: 45, qty: 2, unitPrice: 40, growMs: 10 * 60_000 },
  tomato: { name: 'Tomato', emoji: '🍅', seedCost: 80, qty: 2, unitPrice: 70, growMs: 8 * 60_000 },
  chili: { name: 'Chili Pepper', emoji: '🌶️', seedCost: 120, qty: 2, unitPrice: 110, growMs: 12 * 60_000 },
  pea: { name: 'Pea', emoji: '🫛', seedCost: 200, qty: 2, unitPrice: 190, growMs: 20 * 60_000 },
  cocoa: { name: 'Cocoa Bean', emoji: '🫘', seedCost: 400, qty: 1, unitPrice: 750, growMs: 30 * 60_000 },
};

const SEEDS: Record<string, { name: string; emoji: string; shopPrice: number; spawnLabel: string; minSeeds: number; maxSeeds: number; rarityId: string }> = {
  sprout: { name: 'Sprout', emoji: '🌱', shopPrice: 3, spawnLabel: '100%', minSeeds: 1, maxSeeds: 5, rarityId: 'default' },
  cabbage: { name: 'Cabbage', emoji: '🥬', shopPrice: 4, spawnLabel: '75%', minSeeds: 1, maxSeeds: 5, rarityId: 'default' },
  eggplant: { name: 'Eggplant', emoji: '🍆', shopPrice: 9, spawnLabel: '55%', minSeeds: 1, maxSeeds: 4, rarityId: 'default' },
  lemon: { name: 'Lemon', emoji: '🍋', shopPrice: 20, spawnLabel: '40%', minSeeds: 1, maxSeeds: 4, rarityId: 'default' },
  carrot: { name: 'Carrot', emoji: '🥕', shopPrice: 2, spawnLabel: '30%', minSeeds: 1, maxSeeds: 3, rarityId: 'default' },
  corn: { name: 'Corn', emoji: '🌽', shopPrice: 20, spawnLabel: '22%', minSeeds: 1, maxSeeds: 3, rarityId: 'default' },
  tomato: { name: 'Tomato', emoji: '🍅', shopPrice: 35, spawnLabel: '15%', minSeeds: 1, maxSeeds: 2, rarityId: 'gold' },
  chili: { name: 'Chili Pepper', emoji: '🌶️', shopPrice: 55, spawnLabel: '10%', minSeeds: 1, maxSeeds: 2, rarityId: 'gold' },
  pea: { name: 'Pea', emoji: '🫛', shopPrice: 95, spawnLabel: '5%', minSeeds: 1, maxSeeds: 2, rarityId: 'ethereal' },
  cocoa: { name: 'Cocoa Bean', emoji: '🫘', shopPrice: 375, spawnLabel: '2%', minSeeds: 1, maxSeeds: 1, rarityId: 'godsent' },
};

const EGGS: Record<string, { name: string; emoji: string; price: number; hatchMs: number; rarityId: string }> = {
  basic: { name: 'Basic Egg', emoji: '🥚', price: 25, hatchMs: 30 * 60_000, rarityId: 'default' },
  exotic: { name: 'Exotic Egg', emoji: '🥚', price: 100, hatchMs: 4 * 60 * 60_000, rarityId: 'gold' },
  mystic: { name: 'Mystic Egg', emoji: '🥚', price: 500, hatchMs: 24 * 60 * 60_000, rarityId: 'ethereal' },
};

const DECORATIONS: Record<string, { name: string; emoji: string; cost: number }> = {
  tree: { name: 'Oak Tree', emoji: '🌳', cost: 30 },
  flowers: { name: 'Flowers', emoji: '🌸', cost: 45 },
  fence: { name: 'Fence', emoji: '🪵', cost: 60 },
  pond: { name: 'Duck Pond', emoji: '🦆', cost: 120 },
  statue: { name: 'Golden Statue', emoji: '🗿', cost: 300 },
};

const RARITIES = [
  { id: 'default', suffix: '', label: 'Normal', priceMult: 1, chance: '76.99%' },
  { id: 'gold', suffix: '_gold', label: 'Gold', priceMult: 2, chance: '20%' },
  { id: 'ethereal', suffix: '_ethereal', label: 'Ethereal', priceMult: 10, chance: '3%' },
  { id: 'godsent', suffix: '_godsent', label: 'Godsent', priceMult: 100, chance: '0.01%' },
] as const;

const PETS: Record<string, { name: string; emoji: string; baseExpPerMin: number }> = {
  cat: { name: 'Cat', emoji: '🐱', baseExpPerMin: 5 },
  dog: { name: 'Dog', emoji: '🐶', baseExpPerMin: 6 },
  chicken: { name: 'Chicken', emoji: '🐔', baseExpPerMin: 5 },
  pig: { name: 'Pig', emoji: '🐖', baseExpPerMin: 8 },
  sheep: { name: 'Sheep', emoji: '🐑', baseExpPerMin: 7 },
  cow: { name: 'Cow', emoji: '🐄', baseExpPerMin: 10 },
  turkey: { name: 'Turkey', emoji: '🦃', baseExpPerMin: 6 },
  alpaca: { name: 'Alpaca', emoji: '🦙', baseExpPerMin: 8 },
  peacock: { name: 'Peacock', emoji: '🦚', baseExpPerMin: 12 },
};

const PET_RARITIES = [
  { id: 'normal', suffix: '', label: 'Normal', chance: '92.9%', expMult: 1 },
  { id: 'gold', suffix: '_gold', label: 'Gold', chance: '5%', expMult: 1.25 },
  { id: 'ethereal', suffix: '_ethereal', label: 'Ethereal', chance: '2%', expMult: 1.5 },
  { id: 'godsent', suffix: '_godsent', label: 'Godsent', chance: '0.1%', expMult: 2 },
] as const;

const PET_SIZES = [
  { id: 'very_small', label: 'Very Small', scale: 0.55 },
  { id: 'small', label: 'Small', scale: 0.75 },
  { id: 'normal', label: 'Normal', scale: 1.0 },
  { id: 'large', label: 'Large', scale: 1.3 },
  { id: 'extra_large', label: 'Extra Large', scale: 1.7 },
] as const;

const LANDSCAPES: Record<string, { name: string; emoji: string; price: number; color: number; roughness?: number; metalness?: number; desc: string }> = {
  dirt: { name: 'Dirt', emoji: '🟤', price: 0, color: 0x8b6b42, roughness: 0.95, desc: 'Default ground. Grasses grow on the edges.' },
  grass: { name: 'Grass', emoji: '🟢', price: 500, color: 0x4cb85c, roughness: 0.9, desc: 'Bushes on the edges, minor grasses inside.' },
  cement: { name: 'Cement', emoji: '⬜', price: 500, color: 0x9aa0a3, roughness: 0.85, metalness: 0.15, desc: 'Stones on the edges, tile markings inside.' },
  barn: { name: 'Barn Floor', emoji: '🪵', price: 1000, color: 0x5d3a1a, roughness: 0.98, desc: 'Barn house at the edge, hay on the edges.' },
};

const PLOT_UNLOCK_COSTS = [40, 80, 120, 160, 200, 240, 280];
const START_PLOTS = 2;
const PLOT_BUILD_MS = 30 * 60_000;

function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function getBagItems(farm: any): Array<{ itemId: string; qty: number }> {
  return farm?.inventory ?? [];
}

function getSeedBagItems(farm: any) {
  return getBagItems(farm).filter((i) => i.itemId.endsWith('_seed'));
}

function getEggBagItems(farm: any) {
  return getBagItems(farm).filter((i) => i.itemId.endsWith('_egg'));
}

function getCropBagItems(farm: any) {
  return getBagItems(farm).filter((i) => CROPS[i.itemId]);
}

export default function FarmGame2D({
  me,
  sendWS,
  wsOpen,
  farmSignal,
  users,
  onClose,
}: Props) {
  const {
    sceneRef,
    farm,
    viewingId,
    panel,
    setPanel,
    bagSelected,
    setBagSelected,
    bagTab,
    setBagTab,
    seedQuantities,
    setSeedQuantities,
    eggQuantities,
    setEggQuantities,
    notice,
    setNotice,
    placingEggId,
    setPlacingEggId,
    placingPetId,
    setPlacingPetId,
    hatchRoulette,
    setHatchRoulette,
    pendingUnlock,
    setPendingUnlock,
    shopTab,
    setShopTab,
  } = useFarm2D(me, sendWS, wsOpen, farmSignal, users, onClose);

  const isMine = viewingId === me.id;
  const [placingDecoId, setPlacingDecoId] = useState<string | null>(null);

  // Debug: track render and sceneRef
  useEffect(() => {
    console.log('[FarmGame2D] Render, farm:', !!farm, 'sceneRef:', sceneRef.current);
  }, [farm, sceneRef.current]);

  if (!farm) {
    return (
      <div className="overlay" onClick={onClose}>
        <div className="modal wide farm-modal">
          <div className="modal-head">
            <h2>🚜 Farm</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <div className="modal-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
            <div ref={sceneRef} style={{ width: '100%', height: '100%' }}>
              <div style={{ color: '#ffd94d', fontSize: 18 }}>Loading farm...</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const f = farm!;
  const now = Date.now();
  const seedResetsAt = (f as any).seedResetsAt ?? now + 5 * 60_000;
  const eggResetsAt = (f as any).eggResetsAt ?? now + 30 * 60_000;

  /* ----- Panel Components (inline to capture scope) ----- */

  function BagPanel() {
    const seedItems = getSeedBagItems(f);
    const eggItems = getEggBagItems(f);
    const cropItems = getCropBagItems(f);

    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🎒 Bag</div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
          {(['seeds', 'eggs', 'crops'] as const).map((tab) => (
            <button key={tab} className={`farm-mini-btn ${bagTab === tab ? 'collect' : ''}`} onClick={() => setBagTab(tab)} style={{ flex: 1 }}>{tab.charAt(0).toUpperCase() + tab.slice(1)}</button>
          ))}
        </div>
        <div style={{ maxHeight: '360px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {(bagTab === 'seeds' ? seedItems : bagTab === 'eggs' ? eggItems : cropItems).map((item: any) => {
            const isSeed = item.itemId.endsWith('_seed');
            const isEgg = item.itemId.endsWith('_egg');
            const cropId = item.itemId.replace('_seed', '').replace('_egg', '');
            const crop = CROPS[cropId];
            const seed = SEEDS[cropId];
            const egg = EGGS[cropId];
            const selected = bagSelected === item.itemId;
            return (
              <button key={item.itemId} className={`farm-seed ${selected ? 'sel' : ''}`} onClick={() => setBagSelected(selected ? null : item.itemId)} style={{ padding: '10px', borderRadius: '10px', minHeight: 0 }}>
                <div style={{ fontSize: 28 }}>{isSeed ? seed?.emoji : isEgg ? egg?.emoji : crop?.emoji ?? '📦'}</div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{isSeed ? seed?.name : isEgg ? egg?.name : crop?.name ?? cropId}</div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>×{item.qty}</div>
              </button>
            );
          })}
        </div>
        {bagSelected && (
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
            {bagSelected.endsWith('_seed') && (
              <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_plant', plotIndex: 0, cropId: bagSelected.replace('_seed', '') })}>Plant</button>
            )}
            {bagSelected.endsWith('_egg') && (
              <button className="farm-mini-btn collect" onClick={() => { setPlacingEggId(bagSelected); onClose(); }}>Place Egg</button>
            )}
            {(CROPS[bagSelected] || bagSelected.endsWith('_crop')) && (
              <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_sell_item', itemId: bagSelected, qty: 1 })}>Sell 1</button>
            )}
          </div>
        )}
      </div>
    );
  }

  function ShopPanel() {
    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🛒 Shop</div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
          {(['eggs', 'seeds', 'decor'] as const).map((tab) => (
            <button key={tab} className={`farm-mini-btn ${shopTab === tab ? 'collect' : ''}`} onClick={() => setShopTab(tab)} style={{ flex: 1 }}>{tab.charAt(0).toUpperCase() + tab.slice(1)}</button>
          ))}
        </div>
        <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
          {shopTab === 'eggs' && <EggShopList />}
          {shopTab === 'seeds' && <SeedShopList />}
          {shopTab === 'decor' && <DecorShopList />}
        </div>
      </div>
    );
  }

  function EggShopList() {
    const listings = f.eggShop?.listings ?? [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {Object.entries(EGGS).map(([eggId, e]) => {
          const listing = listings.find((l: any) => l.eggId === eggId);
          const alreadyBought = !!listing?.bought;
          const inStock = !!listing && !alreadyBought;
          const stock = listing?.qty ?? 0;
          return (
            <div key={eggId} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: inStock ? '#171310' : '#0f0c0a', border: `1px solid ${inStock ? 'var(--border)' : '#333'}`, borderRadius: '10px', opacity: !inStock ? 0.5 : 1 }}>
              <span style={{ fontSize: 26 }}>{e.emoji}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700 }}>{e.name}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>Hatch: {fmtDuration(e.hatchMs)}</div>
              </div>
              {alreadyBought ? <button className="farm-mini-btn" disabled>✓ Bought</button> : inStock ? (
                <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_buy_egg', eggId, qty: 1 })}>Buy · {e.price} EXP</button>
              ) : <span style={{ color: '#666' }}>Unavailable</span>}
            </div>
          );
        })}
      </div>
    );
  }

  function SeedShopList() {
    const listings = f.seedShop?.listings ?? [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {Object.entries(SEEDS).sort((a, b) => a[1].shopPrice - b[1].shopPrice).map(([seedId, s]) => {
          const listing = listings.find((l: any) => l.seedId === seedId);
          const alreadyBought = !!listing?.bought;
          const inStock = !!listing && !alreadyBought;
          const stock = listing?.qty ?? 0;
          return (
            <div key={seedId} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: inStock ? '#171310' : '#0f0c0a', border: `1px solid ${inStock ? 'var(--border)' : '#333'}`, borderRadius: '10px', opacity: !inStock ? 0.5 : 1 }}>
              <span style={{ fontSize: 26 }}>{s.emoji}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700 }}>{s.name}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>Spawn: {s.spawnLabel}</div>
              </div>
              {alreadyBought ? <button className="farm-mini-btn" disabled>✓ Bought</button> : inStock ? (
                <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_buy_seed', seedId, qty: stock })}>Buy {stock} · {s.shopPrice * stock} EXP</button>
              ) : <span style={{ color: '#666' }}>Unavailable</span>}
            </div>
          );
        })}
      </div>
    );
  }

  function DecorShopList() {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {Object.entries(DECORATIONS).map(([id, d]) => (
          <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: '#171310', border: '1px solid var(--border)', borderRadius: '10px' }}>
            <span style={{ fontSize: 26 }}>{d.emoji}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700 }}>{d.name}</div>
            </div>
            <button className="farm-mini-btn collect" onClick={() => { setPlacingDecoId(id); sendWS({ type: 'farm_buy_decoration', decorationId: id }); }}>Buy · {d.cost} EXP</button>
          </div>
        ))}
      </div>
    );
  }

  function SeedShopPanel() {
    const listings = f.seedShop?.listings ?? [];

    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(600px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🌱 Seed Dealer</div>
          <div style={{ fontSize: 13, color: 'var(--muted)', flex: 1, textAlign: 'center' }}>
            ⏳ Restocks in <span style={{ fontWeight: 800, color: '#ffd94d' }}>{fmtDuration(Math.max(0, seedResetsAt - now))}</span>
          </div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {Object.entries(SEEDS).sort((a, b) => a[1].shopPrice - b[1].shopPrice).map(([seedId, s]) => {
            const listing = listings.find((l: any) => l.seedId === seedId);
            const alreadyBought = !!listing?.bought;
            const inStock = !!listing && !alreadyBought;
            const stock = listing?.qty ?? 0;
            const qty = Math.min(Math.max(seedQuantities[seedId] ?? 1, 1), Math.max(stock, 1));
            const rarity = RARITIES.find((r) => r.id === s.rarityId) ?? RARITIES[0];
            const totalPrice = (listing?.pricePerSeed ?? s.shopPrice) * qty;
            const unavailable = !listing || alreadyBought;
            return (
              <div key={seedId} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: (inStock || alreadyBought) ? '#171310' : '#0f0c0a', border: `1px solid ${inStock ? 'var(--border)' : unavailable ? '#444' : '#333'}`, borderRadius: '10px', opacity: unavailable ? 0.5 : 1 }}>
                <span style={{ fontSize: 26 }}>{s.emoji}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 700, color: 'var(--text)' }}>{s.name}</span>
                    <span style={{ fontSize: 10, fontWeight: 800, color: rarity.id === 'default' ? 'var(--muted)' : rarity.id === 'gold' ? '#fbbf24' : rarity.id === 'ethereal' ? '#a78bfa' : '#f59e0b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{rarity.label}</span>
                  </div>
                  {listing ? <span style={{ fontSize: 14, fontWeight: 700, color: inStock ? '#4ade80' : '#666' }}>{inStock ? `×${stock} stock` : '✓ Bought'}</span> : <span style={{ fontSize: 14, fontWeight: 700, color: '#666' }}>Not available this restock</span>}
                </div>
                {alreadyBought ? (
                  <button className="farm-mini-btn" disabled style={{ opacity: 0.5 }}>✓ Bought</button>
                ) : inStock ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button className="farm-mini-btn" onClick={() => setSeedQuantities({ ...seedQuantities, [seedId]: Math.max(1, qty - 1) })} disabled={qty <= 1} style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: qty <= 1 ? 0.4 : 1, borderRadius: 6 }}>−</button>
                    <span style={{ minWidth: 22, textAlign: 'center', fontWeight: 700, fontSize: 14 }}>{qty}</span>
                    <button className="farm-mini-btn" onClick={() => setSeedQuantities({ ...seedQuantities, [seedId]: Math.min(stock, qty + 1) })} disabled={qty >= stock} style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: qty >= stock ? 0.4 : 1, borderRadius: 6 }}>+</button>
                    <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_buy_seed', seedId, qty })} style={{ flex: 1 }} disabled={!inStock}>Buy · {totalPrice} EXP</button>
                  </div>
                ) : (
                  <span style={{ fontSize: 12.5, color: '#666' }}>Unavailable</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function EggShopPanel() {
    const listings = f.eggShop?.listings ?? [];

    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🥚 Egg Dealer</div>
          <div style={{ fontSize: 13, color: 'var(--muted)', flex: 1, textAlign: 'center' }}>
            ⏳ Restocks in <span style={{ fontWeight: 800, color: '#ffd94d' }}>{fmtDuration(Math.max(0, eggResetsAt - now))}</span>
          </div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {Object.entries(EGGS).map(([eggId, e]) => {
            const listing = listings.find((l: any) => l.eggId === eggId);
            const alreadyBought = !!listing?.bought;
            const inStock = !!listing && !alreadyBought;
            const stock = listing?.qty ?? 0;
            const qty = Math.min(Math.max(eggQuantities[eggId] ?? 1, 1), Math.max(stock, 1));
            const rarity = RARITIES.find((r) => r.id === e.rarityId) ?? RARITIES[0];
            const totalPrice = (listing?.pricePerEgg ?? e.price) * qty;
            const unavailable = !listing || alreadyBought;
            return (
              <div key={eggId} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: (inStock || alreadyBought) ? '#171310' : '#0f0c0a', border: `1px solid ${inStock ? 'var(--border)' : unavailable ? '#444' : '#333'}`, borderRadius: '10px', opacity: unavailable ? 0.5 : 1 }}>
                <span style={{ fontSize: 26 }}>{e.emoji}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 700, color: 'var(--text)' }}>{e.name}</span>
                    <span style={{ fontSize: 10, fontWeight: 800, color: rarity.id === 'default' ? 'var(--muted)' : rarity.id === 'gold' ? '#fbbf24' : rarity.id === 'ethereal' ? '#a78bfa' : '#f59e0b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{rarity.label}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>Hatch: {fmtDuration(e.hatchMs)}</div>
                </div>
                {alreadyBought ? (
                  <button className="farm-mini-btn" disabled style={{ opacity: 0.5 }}>✓ Bought</button>
                ) : inStock ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button className="farm-mini-btn" onClick={() => setEggQuantities({ ...eggQuantities, [eggId]: Math.max(1, qty - 1) })} disabled={qty <= 1} style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: qty <= 1 ? 0.4 : 1, borderRadius: 6 }}>−</button>
                    <span style={{ minWidth: 22, textAlign: 'center', fontWeight: 700, fontSize: 14 }}>{qty}</span>
                    <button className="farm-mini-btn" onClick={() => setEggQuantities({ ...eggQuantities, [eggId]: Math.min(stock, qty + 1) })} disabled={qty >= stock} style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: qty >= stock ? 0.4 : 1, borderRadius: 6 }}>+</button>
                    <button className="farm-mini-btn collect" onClick={() => sendWS({ type: 'farm_buy_egg', eggId, qty })} style={{ flex: 1 }} disabled={!inStock}>Buy · {totalPrice} EXP</button>
                  </div>
                ) : (
                  <span style={{ fontSize: 12.5, color: '#666' }}>Unavailable</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function DecorationsPanel() {
    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🏡 Decorations</div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {Object.entries(DECORATIONS).map(([id, d]) => (
            <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: '#171310', border: '1px solid var(--border)', borderRadius: '10px' }}>
              <span style={{ fontSize: 26 }}>{d.emoji}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700 }}>{d.name}</div>
              </div>
              <button className="farm-mini-btn collect" onClick={() => { setPlacingDecoId(id); sendWS({ type: 'farm_buy_decoration', decorationId: id }); }}>Buy · {d.cost} EXP</button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function LandscapeShopPanel() {
    const current = f.currentLandscape ?? 'dirt';

    return (
      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, 92vw)', background: 'rgba(13,17,13,.96)', border: '1px solid var(--border)', borderRadius: '14px', padding: '16px', zIndex: 13, backdropFilter: 'blur(6px)', boxShadow: '0 0 30px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>🌍 Landscape Shop</div>
          <button className="farm-mini-btn" onClick={onClose} style={{ flex: 'none' }}>✕ Close</button>
        </div>
        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {Object.entries(LANDSCAPES).map(([id, l]) => {
            const owned = f.ownedLandscapes?.includes(id) ?? id === 'dirt';
            const selected = current === id;
            return (
              <button key={id} className={`farm-seed ${selected ? 'sel' : ''}`} onClick={() => sendWS({ type: 'farm_select_landscape', landscapeId: id })} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px', width: '100%', textAlign: 'left' }}>
                <span style={{ fontSize: 28 }}>{l.emoji}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{l.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{l.desc}</div>
                </div>
                {owned && current !== id ? (
                  <button className="farm-mini-btn" onClick={(e) => { e.stopPropagation(); sendWS({ type: 'farm_select_landscape', landscapeId: id }); }}>Select</button>
                ) : owned && current === id ? (
                  <span style={{ color: '#4ade80', fontWeight: 700 }}>✓ Active</span>
                ) : (
                  <button className="farm-mini-btn collect" onClick={(e) => { e.stopPropagation(); sendWS({ type: 'farm_buy_landscape', landscapeId: id }); }}>Buy · {l.price} EXP</button>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide farm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>🚜 {isMine ? 'My Farm' : `${f?.ownerUsername ?? 'Farmer'}'s Farm`}</h2>
          <span style={{ fontWeight: 700, color: '#ffd94d', fontSize: 14 }}>⭐ {me.exp} EXP</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="farm-stage">
            <div className="farm-2d-wrap">
              {/* 2D Canvas will be mounted here by FarmScene */}
              <div ref={sceneRef} style={{ width: '100%', height: '100%' }} />
            </div>

            <div className="farm-stage-bar">
              <button className={`farm-tool-btn${panel === 'bag' ? ' sel' : ''}`} onClick={() => setPanel(panel === 'bag' ? null : 'bag')}>🎒 Bag</button>
              <button className={`farm-tool-btn${panel === 'shop' ? ' sel' : ''}`} onClick={() => setPanel(panel === 'shop' ? null : 'shop')}>🛒 Shop</button>
              <button className={`farm-tool-btn${panel === 'decorations' ? ' sel' : ''}`} onClick={() => setPanel(panel === 'decorations' ? null : 'decorations')}>🏡 Decor</button>
              <button className={`farm-tool-btn${panel === 'landscapeshop' ? ' sel' : ''}`} onClick={() => setPanel(panel === 'landscapeshop' ? null : 'landscapeshop')}>🌍 Landscape</button>
            </div>
          </div>

          {/* Panels (rendered inside modal-body) */}
          {panel === 'bag' && isMine && <BagPanel />}
          {panel === 'shop' && isMine && <ShopPanel />}
          {panel === 'seedshop' && isMine && <SeedShopPanel />}
          {panel === 'eggshop' && isMine && <EggShopPanel />}
          {panel === 'decorations' && isMine && <DecorationsPanel />}
          {panel === 'landscapeshop' && isMine && <LandscapeShopPanel />}

          {/* Plot unlock hint */}
          {isMine && f.plotsUnlocked !== undefined && f.plotsUnlocked < 9 && (() => {
            const plotsUnlocked = f.plotsUnlocked!;
            const cost = PLOT_UNLOCK_COSTS[plotsUnlocked - START_PLOTS] ?? 40;
            return (
              <div style={{ position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 10, pointerEvents: 'auto' }}>
                <button
                  className="farm-mini-btn"
                  onClick={() => setPendingUnlock({ kind: 'plot', index: plotsUnlocked, cost, buildMs: PLOT_BUILD_MS })}
                  style={{ background: '#2a1810', borderColor: '#8b5a2b' }}
                >
                  🔓 Unlock Plot {plotsUnlocked + 1} · {cost} EXP
                </button>
              </div>
            );
          })()}

          {/* Notice toast */}
          {notice && (
            <div style={{ position: 'absolute', bottom: 80, left: '50%', transform: 'translateX(-50%)', zIndex: 20, pointerEvents: 'none' }}>
              <div style={{ background: 'rgba(13,17,13,.96)', border: '1px solid #8b5a2b', borderRadius: 8, padding: '10px 16px', color: '#ffd94d', fontWeight: 600, boxShadow: '0 0 20px rgba(0,0,0,0.5)' }}>
                {notice}
              </div>
            </div>
          )}

          {/* Pending unlock modal */}
          {pendingUnlock && (
            <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 30 }}>
              <div style={{ background: 'rgba(13,17,13,.98)', border: '1px solid var(--border)', borderRadius: 12, padding: 20, minWidth: 300 }}>
                <div style={{ fontWeight: 700, marginBottom: 12, color: '#ffd94d' }}>Unlock New Plot</div>
                <div style={{ marginBottom: 16, color: 'var(--text)' }}>
                  Unlock plot {pendingUnlock.index + 1} for <strong>{pendingUnlock.cost} EXP</strong>?
                  <br /><small style={{ color: 'var(--muted)' }}>Build time: {fmtDuration(pendingUnlock.buildMs)}</small>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="farm-mini-btn" onClick={() => setPendingUnlock(null)}>Cancel</button>
                  <button className="farm-mini-btn collect" onClick={() => { sendWS({ type: 'farm_unlock_plot', plotIndex: pendingUnlock.index }); setPendingUnlock(null); }}>Unlock</button>
                </div>
              </div>
            </div>
          )}

          {/* Hatch roulette */}
          {hatchRoulette && (
            <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.85)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 40 }}>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#ffd94d', marginBottom: 20 }}>🎰 Hatching...</div>
              <div style={{ fontSize: 64 }}>{PETS[hatchRoulette.petType]?.emoji ?? '🐾'}</div>
              <div style={{ marginTop: 12, color: hatchRoulette.petRarity === 'gold' ? '#fbbf24' : hatchRoulette.petRarity === 'ethereal' ? '#a78bfa' : hatchRoulette.petRarity === 'godsent' ? '#f59e0b' : 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                {PET_RARITIES.find(r => r.id === hatchRoulette.petRarity)?.label ?? 'Normal'}
              </div>
              <div style={{ marginTop: 8, color: 'var(--muted)' }}>{PETS[hatchRoulette.petType]?.name ?? 'Pet'}</div>
              {!hatchRoulette.landed && <button className="farm-mini-btn collect" style={{ marginTop: 24 }} onClick={() => sendWS({ type: 'farm_collect_pet', eggId: hatchRoulette.eggId })}>Collect</button>}
              {hatchRoulette.landed && <button className="farm-mini-btn" style={{ marginTop: 24 }} onClick={() => setHatchRoulette(null)}>Close</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}