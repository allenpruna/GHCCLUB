import { q, withTx } from "./db.js";
import { hub, type Conn } from "./hub.js";
import { levelForExp } from "./config.js";
import { awardExp } from "./exp.js";

/**
 * Farmville-lite farming (server-authoritative, DB-backed).
 *
 * One global farm per user. Seeds, animals, decorations and expansions cost
 * EXP. Harvested crops go into the bag (stacked per type) and are sold from
 * there for EXP; animal products pay EXP directly on collect. All movements
 * use own `farm_*` ledger reasons so the game leaderboards are unaffected.
 * Growth is lazy: crops/animals store a ready-at timestamp and maturity is
 * computed on read, so restarts and deploys never disturb a growing farm.
 * Watering halves the remaining grow time; visitors can water another
 * player's crops (once per planting) for a small EXP reward. Every EXP
 * movement carries a dedupe key.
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

/** Seed-shop catalog (Shop Keeper): each type spawns per 5-min restock at its rate with a rolled seed count. Bought seeds sit in the bag as `<cropId>_seed` and are consumed on plant. */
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
/** Deterministic listings for a restock window — same for everyone, recomputed to validate buys. */
export function seedShopListings(windowStart: number): Array<{ seedId: string; qty: number; pricePerSeed: number; totalPrice: number }> {
  const out: Array<{ seedId: string; qty: number; pricePerSeed: number; totalPrice: number }> = [];
  for (const [seedId, s] of Object.entries(SEEDS)) {
    const rnd = seededRand(`${windowStart}:${seedId}`);
    if (rnd() > s.spawnRate) continue;
    const qty = s.minSeeds + Math.floor(rnd() * (s.maxSeeds - s.minSeeds + 1));
    out.push({ seedId, qty, pricePerSeed: s.shopPrice, totalPrice: s.shopPrice * qty });
  }
  return out;
}

/** Harvest rarity rolls (per unit): default 76.99% ×1, gold 20% ×2, ethereal 3% ×10, godsent 0.01% ×100. Bag stacks are keyed by crop + rarity suffix. */
export interface RarityDef { id: string; suffix: string; priceMult: number }
export const RARITIES: RarityDef[] = [
  { id: "default", suffix: "", priceMult: 1 },
  { id: "gold", suffix: "_gold", priceMult: 2 },
  { id: "ethereal", suffix: "_ethereal", priceMult: 10 },
  { id: "godsent", suffix: "_godsent", priceMult: 100 },
];
export const WATER_BOOST_COST = 5; // EXP per boost watering
export const WATER_BOOST_MAX = 1; // one boost watering per crop (+0.01% rarity shift)
export function rollRarity(boost = 0): RarityDef {
  const shift = Math.min(Math.max(boost, 0), WATER_BOOST_MAX) * 0.0001; // +0.01% per watering
  const roll = Math.random();
  if (roll < 0.0001 + shift) return RARITIES[3]; // godsent 0.01%
  if (roll < 0.0301 + shift) return RARITIES[2]; // ethereal 3%
  if (roll < 0.2301 + shift) return RARITIES[1]; // gold 20%
  return RARITIES[0]; // default 76.99%
}
export function parseBagItem(itemId: string): { unitPrice: number; rarity: RarityDef } | null {
  let base = itemId;
  let rarity = RARITIES[0];
  for (const r of RARITIES) {
    if (r.suffix && itemId.endsWith(r.suffix)) { base = itemId.slice(0, -r.suffix.length); rarity = r; break; }
  }
  const crop = CROPS[base];
  if (crop) return { unitPrice: crop.unitPrice, rarity };
  for (const a of Object.values(ANIMALS)) {
    if (a.productId === base) return { unitPrice: a.productValue, rarity };
  }
  return null;
}

interface AnimalDef { name: string; emoji: string; cost: number; productId: string; productName: string; productEmoji: string; productValue: number; intervalMs: number }
export const ANIMALS: Record<string, AnimalDef> = {
  chicken: { name: "Chicken", emoji: "🐔", cost: 50, productId: "eggs", productName: "Eggs", productEmoji: "🥚", productValue: 26, intervalMs: 10 * 60_000 },
  cow: { name: "Cow", emoji: "🐄", cost: 200, productId: "milk", productName: "Milk", productEmoji: "🥛", productValue: 95, intervalMs: 30 * 60_000 },
  pig: { name: "Pig", emoji: "🐖", cost: 500, productId: "truffle", productName: "Truffle", productEmoji: "🍄", productValue: 270, intervalMs: 60 * 60_000 },
  horse: { name: "Horse", emoji: "🐎", cost: 750, productId: "horseshoe", productName: "Lucky Horseshoe", productEmoji: "🍀", productValue: 430, intervalMs: 90 * 60_000 },
  sheep: { name: "Sheep", emoji: "🐑", cost: 350, productId: "wool", productName: "Wool", productEmoji: "🧶", productValue: 180, intervalMs: 45 * 60_000 },
};

interface DecoDef { name: string; emoji: string; cost: number }
export const DECORATIONS: Record<string, DecoDef> = {
  tree: { name: "Oak Tree", emoji: "🌳", cost: 30 },
  flowers: { name: "Flowers", emoji: "🌸", cost: 45 },
  fence: { name: "Fence", emoji: "🪵", cost: 60 },
  pond: { name: "Duck Pond", emoji: "🦆", cost: 120 },
  statue: { name: "Golden Statue", emoji: "🗿", cost: 300 },
};

/** Decorations are placed instances the owner can drag around the farm. */
export interface DecoInstance { x: number; z: number }
/** Bounds of the (extended) dirt farm patch decorations can be placed on. */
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
/** Normalize stored decorations to instance arrays (legacy shape was {id: count}). */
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

export interface HomePlacement { x: number; z: number; rot: number }
/** Default placements mirror the client's west-side homes strip, facing the field. */
const DEFAULT_HOME_LAYOUT: HomePlacement[] = Array.from({ length: 6 }, (_, s) => ({
  x: s % 2 === 0 ? -8.6 : -5.3,
  z: -4.7 + Math.floor(s / 2) * 3.7,
  rot: Math.PI / 2,
}));
function normalizeRot(v: any): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return Math.PI / 2;
  const twoPi = Math.PI * 2;
  return Math.round((((n % twoPi) + twoPi) % twoPi) * 100) / 100;
}
/** Per-slot home placements (position + rotation), defaults merged under stored values. */
function normalizeHomeLayout(raw: any): Record<string, HomePlacement> {
  const out: Record<string, HomePlacement> = {};
  for (let s = 0; s < ANIMAL_SLOTS; s++) {
    const v = raw?.[String(s)];
    const x = Number(v?.x), z = Number(v?.z);
    out[String(s)] = Number.isFinite(x) && Number.isFinite(z)
      ? { ...clampDecoPos(x, z), rot: normalizeRot(v?.rot) }
      : { ...DEFAULT_HOME_LAYOUT[s] };
  }
  return out;
}

export const PLOT_COUNT = 9;
export const START_PLOTS = 2;
const PLOT_UNLOCK_COSTS = [40, 80, 120, 160, 200, 240, 280]; // plots 2..8 (+40 EXP each)
const OLD_PLOT_UNLOCK_COSTS = [25, 50, 85, 130, 190, 270, 380, 520, 700, 950]; // legacy plots 6..15 (reconcile refunds)
export const ANIMAL_SLOTS = 7;
export const START_ANIMAL_SLOTS = 1;
const ANIMAL_UNLOCK_COSTS = [150, 300, 550, 900, 1400, 2000]; // slots 1..6
/** Construction time after paying an unlock: plot 30m; pens by slot — pig pen 5h, coop 1h, horse den 12h, pig pen 5h, cow pasture 8h, sheep pen 10h. */
export const PLOT_BUILD_MS = 30 * 60_000;
export const PEN_BUILD_MS: Record<number, number> = {
  1: 5 * 60 * 60_000,
  2: 1 * 60 * 60_000,
  3: 12 * 60 * 60_000,
  4: 5 * 60 * 60_000,
  5: 8 * 60 * 60_000,
  6: 10 * 60 * 60_000,
};
/** Which animal lives in each housing slot: coop, pig pen, coop, horse den, pig pen, cow pasture, sheep pen. */
export const SLOT_ANIMALS = ["chicken", "pig", "chicken", "horse", "pig", "cow", "sheep"];
export const HOME_NAMES = ["Chicken Coop", "Pig Pen", "Chicken Coop", "Horse Den", "Pig Pen", "Cow Pasture", "Sheep Pen"];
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

/** Apply a signed EXP delta for a user whose row the caller already locked (FOR UPDATE). */
async function adjustLocked(c: any, userId: string, amount: number, reason: string, dedupeKey: string) {
  const locked = (await c.query(`SELECT exp, level FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!locked) throw new Error("User not found.");
  const ins = await c.query(
    `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key) VALUES($1,$2,$3,$4)
     ON CONFLICT (dedupe_key) DO NOTHING`, [userId, amount, reason, dedupeKey]);
  if ((ins.rowCount ?? 0) === 0) return { exp: locked.exp, level: locked.level }; // already applied earlier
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

/** Create the user's farm rows on first use (state + all plot/pens slots). */
async function ensureFarm(userId: string): Promise<void> {
  await q(
    `INSERT INTO farm_state(user_id, unlocked_plots, unlocked_animal_slots, layout_v2) VALUES($1,$2,$3,true) ON CONFLICT DO NOTHING`,
    [userId, START_PLOTS, START_ANIMAL_SLOTS]);
  await q(`INSERT INTO farm_plots(user_id,plot_index) SELECT $1, g FROM generate_series(0,$2) g ON CONFLICT DO NOTHING`,
    [userId, PLOT_COUNT - 1]);
  await q(`INSERT INTO farm_animals(user_id,slot_index) SELECT $1, g FROM generate_series(0,$2) g ON CONFLICT DO NOTHING`,
    [userId, ANIMAL_SLOTS - 1]);
}

/**
 * One-time layout migration: farms briefly had 16 plots / untyped pens.
 * Cap unlocks at the new 3x3 field (refunding legacy unlocks), clear crops
 * planted beyond it (refunding seeds), and re-home animals whose type no
 * longer matches their housing slot (full refund). Idempotent: once the
 * state matches the current layout there's nothing left to reconcile.
 */
async function reconcileFarm(userId: string): Promise<Array<{ exp: number; level: number }>> {
  const pushes: Array<{ exp: number; level: number }> = [];
  try {
    const st = (await q(
      `SELECT unlocked_plots, unlocked_animal_slots, layout_v2 FROM farm_state WHERE user_id = $1`, [userId])).rows[0];
    // One-time layout v2: only the 2 starter plots and the single starter coop
    // stay unlocked; anything beyond is refunded (purchases at their ledger
    // amount, crops at seed cost, animals at full price).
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
      if (st.unlocked_animal_slots > START_ANIMAL_SLOTS) {
        const extraAnimals = (await q(
          `SELECT slot_index, animal_id FROM farm_animals WHERE user_id = $1 AND slot_index >= $2 AND animal_id IS NOT NULL`,
          [userId, START_ANIMAL_SLOTS])).rows;
        for (const r of extraAnimals) {
          const def = ANIMALS[r.animal_id];
          if (def) pushes.push(await awardExp(userId, def.cost, "farm_animal_refund", `farm:housingrefund:v2:${userId}:${r.slot_index}:${r.animal_id}`));
          await q(`UPDATE farm_animals SET animal_id = NULL, ready_at = NULL WHERE user_id = $1 AND slot_index = $2`,
            [userId, r.slot_index]);
        }
        await q(`UPDATE farm_state SET unlocked_animal_slots = $2 WHERE user_id = $1`, [userId, START_ANIMAL_SLOTS]);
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
    const animals = (await q(
      `SELECT slot_index, animal_id FROM farm_animals WHERE user_id = $1 AND animal_id IS NOT NULL`, [userId])).rows;
    for (const r of animals) {
      if (SLOT_ANIMALS[r.slot_index] !== r.animal_id) {
        const def = ANIMALS[r.animal_id];
        if (def) pushes.push(await awardExp(userId, def.cost, "farm_animal_refund", `farm:housingrefund:${userId}:${r.slot_index}:${r.animal_id}`));
        await q(`UPDATE farm_animals SET animal_id = NULL, ready_at = NULL WHERE user_id = $1 AND slot_index = $2`,
          [userId, r.slot_index]);
      }
    }
  } catch { /* reconcile is best-effort; the snapshot still renders */ }
  return pushes;
}

async function snapshot(ownerId: string) {
  await ensureFarm(ownerId);
  const pushes = await reconcileFarm(ownerId).catch(() => [] as Array<{ exp: number; level: number }>);
  for (const p of pushes) pushExp(ownerId, p);
  const st = (await q(
    `SELECT f.unlocked_plots, f.unlocked_animal_slots, f.decorations, f.home_layout, f.owned_landscapes, f.current_landscape, u.username
     FROM farm_state f JOIN users u ON u.id = f.user_id WHERE f.user_id = $1`, [ownerId])).rows[0];
  if (!st) return null;
  const plots = (await q(
    `SELECT plot_index, crop_id, planted_at, ready_at, watered, unlock_ready_at, water_boost FROM farm_plots WHERE user_id = $1 AND plot_index < ${PLOT_COUNT} ORDER BY plot_index ASC`, [ownerId])).rows;
  const animals = (await q(
    `SELECT slot_index, animal_id, ready_at, unlock_ready_at FROM farm_animals WHERE user_id = $1 ORDER BY slot_index ASC`, [ownerId])).rows;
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
    listings: seedShopListings(windowStart).map((l) => ({ ...l, bought: boughtSet.has(l.seedId) })),
  };
  return {
    ownerId, ownerUsername: st.username,
    unlockedPlots: st.unlocked_plots, unlockedAnimalSlots: st.unlocked_animal_slots,
    plots: plots.map((p: any) => ({
      index: p.plot_index, cropId: p.crop_id ?? null,
      plantedAt: toMs(p.planted_at), readyAt: toMs(p.ready_at), unlockReadyAt: toMs(p.unlock_ready_at), waterBoost: Number(p.water_boost ?? 0),
      watered: !!p.watered, unlocked: p.plot_index < st.unlocked_plots,
    })),
    animals: animals.map((a: any) => ({
      slot: a.slot_index, animalId: a.animal_id ?? null, readyAt: toMs(a.ready_at), unlockReadyAt: toMs(a.unlock_ready_at),
      unlocked: a.slot_index < st.unlocked_animal_slots,
      allowedAnimalId: SLOT_ANIMALS[a.slot_index] ?? null,
    })),
    decorations: normalizeDecorations(st.decorations),
    homeLayout: normalizeHomeLayout(st.home_layout),
    bag,
    seedShop,
    ownedLandscapes: Array.isArray(st.owned_landscapes) ? st.owned_landscapes : [],
    currentLandscape: st.current_landscape ?? "dirt",
  };
}

/** Send a fresh snapshot to the owner (all their conns) and, for cross-farm actions, the actor. */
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
  const fromBag = !!SEEDS[cropId]; // shop seeds are consumed from the bag; legacy crops still charge EXP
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
      // Harvest goes into the bag (stacked by crop + rarity, rolled per unit); selling happens from the bag.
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

/** Sell bagged crops for EXP (1..all). Trading is reserved for a later feature. */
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

/** Buy one seed-shop listing from the current 5-min restock; seeds go to the bag as `<cropId>_seed`. */
export async function farmBuySeed(conn: Conn, msg: any): Promise<void> {
  const seedId = String(msg.seedId ?? "");
  const seed = SEEDS[seedId];
  if (!seed) { farmError(conn, "Pick a valid seed."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const windowStart = seedShopWindowStart();
      const listing = seedShopListings(windowStart).find((l) => l.seedId === seedId);
      if (!listing) throw new Error("The seed shop just restocked — take another look.");
      if (locked.exp < listing.totalPrice) throw new Error(`Not enough EXP (need ${listing.totalPrice}, you have ${locked.exp}).`);
      const ins = await c.query(
        `INSERT INTO farm_seed_shop_buys(user_id,window_start,seed_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id`,
        [conn.userId, windowStart, seedId]);
      if (!ins.rows[0]) throw new Error(`You already bought ${seed.name} seeds this restock.`);
      const r = await adjustLocked(c, conn.userId, -listing.totalPrice, "farm_seed_shop", `farm:seedshop:${conn.userId}:${windowStart}:${seedId}`);
      await c.query(
        `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,$3)
         ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + EXCLUDED.qty`,
        [conn.userId, `${seedId}_seed`, listing.qty]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy seeds."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

/** Buy a landscape skin (500 EXP each). Once owned, can be selected anytime. */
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

/** Switch current landscape to one the user owns. */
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

/** Sell the entire bag in one transaction (all crops & animal products, rarity-priced). */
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
        if (!parsed) continue; // e.g. seed items are never sold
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

/** Paid boost watering (own crop, watering-can mode): -1 EXP, +0.01% rarity shift on harvest. */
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

export async function farmUnlockAnimalSlot(conn: Conn, msg: any): Promise<void> {
  const slot = validIndex(msg.slotIndex, ANIMAL_SLOTS);
  if (slot === null || slot < START_ANIMAL_SLOTS) { farmError(conn, "Invalid pen slot."); return; }
  const cost = ANIMAL_UNLOCK_COSTS[slot - START_ANIMAL_SLOTS];
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const st = (await c.query(`SELECT unlocked_animal_slots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      if (slot < st.unlocked_animal_slots) throw new Error("That pen is already unlocked.");
      if (slot > st.unlocked_animal_slots) throw new Error("Pens unlock in order — buy the next one first.");
      if (locked.exp < cost) throw new Error(`Not enough EXP (need ${cost}, you have ${locked.exp}).`);
      const r = await adjustLocked(c, conn.userId, -cost, "farm_animal_slot", `farm:unlock:pen:${conn.userId}:${slot}`);
      await c.query(`UPDATE farm_state SET unlocked_animal_slots = unlocked_animal_slots + 1 WHERE user_id = $1`, [conn.userId]);
      await c.query(`UPDATE farm_animals SET unlock_ready_at = to_timestamp($3::double precision / 1000) WHERE user_id = $1 AND slot_index = $2`,
        [conn.userId, slot, Date.now() + (PEN_BUILD_MS[slot] ?? 0)]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not unlock pen."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmBuyAnimal(conn: Conn, msg: any): Promise<void> {
  const slot = validIndex(msg.slotIndex, ANIMAL_SLOTS);
  const animalId = String(msg.animalId ?? "");
  const animal = ANIMALS[animalId];
  if (slot === null || !animal) { farmError(conn, "Pick a valid pen and animal."); return; }
  const expected = SLOT_ANIMALS[slot];
  if (expected !== animalId) {
    farmError(conn, `That home is for ${ANIMALS[expected].name}s — buy a ${ANIMALS[expected].name} instead.`);
    return;
  }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      if (locked.exp < animal.cost) throw new Error(`Not enough EXP for a ${animal.name} (need ${animal.cost}, you have ${locked.exp}).`);
      const st = (await c.query(`SELECT unlocked_animal_slots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st || slot >= st.unlocked_animal_slots) throw new Error("That pen is locked.");
      const pen = (await c.query(`SELECT animal_id, unlock_ready_at FROM farm_animals WHERE user_id = $1 AND slot_index = $2 FOR UPDATE`, [conn.userId, slot])).rows[0];
      if (!pen || pen.animal_id) throw new Error("That pen already has an animal.");
      const penReadyMs = toMs(pen.unlock_ready_at);
      if (penReadyMs && penReadyMs > Date.now()) throw new Error("That home is still being built.");
      const r = await adjustLocked(c, conn.userId, -animal.cost, "farm_animal", `farm:animal:${conn.userId}:${slot}:${animalId}`);
      const ready = Date.now() + animal.intervalMs;
      await c.query(`UPDATE farm_animals SET animal_id = $3, ready_at = to_timestamp($4::double precision / 1000) WHERE user_id = $1 AND slot_index = $2`,
        [conn.userId, slot, animalId, ready]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy animal."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

/** Buy an animal into the first empty built home of the right type (Shop › Pets). */
export async function farmBuyAnimalAuto(conn: Conn, msg: any): Promise<void> {
  const animalId = String(msg.animalId ?? "");
  const animal = ANIMALS[animalId];
  if (!animal) { farmError(conn, "Pick a valid animal."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  let result: { exp: number; level: number } | undefined;
  try {
    result = await withTx(async (c) => {
      const locked = (await c.query(`SELECT exp FROM users WHERE id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!locked) throw new Error("User not found.");
      const st = (await c.query(`SELECT unlocked_animal_slots FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      const pens = (await c.query(
        `SELECT slot_index, unlock_ready_at FROM farm_animals WHERE user_id = $1 AND animal_id IS NULL ORDER BY slot_index ASC FOR UPDATE`,
        [conn.userId])).rows;
      const readyAtNow = Date.now();
      const slot = pens.map((p: any) => Number(p.slot_index)).find((s: number) => {
        if (s >= st.unlocked_animal_slots || SLOT_ANIMALS[s] !== animalId) return false;
        const u = toMs(pens.find((p: any) => Number(p.slot_index) === s)?.unlock_ready_at);
        return !u || u <= readyAtNow;
      });
      if (slot === undefined) {
        const building = pens.some((p: any) => Number(p.slot_index) < st.unlocked_animal_slots && SLOT_ANIMALS[Number(p.slot_index)] === animalId);
        if (building) throw new Error(`Your ${animal.name} home is still being built.`);
        const homeName = HOME_NAMES[SLOT_ANIMALS.indexOf(animalId)] ?? "home";
        throw new Error(`No empty ${animal.name} home — build a ${homeName} first (Shop › Pens).`);
      }
      if (locked.exp < animal.cost) throw new Error(`Not enough EXP for a ${animal.name} (need ${animal.cost}, you have ${locked.exp}).`);
      const r = await adjustLocked(c, conn.userId, -animal.cost, "farm_animal", `farm:animal:${conn.userId}:${slot}:${animalId}`);
      const ready = Date.now() + animal.intervalMs;
      await c.query(`UPDATE farm_animals SET animal_id = $3, ready_at = to_timestamp($4::double precision / 1000) WHERE user_id = $1 AND slot_index = $2`,
        [conn.userId, slot, animalId, ready]);
      return r;
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not buy animal."); return; }
  pushExp(conn.userId, result);
  await publishFarm(conn.userId, conn);
}

export async function farmCollect(conn: Conn, msg: any): Promise<void> {
  const slot = validIndex(msg.slotIndex, ANIMAL_SLOTS);
  if (slot === null) { farmError(conn, "Invalid pen."); return; }
  await ensureFarm(conn.userId).catch(() => {});
  try {
    await withTx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [conn.userId]);
      const pen = (await c.query(`SELECT animal_id, ready_at FROM farm_animals WHERE user_id = $1 AND slot_index = $2 FOR UPDATE`, [conn.userId, slot])).rows[0];
      if (!pen?.animal_id) throw new Error("No animal there.");
      const animal = ANIMALS[pen.animal_id];
      const readyMs = toMs(pen.ready_at);
      if (!animal || !readyMs || readyMs > Date.now()) throw new Error(`The ${animal?.name ?? "animal"} isn't ready yet.`);
      // Product goes into the bag (rarity rolled per collect); selling happens from the bag.
      const itemId = animal.productId + rollRarity().suffix;
      await c.query(
        `INSERT INTO farm_inventory(user_id,item_id,qty) VALUES($1,$2,1)
         ON CONFLICT (user_id,item_id) DO UPDATE SET qty = farm_inventory.qty + 1`,
        [conn.userId, itemId]);
      const next = Date.now() + animal.intervalMs;
      await c.query(`UPDATE farm_animals SET ready_at = to_timestamp($3::double precision / 1000) WHERE user_id = $1 AND slot_index = $2`,
        [conn.userId, slot, next]);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not collect."); return; }
  await publishFarm(conn.userId, conn);
}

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

/** Drag-and-drop placement: move one owned decoration instance (own farm only, free). */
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

/** Drag/rotate a built animal home: persist its slot placement (own farm only, free). */
export async function farmPlaceHome(conn: Conn, msg: any): Promise<void> {
  const slot = validIndex(msg.slotIndex, ANIMAL_SLOTS);
  const x = Number(msg.x), z = Number(msg.z), rot = Number(msg.rot);
  if (slot === null || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(rot)) {
    farmError(conn, "Invalid home placement.");
    return;
  }
  await ensureFarm(conn.userId).catch(() => {});
  try {
    await withTx(async (c) => {
      const st = (await c.query(
        `SELECT unlocked_animal_slots, home_layout FROM farm_state WHERE user_id = $1 FOR UPDATE`, [conn.userId])).rows[0];
      if (!st) throw new Error("Farm not found.");
      if (slot >= st.unlocked_animal_slots) throw new Error("That home isn't built yet.");
      const layout = normalizeHomeLayout(st.home_layout);
      layout[String(slot)] = { ...clampDecoPos(x, z), rot: normalizeRot(rot) };
      await c.query(`UPDATE farm_state SET home_layout = $2::jsonb WHERE user_id = $1`,
        [conn.userId, JSON.stringify(layout)]);
    });
  } catch (e: any) { farmError(conn, e?.message ?? "Could not place home."); return; }
  await publishFarm(conn.userId, conn);
}
