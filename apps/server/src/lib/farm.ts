import { q, withTx } from "./db.js";
import { hub, type Conn } from "./hub.js";
import { levelForExp } from "./config.js";
import { awardExp } from "./exp.js";

/**
 * Farmville-lite farming (server-authoritative, DB-backed).
 *
 * Crops, seeds, decorations, landscapes: as before.
 * Pets/pens are REMOVED. Replaced by an Egg Dealer: buy eggs (basic/exotic/mystic),
 * place one egg per rarity on the farm, wait for it to hatch, then collect the pet
 * for EXP. Pets generate EXP per minute; uncollected EXP decays 1% per minute.
 * Growth is lazy: eggs store a ready-at timestamp; maturity is computed on read.
 * Every EXP movement carries a dedupe key.
 */

interface CropDef { name: string; emoji: string; seedCost: number; qty: number; unitPrice: number; growMs: number }
export const CROPS: Record<string, CropDef> = {
  carrot: { name: "Carrot", emoji: "🥕", seedCost: 5, qty: 3, unitPrice: 5, growMs: 60_000 },
  wheat: { name: "Wheat", emoji: "🌾", seedCost: 15, qty: 4, unitPrice: 11, growMs: 5 * 60_000 },
  corn: { name: "Corn", emoji: "🌽", seedCost: 40, qty: 3, unitPrice: 38, growMs: 15 * 60_000 },
  pumpkin: { name: "Pumpkin", emoji: "🎃", seedCost: 100, qty: 2, unitPrice: 165, growMs: 45 * 60_000 },
  melon: { name: "Golden Melon", emoji: "🍈", seedCost: 250, qty: 1, unitPrice: 920, growMs: 2 * 60 * 60_000 },
  sprout: { name: "Sprout", emoji: "🌱", seedCost: 5, qty: 2, unitPrice: 6, growMs: 60_000 },
  cabbage: { name: "Cabbage", emoji: "🥬", seedCost: 12, qty: 3, unitPrice: 9, growMs: 3 * 60_000 },
  eggplant: { name: "Eggplant", emoji: "🍆", seedCost: 25, qty: 3, unitPrice: 18, growMs: 6 * 60_000 },
  lemon: { name: "Lemon", emoji: "🍋", seedCost: 45, qty: 2, unitPrice: 40, growMs: 10 * 60_000 },
  tomato: { name: "Tomato", emoji: "🍅", seedCost: 80, qty: 2, unitPrice: 70, growMs: 8 * 60_000 },
  chili: { name: "Chili Pepper", emoji: "🌶️", seedCost: 120, qty: 2, unitPrice: 110, growMs: 12 * 60_000 },
  pea: { name: "Pea", emoji: "🫛", seedCost: 200, qty: 2, unitPrice: 190, growMs: 20 * 60_000 },
  cocoa: { name: "Cocoa Bean", emoji: "🫘", seedCost: 400, qty: 1, unitPrice: 750, growMs: 30 * 60_000 },
};

/** Seed-shop catalog (Shop Keeper): each type spawns per 5-min restock at its rate with a rolled seed count. */
export interface SeedDef { name: string; emoji: string; shopPrice: number; spawnRate: number; minSeeds: number; maxSeeds: number }
export const SEEDS: Record<string, SeedDef> = {
  sprout: { name: "Sprout", emoji: "🌱", shopPrice: 5, spawnRate: 1, minSeeds: 1, maxSeeds: 5 },
  cabbage: { name: "Cabbage", emoji: "🥬", shopPrice: 12, spawnRate: 0.75, minSeeds: 1, maxSeeds: 5 },
  eggplant: { name: "Eggplant", emoji: "🍆", shopPrice: 25, spawnRate: 0.55, minSeeds: 1, maxSeeds: 4 },
  lemon: { name: "Lemon", emoji: "🍋", shopPrice: 45, spawnRate: 0.4, minSeeds: 1, maxSeeds: 4 },
  carrot: { name: "Carrot", emoji: "🥕", shopPrice: 8, spawnRate: 0.3, minSeeds: 1, maxSeeds: 3 },
  corn: { name: "Corn", emoji: "🌽", shopPrice: 55, spawnRate: 0.22, minSeeds: 1, maxSeeds: 3 },
  tomato: { name: "Tomato", emoji: "🍅", shopPrice: 80, spawnRate: 0.15, minSeeds: 1, maxSeeds: 2 },
  chili: { name: "Chili Pepper", emoji: "🌶️", shopPrice: 120, spawnRate: 0.1, minSeeds: 1, maxSeeds: 2 },
  pea: { name: "Pea", emoji: "🫛", shopPrice: 200, spawnRate: 0.05, minSeeds: 1, maxSeeds: 2 },
  cocoa: { name: "Cocoa Bean", emoji: "🫘", shopPrice: 400, spawnRate: 0.02, minSeeds: 1, maxSeeds: 1 },
};
export const SEED_SHOP_WINDOW_MS = 5 * 60_000;

/** Landscape/ground skins: default dirt is free; others purchasable. */
export interface LandscapeDef { id: string; name: string; emoji: string; price: number; color: number; roughness?: number; metalness?: number }
export const LANDSCAPES: Record<string, LandscapeDef> = {
  dirt: { id: "dirt", name: "Dirt", emoji: "🟤", price: 0, color: 0x97744f, roughness: 0.95 },
  grass: { id: "grass", name: "Grass", emoji: "🟢", price: 500, color: 0x4cb85c, roughness: 0.9 },
  cement: { id: "cement", name: "Cement", emoji: "⬜", price: 500, color: 0x9aa0a3, roughness: 0.85, metalness: 0.15 },
  barn: { id: "barn", name: "Barn Floor", emoji: "🪵", price: 500, color: 0x8a5f3c, roughness: 0.98 },
};

/** ============ EGG DEALER ============ */

export interface EggDef { id: string; name: string; emoji: string; price: number; hatchMs: number; spawnRate: number; hatchTable: Array<{ petId: string; chance: number }>; qty3Chance: number }
export const EGGS: Record<string, EggDef> = {
  basic: {
    id: "basic", name: "Basic Egg", emoji: "🥚", price: 25, hatchMs: 30 * 60_000,
    spawnRate: 0.80, qty3Chance: 0,
    hatchTable: [
      { petId: "cat", chance: 0.03 },
      { petId: "dog", chance: 0.10 },
      { petId: "chicken", chance: 0.87 },
    ],
  },
  exotic: {
    id: "exotic", name: "Exotic Egg", emoji: "🥚", price: 100, hatchMs: 4 * 60 * 60_000,
    spawnRate: 0.15, qty3Chance: 0.20,
    hatchTable: [
      { petId: "pig", chance: 0.87 },
      { petId: "sheep", chance: 0.10 },
      { petId: "cow", chance: 0.03 },
    ],
  },
  mystic: {
    id: "mystic", name: "Mystic Egg", emoji: "🥚", price: 500, hatchMs: 24 * 60 * 60_000,
    spawnRate: 0.08, qty3Chance: 0.10,
    hatchTable: [
      { petId: "turkey", chance: 0.87 },
      { petId: "alpaca", chance: 0.10 },
      { petId: "peacock", chance: 0.03 },
    ],
  },
};
export const EGG_SHOP_WINDOW_MS = 30 * 60_000;

export interface PetDef { id: string; name: string; emoji: string; baseExpPerMin: number }
export const PETS: Record<string, PetDef> = {
  cat: { id: "cat", name: "Cat", emoji: "🐱", baseExpPerMin: 5 },
  dog: { id: "dog", name: "Dog", emoji: "🐶", baseExpPerMin: 6 },
  chicken: { id: "chicken", name: "Chicken", emoji: "🐔", baseExpPerMin: 5 },
  pig: { id: "pig", name: "Pig", emoji: "🐖", baseExpPerMin: 8 },
  sheep: { id: "sheep", name: "Sheep", emoji: "🐑", baseExpPerMin: 7 },
  cow: { id: "cow", name: "Cow", emoji: "🐄", baseExpPerMin: 10 },
  turkey: { id: "turkey", name: "Turkey", emoji: "🦃", baseExpPerMin: 6 },
  alpaca: { id: "alpaca", name: "Alpaca", emoji: "🦙", baseExpPerMin: 8 },
  peacock: { id: "peacock", name: "Peacock", emoji: "🦚", baseExpPerMin: 12 },
};

export const PET_SIZES: Array<{ id: string; label: string; chance: number }> = [
  { id: "very_small", label: "Very Small", chance: 0.15 },
  { id: "small", label: "Small", chance: 0.25 },
  { id: "normal", label: "Normal", chance: 0.40 },
  { id: "large", label: "Large", chance: 0.15 },
  { id: "extra_large", label: "Extra Large", chance: 0.05 },
];

export interface PetRarityDef { id: string; suffix: string; label: string; chance: number; expMult: number }
export const PET_RARITIES: PetRarityDef[] = [
  { id: "normal", suffix: "", label: "Normal", chance: 0.929, expMult: 1.00 },
  { id: "gold", suffix: "_gold", label: "Gold", chance: 0.05, expMult: 1.25 },
  { id: "ethereal", suffix: "_ethereal", label: "Ethereal", chance: 0.02, expMult: 1.50 },
  { id: "godsent", suffix: "_godsent", label: "Godsent", chance: 0.001, expMult: 2.00 },
];

function seededRand(str: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedShopWindowStart(now = Date.now()): number {
  return Math.floor(now / SEED_SHOP_WINDOW_MS) * SEED_SHOP_WINDOW_MS;
}

/** Deterministic listings for a restock window — same for everyone, recomputed to validate buys. Tracks remaining stock globally. */
export async function seedShopListings(windowStart: number): Promise<Array<{ seedId: string; qty: number; pricePerSeed: number; totalPrice: number }>> {
  const out: Array<{ seedId: string; qty: number; pricePerSeed: number; totalPrice: number }> = [];
  for (const [seedId, s] of Object.entries(SEEDS)) {
    const rnd = seededRand(`${windowStart}:${seedId}`);
    if (rnd() > s.spawnRate) continue;
    const initialQty = s.minSeeds + Math.floor(rnd() * (s.maxSeeds - s.minSeeds + 1));
    // Ensure stock row exists for this window/seed
    await q(
      `INSERT INTO farm_seed_shop_stock(window_start, seed_id, initial_qty, remaining_qty) VALUES($1,$2,$3,$4) ON CONFLICT (window_start, seed_id) DO NOTHING`,
      [windowStart, seedId, initialQty, initialQty]
    );
    const stockRow = (await q(`SELECT remaining_qty FROM farm_seed_shop_stock WHERE window_start = $1 AND seed_id = $2`, [windowStart, seedId])).rows[0];
    const remaining = Number(stockRow?.remaining_qty ?? initialQty);
    out.push({ seedId, qty: remaining, pricePerSeed: s.shopPrice, totalPrice: s.shopPrice * remaining });
  }
  return out;
}

export function eggShopWindowStart(now = Date.now()): number {
  return Math.floor(now / EGG_SHOP_WINDOW_MS) * EGG_SHOP_WINDOW_MS;
}

/** Deterministic egg listings for a restock window. */
export function eggShopListings(windowStart: number): Array<{ eggId: string; qty: number; pricePerEgg: number; totalPrice: number }> {
  const out: Array<{ eggId: string; qty: number; pricePerEgg: number; totalPrice: number }> = [];
  for (const [eggId, e] of Object.entries(EGGS)) {
    const rnd = seededRand(`${windowStart}:egg:${eggId}`);
    if (rnd() > e.spawnRate) continue;
    let qty: number;
    if (e.qty3Chance > 0 && rnd() < e.qty3Chance) {
      qty = 3;
    } else {
      qty = 1 + Math.floor(rnd() * 2);
    }
    out.push({ eggId, qty, pricePerEgg: e.price, totalPrice: e.price * qty });
  }
  return out;
}

/** Roll which pet hatches from an egg type, per its hatch table. */
export function rollPet(eggId: string): string {
  const egg = EGGS[eggId];
  if (!egg) throw new Error("Unknown egg type.");
  const rnd = Math.random();
  let cum = 0;
  for (const entry of egg.hatchTable) {
    cum += entry.chance;
    if (rnd < cum) return entry.petId;
  }
  return egg.hatchTable[egg.hatchTable.length - 1].petId;
}

/** Roll a pet size. Normal has the highest rate; very small / extra large diminish. */
export function rollPetSize(): string {
  const rnd = Math.random();
  let cum = 0;
  for (const s of PET_SIZES) {
    cum += s.chance;
    if (rnd < cum) return s.id;
  }
  return "normal";
}

/** Roll pet rarity. Normal default; gold/ethereal/godsent boost EXP per minute. */
export function rollPetRarity(): PetRarityDef {
  const rnd = Math.random();
  let cum = 0;
  for (const r of PET_RARITIES) {
    cum += r.chance;
    if (rnd < cum) return r;
  }
  return PET_RARITIES[0];
}

/** Compute collectable EXP for a hatched pet: base * minutes * rarityMult * 0.99^minutes (1% decay/min). */
export function computePetExp(baseExpPerMin: number, rarityMult: number, minutesSinceHatch: number): number {
  const m = Math.max(0, Math.floor(minutesSinceHatch));
  if (m < 1) return 0;
  const raw = m * baseExpPerMin * rarityMult;
  const decay = Math.pow(0.99, m);
  return Math.floor(raw * decay);
}

/** Harvest rarity rolls (per unit): default 76.99% ×1, gold 20% ×2, ethereal 3% ×10, godsent 0.01% ×100. Bag stacks are keyed by crop + rarity suffix. */
export interface RarityDef { id: string; suffix: string; priceMult: number }
export const RARITIES: RarityDef[] = [
  { id: "default", suffix: "", priceMult: 1 },
  { id: "gold", suffix: "_gold", priceMult: 2 },
  { id: "ethereal", suffix: "_ethereal", priceMult: 10 },
  { id: "godsent", suffix: "_godsent", priceMult: 100 },
];
export const WATER_BOOST_COST = 5;
export const WATER_BOOST_MAX = 1;
export function rollRarity(boost = 0): RarityDef {
  const shift = Math.min(Math.max(boost, 0), WATER_BOOST_MAX) * 0.0001;
  const roll = Math.random();
  if (roll < 0.0001 + shift) return RARITIES[3];
  if (roll < 0.0301 + shift) return RARITIES[2];
  if (roll < 0.2301 + shift) return RARITIES[1];
  return RARITIES[0];
}
export function parseBagItem(itemId: string): { unitPrice: number; rarity: RarityDef } | null {
  // Eggs are placed, not sold.
  if (itemId.startsWith("egg_")) return null;
  let base = itemId;
  let rarity = RARITIES[0];
  for (const r of RARITIES) {
    if (r.suffix && itemId.endsWith(r.suffix)) { base = itemId.slice(0, -r.suffix.length); rarity = r; break; }
  }
  const crop = CROPS[base];
  if (crop) return { unitPrice: crop.unitPrice, rarity };
  return null;
}

interface DecoDef { name: string; emoji: string; cost: number }
export const DECORATIONS: Record<string, DecoDef> = {
  tree: { name: "Oak Tree", emoji: "🌳", cost: 30 },
  flowers: { name: "Flowers", emoji: "🌸", cost: 45 },
  fence: { name: "Fence", emoji: "🪵", cost: 60 },
  pond: { name: "Duck Pond", emoji: "🦆", cost: 120 },
  statue: { name: "Golden Statue", emoji: "🗿", cost: 300 },
};

export interface DecoInstance { x: number; z: number }
const DECO_BOUNDS = { minX: -11.5, maxX: 14.5, minZ: -7.4, maxZ: 7.4 };
function defaultDecoPos(slot: number): DecoInstance {
  const row = Math.floor(slot / 4), col = slot % 4;
  return { x: 6.8 + col * 2.3, z: -6.2 + row * 2.3 };
}
function clampDecoPos(x: number, z: number): DecoInstance {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    x: r2(Math.min(DECO_BOUNDS.maxX, Math.max(DECO_BOUNDS.minX, x))),
    z: r2(Math.min(DECO_BOUNDS.maxZ, Math.max(DECO_BOUNDS.minZ, z))),
  };
}
function normalizeDecorations(raw: any): Record<string, DecoInstance[]> {
  const out: Record<string, DecoInstance[]> = {};
  let slot = 0;
  for (const id of Object.keys(DECORATIONS)) {
    const v = raw?.[id];
    if (Array.isArray(v)) {
      out[id] = v.map((p: any) => {
        const x = Number(p?.x), z = Number(p?.z);
        return Number.isFinite(x) && Number.isFinite(z) ? clampDecoPos(x, z) : defaultDecoPos(slot++);
      });
    } else if (typeof v === "number" && v > 0) {
      const arr: DecoInstance[] = [];
      for (let k = 0; k < Math.floor(v); k++) arr.push(defaultDecoPos(slot++));
      out[id] = arr;
    } else {
      out[id] = [];
    }
  }
  return out;
}

export const PLOT_COUNT = 9;
export const START_PLOTS = 2;
const PLOT_UNLOCK_COSTS = [40, 80, 120, 160, 200, 240, 280];
const OLD_PLOT_UNLOCK_COSTS = [25, 50, 85, 130, 190, 270, 380, 520, 700, 950];
export const PLOT_BUILD_MS = 30 * 60_000;
const WATER_REWARD = 2;

function toMs(v: any): number | null {
  if (!v) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function farmError(conn: Conn, message: string) {
  hub.send(conn, { type: "farm_error", error: message });
}

function pushExp(userId: string, r?: { exp: number; level: number }) {
  if (r) hub.broadcastUser(userId, { type: "exp", exp: r.exp, level: r.level, awarded: 0, leveledUp: false, unlocked: [] });
}

async function adjustLocked(c: any, userId: string, amount: number, reason: string, dedupeKey: string) {
  const locked = (await c.query(`SELECT exp, level FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!locked) throw new Error("User not found.");
  const ins = await c.query(
    `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key) VALUES($1,$2,$3,$4)
     ON CONFLICT (dedupe_key) DO NOTHING`, [userId, amount, reason, dedupeKey]);
  if ((ins.rowCount ?? 0) === 0) return { exp: locked.exp, level: locked.level };
  const newExp = locked.exp + amount;
  if (newExp < 0) throw Object.assign(new Error("INSUFFICIENT_EXP"), { code: "INSUFFICIENT_EXP" });
  const lvl = levelForExp(newExp);
  await c.query(`UPDATE users SET exp = $2, level = $3, updated_at = now() WHERE id = $1`, [userId, newExp, lvl.level]);
  if (amount > 0) {
    await c.query(`INSERT INTO channel_memberships(user_id,channel_id) SELECT $1,id FROM channels WHERE required_exp <= $2 ON CONFLICT DO NOTHING`,
      [userId, newExp]);
  }
  return { exp: newExp, level: lvl.level };
}

async function ensureFarm(userId: string): Promise<void> {
  await q(`ALTER TABLE farm_seed_shop_buys ADD COLUMN IF NOT EXISTS qty INTEGER NOT NULL DEFAULT 1`);
  await q(
    `INSERT INTO farm_state(user_id, unlocked_plots, unlocked_animal_slots, layout_v2, decorations, owned_landscapes, current_landscape) VALUES($1,$2,$3,true,'{}','{}','dirt') ON CONFLICT DO NOTHING`,
    [userId, START_PLOTS, 1]);
  await q(`INSERT INTO farm_plots(user_id,plot_index) SELECT $1, g FROM generate_series(0,$2) g ON CONFLICT DO NOTHING`,
    [userId, PLOT_COUNT - 1]);
}

async function reconcileFarm(userId: string): Promise<Array<{ exp: number; level: number }>> {
  const pushes: Array<{ exp: number; level: number }> = [];
  try {
    const st = (await q(
      `SELECT unlocked_plots, unlocked_animal_slots, layout_v2 FROM farm_state WHERE user_id = $1`, [userId])).rows[0];
    if (st && !st.layout_v2) {
      if (st.unlocked_plots > START_PLOTS) {
        for (let idx = START_PLOTS; idx < Math.min(st.unlocked_plots, 16); idx++) {
          const buy = (await q(
            `SELECT amount FROM experience_transactions WHERE dedupe_key = $1`, [`farm:unlock:plot:${userId}:${idx}`])).rows[0];
          if (buy) pushes.push(await awardExp(userId, -Number(buy.amount), "farm_plot_refund", `farm:plotrefund:v2:${userId}:${idx}`));
        }
        await q(`UPDATE farm_state SET unlocked_plots = $2 WHERE user_id = $1`, [userId, START_PLOTS]);
      }
      const extraCrops = (await q(
        `SELECT plot_index, crop_id, planted_at FROM farm_plots WHERE user_id = $1 AND plot_index >= $2 AND crop_id IS NOT NULL`,
        [userId, START_PLOTS])).rows;
      for (const r of extraCrops) {
        const crop = CROPS[r.crop_id];
        if (crop) pushes.push(await awardExp(userId, crop.seedCost, "farm_plot_refund", `farm:plotreset:v2:${userId}:${r.plot_index}:${toMs(r.planted_at) ?? 0}`));
        await q(`UPDATE farm_plots SET crop_id = NULL, planted_at = NULL, ready_at = NULL, watered = false WHERE user_id = $1 AND plot_index = $2`,
          [userId, r.plot_index]);
      }
      await q(`UPDATE farm_state SET layout_v2 = true WHERE user_id = $1`, [userId]);
    }
    if (st && st.unlocked_plots > PLOT_COUNT) {
      for (let idx = PLOT_COUNT; idx < Math.min(st.unlocked_plots, 16); idx++) {
        const cost = OLD_PLOT_UNLOCK_COSTS[idx - 6];
        if (cost) pushes.push(await awardExp(userId, cost, "farm_plot_refund", `farm:plotrefund:${userId}:${idx}`));
      }
      await q(`UPDATE farm_state SET unlocked_plots = $2 WHERE user_id = $1`, [userId, PLOT_COUNT]);
    }
    const strayCrops = (await q(
      `SELECT plot_index, crop_id, planted_at FROM farm_plots WHERE user_id = $1 AND plot_index >= $2 AND crop_id IS NOT NULL`,
      [userId, PLOT_COUNT])).rows;
    for (const r of strayCrops) {
      const crop = CROPS[r.crop_id];
      if (crop) pushes.push(await awardExp(userId, crop.seedCost, "farm_plot_refund", `farm:plotreset:${userId}:${r.plot_index}:${toMs(r.planted_at) ?? 0}`));
      await q(`UPDATE farm_plots SET crop_id = NULL, planted_at = NULL, ready_at = NULL, watered = false WHERE user_id = $1 AND plot_index = $2`,
        [userId, r.plot_index]);
    }
  } catch { /* reconcile is best-effort */ }
  return pushes;
}

async function snapshot(ownerId: string) {
  await ensureFarm(ownerId);
  const pushes = await reconcileFarm(ownerId).catch(() => [] as Array<{ exp: number; level: number }>);
  for (const p of pushes) pushExp(ownerId, p);
  const st = (await q(
    `SELECT f.unlocked_plots, f.decorations, f.home_layout, f.owned_landscapes, f.current_landscape, u.username
     FROM farm_state f JOIN users u ON u.id = f.user_id WHERE f.user_id = $1`, [ownerId])).rows[0];
  if (!st) return null;
  const plots = (await q(
    `SELECT plot_index, crop_id, planted_at, ready_at, watered, unlock_ready_at, water_boost FROM farm_plots WHERE user_id = $1 AND plot_index < ${PLOT_COUNT} ORDER BY plot_index ASC`, [ownerId])).rows;
  const bagRows = (await q(
    `SELECT item_id, qty FROM farm_inventory WHERE user_id = $1 AND qty > 0`, [ownerId])).rows;
  const bag: Record<string, number> = {};
  for (const r of bagRows) bag[r.item_id] = Number(r.qty);
  const windowStart = seedShopWindowStart();
  const boughtRows = (await q(
    `SELECT seed_id FROM farm_seed_shop_buys WHERE user_id = $1 AND window_start = $2`, [ownerId, windowStart])).rows;
  const boughtSet = new Set(boughtRows.map((r: any) => String(r.seed_id)));
  const seedShop = {
    windowStart, resetsAt: windowStart + SEED_SHOP_WINDOW_MS,
    listings: (await seedShopListings(windowStart)).map((l) => ({ ...l, bought: boughtSet.has(l.seedId) })),
  };
  // Egg shop (tables may not exist until migration 016 is applied)
  let eggShopList: Array<{ eggId: string; qty: number; pricePerEgg: number; totalPrice: number }> = [];
  let eggBoughtSet = new Set<string>();
  try {
    const eggWindowStart = eggShopWindowStart();
    const eggBoughtRows = (await q(
      `SELECT egg_type, qty FROM farm_egg_shop_buys WHERE user_id = $1 AND window_start = $2`, [ownerId, eggWindowStart])).rows;
    eggBoughtSet = new Set(eggBoughtRows.map((r: any) => String(r.egg_type)));
    eggShopList = eggShopListings(eggWindowStart).map((l) => ({ ...l, bought: eggBoughtSet.has(l.eggId) }));
  } catch { /* egg shop tables not yet migrated */ }

  // Placed eggs (tables may not exist until migration 016 is applied)
  let eggs: Record<string, any> = {};
  try {
    const placedEggs = (await q(
      `SELECT egg_type, pet_type, pet_size, pet_rarity, base_exp_per_min, placed_at, ready_at, x, z, collected, collected_at
       FROM farm_placed_eggs WHERE user_id = $1`, [ownerId])).rows;
    for (const r of placedEggs) {
      eggs[r.egg_type] = {
        petType: r.pet_type ?? null,
        petSize: r.pet_size ?? null,
        petRarity: r.pet_rarity ?? "normal",
        baseExpPerMin: Number(r.base_exp_per_min ?? 5),
        placedAt: toMs(r.placed_at) ?? 0,
        readyAt: toMs(r.ready_at) ?? 0,
        x: Number(r.x ?? 0),
        z: Number(r.z ?? 0),
        collected: !!r.collected,
        collectedAt: toMs(r.collected_at) ?? null,
      };
    }
  } catch { /* placed eggs table not yet migrated */ }

  return {
    ownerId, ownerUsername: st.username,
    unlockedPlots: st.unlocked_plots,
    plots: plots.map((p: any) => ({
      index: p.plot_index, cropId: p.crop_id ?? null,
      plantedAt: toMs(p.planted_at), readyAt: toMs(p.ready_at), unlockReadyAt: toMs(p.unlock_ready_at), waterBoost: Number(p.water_boost ?? 0),
      watered: !!p.watered, unlocked: p.plot_index < st.unlocked_plots,
    })),
    bag,
    seedShop,
    eggShop: {
      windowStart: eggShopWindowStart(),
      resetsAt: eggShopWindowStart() + EGG_SHOP_WINDOW_MS,
      listings: eggShopList,
    },
    eggs,
    decorations: normalizeDecorations(st.decorations),
    ownedLandscapes: Array.isArray(st.owned_landscapes) ? st.owned_landscapes : [],
    currentLandscape: st.current_landscape ?? "dirt",
  };
}

async function publishFarm(ownerId: string, actor?: Conn) {
  const farm = await snapshot(ownerId).catch(() => null);
  if (!farm) return;
  hub.broadcastUser(ownerId, { type: "farm_state", farm });
  if (actor && actor.userId !== ownerId) hub.send(actor, { type: "farm_state", farm });
}

function validIndex(v: any, max: number): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n < max ? n : null;
}

export async function farmGetState(conn: Conn, msg: any): Promise<void> {
  const ownerId = typeof msg.ownerId === "string" && msg.ownerId ? msg.ownerId : conn.userId;
  const farm = await snapshot(ownerId).catch(() => null);
  if (!farm) { farmError(conn, "Farmer not found."); return; }
  hub.send(conn, { type: "farm_state", farm });
}

export async function farmPlant(conn: Conn, msg: any): Promise<void> {
  const plotIndex = validIndex(msg.plotIndex, PLOT_COUNT);
  const cropId = String(msg.cropId ?? "");
  const crop = CROPS[cropId];
  if (plotIndex === null || !crop) { farmError(conn, "Pick a valid plot and seed."); return; }
  const fromBag = !!SEEDS[cropId];
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const st = (await c.query(`SELECT unlocked_plots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st || plotIndex >= st.unlocked_plots) throw new Error("That plot is locked.");
      const plot = (await c.query(`SELECT crop_id, unlock_ready_at FROM farm_plots WHERE user_id = $1 AND plot_index = $2 FOR UPDATE`, [conn.userId, plotIndex])).rows[0];
      if (!plot || plot.crop_id) throw new Error("That plot is already planted.");
      const plotReadyMs = toMs(plot.unlock_ready_at);
      if (plotReadyMs && plotReadyMs > Date.now()) throw new Error("That plot is still being unlocked.");
      let r: { exp: number; level: number } | undefined;
      if (fromBag) {
        const seedItemId = `${cropId}_seed`;
        const row = (await c.query(`SELECT qty FROM farm_inventory WHERE user_id = $1 AND item_id = $2 FOR UPDATE`, [conn.userId, seedItemId])).rows[0];
        if (!row || Number(row.qty) < 1) throw new Error(`You need ${crop.name} seeds — buy them from the Shop Keeper on your farm.`);
        await c.query(`UPDATE farm_inventory SET qty = qty - 1 WHERE user_id = $1 AND item_id = $2`, [conn.userId, seedItemId]);
      } else {
        if (locked.exp < crop.seedCost) throw new Error(`Not enough EXP for ${crop.name} seeds (need ${crop.seedCost}, you have ${locked.exp}).`);
        r = await adjustLocked(c, conn.userId, -crop.seedCost, "farm_seed", `farm:seed:${conn.userId}:${plotIndex}:${Date.now()}`);
      }
      const now = Date.now();
      await c.query(
        `UPDATE farm_plots SET crop_id = $3, planted_at = to_timestamp($4::double precision / 1000), ready_at = to_timestamp($5::double precision / 1000), watered = false, water_boost = 0
         WHERE user_id = $1 AND plot_index = $2`, [conn.userId, plotIndex, cropId, now, now + crop.growMs]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not plant."); return; }
  if (result) pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmHarvest(conn: Conn, msg: any): Promise<void> {
  const plotIndex = validIndex(msg.plotIndex, PLOT_COUNT);
  if (plotIndex === null) { farmError(conn, "Invalid plot."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  try {
    await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [conn.userId]);
      const plot = (await c.query(`SELECT crop_id, planted_at, ready_at, water_boost FROM farm_plots WHERE user_id = $1 AND plot_index = $2 FOR UPDATE`, [conn.userId, plotIndex])).rows[0];
      if (!plot?.crop_id) throw new Error("Nothing is growing there.");
      const crop = CROPS[plot.crop_id];
      const readyMs = toMs(plot.ready_at);
      if (!crop || !readyMs || readyMs > Date.now()) throw new Error("That crop isn't ready yet.");
      const rolled = new Map<string, number>();
      for (let i = 0; i < crop.qty; i++) {
        const id = plot.crop_id + rollRarity(Number(plot.water_boost ?? 0)).suffix;
        rolled.set(id, (rolled.get(id) ?? 0) + 1);
      }
      for (const [itemId, n] of rolled) {
        await c.query(
          `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,$3)
           ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + EXCLUDED.qty`,
          [conn.userId, itemId, n]);
      }
      await c.query(`UPDATE farm_plots SET crop_id = NULL, planted_at = NULL, ready_at = NULL, watered = false, water_boost = 0 WHERE user_id = $1 AND plot_index = $2`,
        [conn.userId, plotIndex]);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not harvest."); return; }
  await publishFarm(conn.userId, conn);
}

export async function farmSellItem(conn: Conn, msg: any): Promise<void> {
  const itemId = String(msg.itemId ?? "");
  const parsed = parseBagItem(itemId);
  const qtyRaw = Number(msg.qty);
  if (!parsed || !Number.isInteger(qtyRaw) || qtyRaw < 1) { farmError(conn, "Pick a valid item to sell."); return; }
  const unitPrice = parsed.unitPrice * parsed.rarity.priceMult;
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [conn.userId]);
      const row = (await c.query(
        `SELECT qty FROM farm_inventory WHERE user_id = $1 AND item_id = $2 FOR UPDATE`, [conn.userId, itemId])).rows[0];
      const have = Number(row?.qty ?? 0);
      if (have < 1) throw new Error("You don't have any of that in your bag.");
      const qty = Math.min(qtyRaw, have);
      await c.query(`UPDATE farm_inventory SET qty = qty - $3 WHERE user_id = $1 AND item_id = $2`,
        [conn.userId, itemId, qty]);
      return adjustLocked(c, conn.userId, qty * unitPrice, "farm_sell",
        `farm:sell:${conn.userId}:${itemId}:${Date.now()}`);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not sell."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmSellAll(conn: Conn): Promise<void> {
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [conn.userId]);
      const rows = (await c.query(
        `SELECT item_id, qty FROM farm_inventory WHERE user_id = $1 AND qty > 0 FOR UPDATE`, [conn.userId])).rows;
      let total = 0;
      let count = 0;
      const parsedIds: string[] = [];
      for (const r of rows) {
        const parsed = parseBagItem(r.item_id);
        if (!parsed) continue;
        const qty = Number(r.qty);
        total += qty * parsed.unitPrice * parsed.rarity.priceMult;
        count += qty;
        parsedIds.push(r.item_id);
      }
      if (count < 1) throw new Error("Your bag is empty.");
      for (const itemId of parsedIds) {
        await c.query(`UPDATE farm_inventory SET qty = 0 WHERE user_id = $1 AND item_id = $2`, [conn.userId, itemId]);
      }
      return adjustLocked(c, conn.userId, total, "farm_sell_all",
        `farm:sellall:${conn.userId}:${Date.now()}`);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not sell all."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmBuySeed(conn: Conn, msg: any): Promise<void> {
  const seedId = String(msg.seedId ?? "");
  const seed = SEEDS[seedId];
  const qtyRaw = Number(msg.qty);
  const qty = Number.isInteger(qtyRaw) && qtyRaw >= 1 ? qtyRaw : 1;
  if (!seed) { farmError(conn, "Pick a valid seed."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const windowStart = seedShopWindowStart();
      // Compute initial qty deterministically (same as seedShopListings)
      const rnd = seededRand(`${windowStart}:${seedId}`);
      let initialQty = 0;
      if (rnd() <= seed.spawnRate) {
        initialQty = seed.minSeeds + Math.floor(rnd() * (seed.maxSeeds - seed.minSeeds + 1));
      }
      if (initialQty > 0) {
        // Ensure stock row exists with correct initial/remaining qty (idempotent)
        await c.query(
          `INSERT INTO farm_seed_shop_stock(window_start, seed_id, initial_qty, remaining_qty) VALUES($1,$2,$3,$3) ON CONFLICT (window_start, seed_id) DO NOTHING`,
          [windowStart, seedId, initialQty]
        );
        // Lock and read remaining stock
        const stockRow = (await c.query(`SELECT remaining_qty FROM farm_seed_shop_stock WHERE window_start = $1 AND seed_id = $2 FOR UPDATE`, [windowStart, seedId])).rows[0];
        const remaining = Number(stockRow?.remaining_qty ?? initialQty);
        if (!remaining || qty > remaining) throw new Error(`Only ${remaining} ${seed.name} seeds in stock.`);
        const totalPrice = seed.shopPrice * qty;
        if (locked.exp < totalPrice) throw new Error(`Not enough EXP (need ${totalPrice}, you have ${locked.exp}).`);
        const ins = await c.query(
          `INSERT INTO farm_seed_shop_buys(user_id,window_start,seed_id,qty) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING user_id`,
          [conn.userId, windowStart, seedId, qty]);
        if (!ins.rows[0]) throw new Error(`You already bought ${seed.name} seeds this restock.`);
        await c.query(
          `UPDATE farm_seed_shop_stock SET remaining_qty = remaining_qty - $3 WHERE window_start = $1 AND seed_id = $2`,
          [windowStart, seedId, qty]);
        const r = await adjustLocked(c, conn.userId, -totalPrice, "farm_seed_shop", `farm:seedshop:${conn.userId}:${windowStart}:${seedId}:${qty}`);
        await c.query(
          `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,$3)
           ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + EXCLUDED.qty`,
          [conn.userId, `${seedId}_seed`, qty]);
        return r;
      }
      throw new Error("The seed shop just restocked — take another look.");
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy seeds."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmBuyLandscape(conn: Conn, msg: any): Promise<void> {
  const landscapeId = String(msg.landscapeId ?? "");
  const landscape = LANDSCAPES[landscapeId];
  if (!landscape || landscapeId === "dirt") { farmError(conn, "Invalid landscape."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      if (locked.exp < landscape.price) throw new Error(`Not enough EXP (need ${landscape.price}, you have ${locked.exp}).`);
      const st = (await c.query(`SELECT owned_landscapes FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      const owned = Array.isArray(st?.owned_landscapes) ? st.owned_landscapes : [];
      if (owned.includes(landscapeId)) throw new Error(`You already own ${landscape.name}.`);
      const r = await adjustLocked(c, conn.userId, -landscape.price, "farm_landscape", `farm:landscape:${conn.userId}:${landscapeId}`);
      await c.query(`UPDATE farm_state SET owned_landscapes = owned_landscapes || $2 WHERE user_id = $1`, [conn.userId, [landscapeId]]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy landscape."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmSelectLandscape(conn: Conn, msg: any): Promise<void> {
  const landscapeId = String(msg.landscapeId ?? "");
  const landscape = LANDSCAPES[landscapeId];
  if (!landscape) { farmError(conn, "Invalid landscape."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  try {
    await withTx(async (c) => {
      const st = (await c.query(`SELECT owned_landscapes FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      const owned = Array.isArray(st?.owned_landscapes) ? st.owned_landscapes : ["dirt"];
      if (!owned.includes(landscapeId)) throw new Error(`You don't own ${landscape.name}.`);
      await c.query(`UPDATE farm_state SET current_landscape = $2 WHERE user_id = $1`, [conn.userId, landscapeId]);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not select landscape."); return; }
  await publishFarm(conn.userId, conn);
}

export async function farmWaterBoost(conn: Conn, msg: any): Promise<void> {
  const plotIndex = validIndex(msg.plotIndex, PLOT_COUNT);
  if (plotIndex === null) { farmError(conn, "Invalid plot."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      if (locked.exp < WATER_BOOST_COST) throw new Error(`Not enough EXP to water (need ${WATER_BOOST_COST}, you have ${locked.exp}).`);
      const st = (await c.query(`SELECT unlocked_plots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st || plotIndex >= st.unlocked_plots) throw new Error("That plot is locked.");
      const plot = (await c.query(`SELECT crop_id, unlock_ready_at, water_boost FROM farm_plots WHERE user_id = $1 AND plot_index = $2 FOR UPDATE`, [conn.userId, plotIndex])).rows[0];
      if (!plot?.crop_id) throw new Error("Nothing is growing there.");
      const uMs = toMs(plot.unlock_ready_at);
      if (uMs && uMs > Date.now()) throw new Error("That plot is still being unlocked.");
      if (Number(plot.water_boost ?? 0) >= WATER_BOOST_MAX) throw new Error("That crop already has its boost watering.");
      const r = await adjustLocked(c, conn.userId, -WATER_BOOST_COST, "farm_water_boost", `farm:waterboost:${conn.userId}:${plotIndex}:${Date.now()}`);
      await c.query(`UPDATE farm_plots SET water_boost = water_boost + 1 WHERE user_id = $1 AND plot_index = $2`, [conn.userId, plotIndex]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not water."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmWater(conn: Conn, msg: any): Promise<void> {
  const ownerId = typeof msg.ownerId === "string" && msg.ownerId ? msg.ownerId : conn.userId;
  const plotIndex = validIndex(msg.plotIndex, PLOT_COUNT);
  if (plotIndex === null) { farmError(conn, "Invalid plot."); return; }
  await ensureFarm(ownerId).catch(() => {});
  const pushes: { userId: string; r?: { exp: number; level: number } }[] = [];
  try {
    await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [ownerId]);
      const plot = (await c.query(`SELECT crop_id, planted_at, ready_at, watered FROM farm_plots WHERE user_id = $1 AND plot_index = $2 FOR UPDATE`, [ownerId, plotIndex])).rows[0];
      if (!plot?.crop_id) throw new Error("Nothing is growing there.");
      if (plot.watered) throw new Error("Already watered.");
      const readyMs = toMs(plot.ready_at);
      const now = Date.now();
      if (!readyMs || readyMs <= now) throw new Error("That crop is ready to harvest.");
      const newReady = now + Math.ceil((readyMs - now) / 2);
      await c.query(`UPDATE farm_plots SET ready_at = to_timestamp($3::double precision / 1000), watered = true WHERE user_id = $1 AND plot_index = $2`,
        [ownerId, plotIndex, newReady]);
      if (conn.userId !== ownerId) {
        const r = await adjustLocked(c, conn.userId, WATER_REWARD, "farm_water_reward",
          `farm:water:${ownerId}:${plotIndex}:${toMs(plot.planted_at) ?? 0}:${conn.userId}`);
        pushes.push({ userId: conn.userId, r });
      }
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not water."); return; }
  for (const p of pushes) pushExp(p.userId, p.r);
  await publishFarm(ownerId, conn);
}

export async function farmUnlockPlot(conn: Conn, msg: any): Promise<void> {
  const plotIndex = validIndex(msg.plotIndex, PLOT_COUNT);
  if (plotIndex === null || plotIndex < START_PLOTS) { farmError(conn, "Invalid plot."); return; }
  const cost = PLOT_UNLOCK_COSTS[plotIndex - START_PLOTS];
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const st = (await c.query(`SELECT unlocked_plots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      if (plotIndex < st.unlocked_plots) throw new Error("That plot is already unlocked.");
      if (plotIndex > st.unlocked_plots) throw new Error("Plots unlock in order — buy the next one first.");
      if (locked.exp < cost) throw new Error(`Not enough EXP (need ${cost}, you have ${locked.exp}).`);
      const r = await adjustLocked(c, conn.userId, -cost, "farm_plot", `farm:unlock:plot:${conn.userId}:${plotIndex}`);
      await c.query(`UPDATE farm_state SET unlocked_plots = unlocked_plots + 1 WHERE user_id = $1`, [conn.userId]);
      await c.query(`UPDATE farm_plots SET unlock_ready_at = to_timestamp($3::double precision / 1000) WHERE user_id = $1 AND plot_index = $2`,
        [conn.userId, plotIndex, Date.now() + PLOT_BUILD_MS]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not unlock plot."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

/** ============ EGG DEALER HANDLERS ============ */

/** Buy an egg from the Egg Dealer. Goes into the bag as `egg_<type>`. */
export async function farmBuyEgg(conn: Conn, msg: any): Promise<void> {
  const eggId = String(msg.eggId ?? "");
  const egg = EGGS[eggId];
  const qtyRaw = Number(msg.qty);
  const qty = Number.isInteger(qtyRaw) && qtyRaw >= 1 ? qtyRaw : 1;
  if (!egg) { farmError(conn, "Pick a valid egg."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const windowStart = eggShopWindowStart();
      const listing = eggShopListings(windowStart).find((l) => l.eggId === eggId);
      if (!listing) throw new Error("The egg dealer just restocked — take another look.");
      if (qty > listing.qty) throw new Error(`Only ${listing.qty} ${egg.name} in stock.`);
      const totalPrice = listing.pricePerEgg * qty;
      if (locked.exp < totalPrice) throw new Error(`Not enough EXP (need ${totalPrice}, you have ${locked.exp}).`);
      const ins = await c.query(
        `INSERT INTO farm_egg_shop_buys(user_id,window_start,egg_type,qty) VALUES($1,$2,$3,$4) ON CONFLICT (user_id,window_start,egg_type) DO UPDATE SET qty = farm_egg_shop_buys.qty + EXCLUDED.qty RETURNING user_id`,
        [conn.userId, windowStart, eggId, qty]);
      if (!ins.rows[0]) throw new Error(`Failed to buy ${egg.name}.`);
      const r = await adjustLocked(c, conn.userId, -totalPrice, "farm_egg_shop", `farm:eggshop:${conn.userId}:${windowStart}:${eggId}:${qty}`);
      await c.query(
        `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,$3)
         ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + EXCLUDED.qty`,
        [conn.userId, `egg_${eggId}`, qty]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy egg."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

/** Place a bagged egg on the farm at (x, z). One egg per rarity at a time. */
export async function farmPlaceEgg(conn: Conn, msg: any): Promise<void> {
  const eggId = String(msg.eggId ?? "");
  const egg = EGGS[eggId];
  const x = Number(msg.x), z = Number(msg.z);
  if (!egg || !Number.isFinite(x) || !Number.isFinite(z)) { farmError(conn, "Invalid egg placement."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      // One egg per rarity at a time.
      const existing = (await c.query(
        `SELECT egg_type, collected FROM farm_placed_eggs WHERE user_id = $1 AND egg_type = $2`, [conn.userId, eggId])).rows[0];
      if (existing && !existing.collected) throw new Error(`You already have a ${egg.name} placed on your farm.`);
      const row = (await c.query(`SELECT qty FROM farm_inventory WHERE user_id = $1 AND item_id = $2 FOR UPDATE`, [conn.userId, `egg_${eggId}`])).rows[0];
      const have = Number(row?.qty ?? 0);
      if (have < 1) throw new Error(`You don't have a ${egg.name} in your bag.`);
      await c.query(`UPDATE farm_inventory SET qty = qty - 1 WHERE user_id = $1 AND item_id = $2`, [conn.userId, `egg_${eggId}`]);
      const petType = rollPet(eggId);
      const petSize = rollPetSize();
      const petRarity = rollPetRarity();
      const petDef = PETS[petType];
      const baseExpPerMin = petDef ? petDef.baseExpPerMin : 5;
      const now = Date.now();
      const readyAt = now + egg.hatchMs;
      await c.query(
        `INSERT INTO farm_placed_eggs(user_id,egg_type,pet_type,pet_size,pet_rarity,base_exp_per_min,placed_at,ready_at,x,z,collected)
         VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7::double precision / 1000),to_timestamp($8::double precision / 1000),$9,$10,false)
         ON CONFLICT (user_id,egg_type) DO UPDATE SET
           pet_type = EXCLUDED.pet_type, pet_size = EXCLUDED.pet_size, pet_rarity = EXCLUDED.pet_rarity,
           base_exp_per_min = EXCLUDED.base_exp_per_min, placed_at = EXCLUDED.placed_at,
           ready_at = EXCLUDED.ready_at, x = EXCLUDED.x, z = EXCLUDED.z, collected = false, collected_at = NULL`,
        [conn.userId, eggId, petType, petSize, petRarity.expMult ? petRarity.id : "normal", baseExpPerMin, now, readyAt, x, z]);
      return { exp: locked.exp, level: 0 };
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not place egg."); return; }
  await publishFarm(conn.userId, conn);
}

/** Collect a hatched pet. Awards EXP with 1% per minute decay, frees the egg slot. */
export async function farmCollectPet(conn: Conn, msg: any): Promise<void> {
  const eggId = String(msg.eggId ?? "");
  const egg = EGGS[eggId];
  if (!egg) { farmError(conn, "Invalid egg."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [conn.userId]);
      const placed = (await c.query(
        `SELECT pet_type, pet_size, pet_rarity, base_exp_per_min, placed_at, ready_at, collected, collected_at
         FROM farm_placed_eggs WHERE user_id = $1 AND egg_type = $2`, [conn.userId, eggId])).rows[0];
      if (!placed) throw new Error(`No ${egg.name} is placed on your farm.`);
      if (placed.collected) throw new Error("That pet was already collected.");
      const readyMs = toMs(placed.ready_at);
      if (!readyMs || readyMs > Date.now()) throw new Error("That egg hasn't hatched yet.");
      const minutesSinceHatch = Math.max(0, Math.floor((Date.now() - readyMs) / 60_000));
      const rarity = PET_RARITIES.find((r) => r.id === placed.pet_rarity) ?? PET_RARITIES[0];
      const exp = computePetExp(Number(placed.base_exp_per_min), rarity.expMult, minutesSinceHatch);
      if (exp < 1) throw new Error("No EXP to collect yet.");
      await c.query(`UPDATE farm_placed_eggs SET collected = true, collected_at = to_timestamp($3::double precision / 1000) WHERE user_id = $1 AND egg_type = $2`,
        [conn.userId, eggId, Date.now()]);
      await c.query(
        `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,$3)
         ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + EXCLUDED.qty`,
        [conn.userId, `pet_${placed.pet_type}`, 1]);
      return adjustLocked(c, conn.userId, exp, "farm_pet_collect", `farm:pet:${conn.userId}:${eggId}:${Date.now()}`);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not collect pet."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

/** Keep decoration buy + move (decorations are separate from eggs/pets). */
export async function farmBuyDecoration(conn: Conn, msg: any): Promise<void> {
  const decoId = String(msg.decorationId ?? "");
  const deco = DECORATIONS[decoId];
  if (!deco) { farmError(conn, "Pick a valid decoration."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      if (locked.exp < deco.cost) throw new Error(`Not enough EXP (need ${deco.cost}, you have ${locked.exp}).`);
      const st = (await c.query(`SELECT decorations FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      const decorations = normalizeDecorations(st.decorations);
      const count = decorations[decoId].length + 1;
      const r = await adjustLocked(c, conn.userId, -deco.cost, "farm_decoration", `farm:decoration:${conn.userId}:${decoId}:${count}`);
      const totalBefore = Object.values(decorations).reduce((n, arr) => n + arr.length, 0);
      decorations[decoId].push(defaultDecoPos(totalBefore));
      await c.query(`UPDATE farm_state SET decorations = $2::jsonb WHERE user_id = $1`,
        [conn.userId, JSON.stringify(decorations)]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy decoration."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmMoveDecoration(conn: Conn, msg: any): Promise<void> {
  const decoId = String(msg.decorationId ?? "");
  const instanceIndex = Number(msg.instanceIndex);
  const x = Number(msg.x), z = Number(msg.z);
  if (!DECORATIONS[decoId] || !Number.isInteger(instanceIndex) || instanceIndex < 0 || !Number.isFinite(x) || !Number.isFinite(z)) {
    farmError(conn, "Invalid decoration move.");
    return;
  }
  await ensureFarm(conn.userId).catch(() => {});
  try {
    await withTx(async (c) => {
      const st = (await c.query(`SELECT decorations FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      const decorations = normalizeDecorations(st.decorations);
      const arr = decorations[decoId];
      if (!arr || instanceIndex >= arr.length) throw new Error("Decoration not found.");
      arr[instanceIndex] = clampDecoPos(x, z);
      await c.query(`UPDATE farm_state SET decorations = $2::jsonb WHERE user_id = $1`,
        [conn.userId, JSON.stringify(decorations)]);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not move decoration."); return; }
  await publishFarm(conn.userId, conn);
}
