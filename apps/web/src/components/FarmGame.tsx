import { useState, useEffect, useRef } from "react";
import * as THREE from "three";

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
const CROPS: Record<string, { name: string; emoji: string; seedCost: number; qty: number; unitPrice: number; growMs: number }> = {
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
/** Seed-shop catalog mirror (Shop Keeper): spawn chance per 5-min restock + seeds per listing. */
const SEEDS: Record<string, { name: string; emoji: string; shopPrice: number; spawnLabel: string; minSeeds: number; maxSeeds: number }> = {
  sprout: { name: "Sprout", emoji: "🌱", shopPrice: 5, spawnLabel: "100%", minSeeds: 1, maxSeeds: 5 },
  cabbage: { name: "Cabbage", emoji: "🥬", shopPrice: 12, spawnLabel: "75%", minSeeds: 1, maxSeeds: 5 },
  eggplant: { name: "Eggplant", emoji: "🍆", shopPrice: 25, spawnLabel: "55%", minSeeds: 1, maxSeeds: 4 },
  lemon: { name: "Lemon", emoji: "🍋", shopPrice: 45, spawnLabel: "40%", minSeeds: 1, maxSeeds: 4 },
  carrot: { name: "Carrot", emoji: "🥕", shopPrice: 8, spawnLabel: "30%", minSeeds: 1, maxSeeds: 3 },
  corn: { name: "Corn", emoji: "🌽", shopPrice: 55, spawnLabel: "22%", minSeeds: 1, maxSeeds: 3 },
  tomato: { name: "Tomato", emoji: "🍅", shopPrice: 80, spawnLabel: "15%", minSeeds: 1, maxSeeds: 2 },
  chili: { name: "Chili Pepper", emoji: "🌶️", shopPrice: 120, spawnLabel: "10%", minSeeds: 1, maxSeeds: 2 },
  pea: { name: "Pea", emoji: "🫛", shopPrice: 200, spawnLabel: "5%", minSeeds: 1, maxSeeds: 2 },
  cocoa: { name: "Cocoa Bean", emoji: "🫘", shopPrice: 400, spawnLabel: "2%", minSeeds: 1, maxSeeds: 1 },
};
/** Landscape/ground skins mirror (Landscape Architect): id, name, emoji, price. Dirt is free/default. */
const LANDSCAPES: Record<string, { name: string; emoji: string; price: number; color: number; roughness?: number; metalness?: number }> = {
  dirt: { name: "Dirt", emoji: "🟤", price: 0, color: 0x97744f, roughness: 0.95 },
  grass: { name: "Grass", emoji: "🟢", price: 500, color: 0x4cb85c, roughness: 0.9 },
  cement: { name: "Cement", emoji: "⬜", price: 500, color: 0x9aa0a3, roughness: 0.85, metalness: 0.15 },
  barn: { name: "Barn Floor", emoji: "🪵", price: 500, color: 0x8a5f3c, roughness: 0.98 },
};
const RARITIES = [
  { id: "default", suffix: "", label: "Normal", priceMult: 1, chance: "76.99%" },
  { id: "gold", suffix: "_gold", label: "Gold", priceMult: 2, chance: "20%" },
  { id: "ethereal", suffix: "_ethereal", label: "Ethereal", priceMult: 10, chance: "3%" },
  { id: "godsent", suffix: "_godsent", label: "Godsent", priceMult: 100, chance: "0.01%" },
] as const;
/** Animal -> bag product item (rarity suffixes apply, same as crops). */
const ANIMAL_PRODUCTS: Record<string, { productId: string; productName: string }> = {
  chicken: { productId: "eggs", productName: "Eggs" },
  cow: { productId: "milk", productName: "Milk" },
  pig: { productId: "truffle", productName: "Truffle" },
  horse: { productId: "horseshoe", productName: "Lucky Horseshoe" },
  sheep: { productId: "wool", productName: "Wool" },
};
const ANIMALS: Record<string, { name: string; emoji: string; cost: number; productEmoji: string; productValue: number; intervalMs: number }> = {
  chicken: { name: "Chicken", emoji: "🐔", cost: 50, productEmoji: "🥚", productValue: 26, intervalMs: 10 * 60_000 },
  cow: { name: "Cow", emoji: "🐄", cost: 200, productEmoji: "🥛", productValue: 95, intervalMs: 30 * 60_000 },
  pig: { name: "Pig", emoji: "🐖", cost: 500, productEmoji: "🍄", productValue: 270, intervalMs: 60 * 60_000 },
  horse: { name: "Horse", emoji: "🐎", cost: 750, productEmoji: "🍀", productValue: 430, intervalMs: 90 * 60_000 },
  sheep: { name: "Sheep", emoji: "🐑", cost: 350, productEmoji: "🧶", productValue: 180, intervalMs: 45 * 60_000 },
};
const DECORATIONS: Record<string, { name: string; emoji: string; cost: number }> = {
  tree: { name: "Oak Tree", emoji: "🌳", cost: 30 },
  flowers: { name: "Flowers", emoji: "🌸", cost: 45 },
  fence: { name: "Fence", emoji: "🪵", cost: 60 },
  pond: { name: "Duck Pond", emoji: "🦆", cost: 120 },
  statue: { name: "Golden Statue", emoji: "🗿", cost: 300 },
};
const PLOT_UNLOCK_COSTS = [40, 80, 120, 160, 200, 240, 280]; // plots 2..8 (+40 EXP each)
const ANIMAL_UNLOCK_COSTS = [150, 300, 550, 900, 1400, 2000]; // pens 2..7
const PLOT_BUILD_MS = 30 * 60_000;
const PEN_BUILD_MS: Record<number, number> = {
  1: 5 * 60 * 60_000,
  2: 1 * 60 * 60_000,
  3: 12 * 60 * 60_000,
  4: 5 * 60 * 60_000,
  5: 8 * 60 * 60_000,
  6: 10 * 60 * 60_000,
};
const START_PLOTS = 2;
const START_ANIMAL_SLOTS = 1;
/** Housing slot -> resident animal & home style: coop, pig pen, coop, horse den, pig pen, cow pasture, sheep pen. */
const SLOT_ANIMALS = ["chicken", "pig", "chicken", "horse", "pig", "cow", "sheep"];
const HOME_TYPES = ["coop", "pigpen", "coop", "den", "pigpen", "pasture", "sheeppen"];
const HOME_LABELS = ["🐔 Chicken Coop", "🐷 Pig Pen", "🐔 Chicken Coop", "🐎 Horse Den", "🐷 Pig Pen", "🐄 Cow Pasture", "🐑 Sheep Pen"];

function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/* ---------------- 3D helpers ---------------- */

const texCache = new Map<string, THREE.CanvasTexture>();
function emojiTexture(emoji: string): THREE.CanvasTexture {
  const hit = texCache.get(emoji);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.font = "96px serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(emoji, 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  (tex as any).userData = { shared: true };
  texCache.set(emoji, tex);
  return tex;
}

function emojiSprite(emoji: string, scale: number): THREE.Sprite {
  const m = new THREE.SpriteMaterial({ map: emojiTexture(emoji), transparent: true, depthWrite: false });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(scale);
  return s;
}

function std(color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, flatShading: true, ...extra });
}
function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), std(color));
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function ball(r: number, color: number, sx = 1, sy = 1, sz = 1): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), std(color));
  m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cone(r: number, h: number, color: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), std(color));
  m.castShadow = true;
  return m;
}
function cyl(rt: number, rb: number, h: number, color: number, seg = 8): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), std(color));
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o: any) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const mm of mats) {
      if (mm.map && !mm.map.userData?.shared) mm.map.dispose();
      mm.dispose();
    }
  });
}

const PLOT_POS = (i: number) => ({ x: 0.5 + ((i % 3) - 1) * 2.4, z: 0.9 + (Math.floor(i / 3) - 1) * 2.4 });
const HOME_POS = (s: number) => ({ x: s % 2 === 0 ? -8.6 : -5.3, z: -4.7 + Math.floor(s / 2) * 3.7 });
const ANIMAL_LOCAL_POS: Record<string, { x: number; y: number; z: number; lift: number }> = {
  coop: { x: 0, y: 0.16, z: 1.3, lift: 1.2 },
  pigpen: { x: 0, y: 0.18, z: 0.15, lift: 1.15 },
  den: { x: 0, y: 0.06, z: 1.75, lift: 2.1 },
  pasture: { x: 0, y: 0.1, z: 0.25, lift: 1.8 },
  sheeppen: { x: 0, y: 0.12, z: 0.25, lift: 1.5 },
};
/** Y just above each home's roofline/fence where the ready-product emoji floats. */
const HOME_TOP: Record<string, number> = { coop: 2.7, pigpen: 1.7, den: 3.1, pasture: 1.8, sheeppen: 1.8 };
/** Roam area per home type (local coords): center + radii so pets wander their pen/paddock without clipping fences. */
const ROAM_CENTERS: Record<string, { x: number; z: number; r: number; rz: number }> = {
  coop: { x: 0, z: 1.55, r: 0.7, rz: 0.42 },
  pigpen: { x: 0, z: 0.15, r: 0.85, rz: 0.72 },
  den: { x: 0, z: 1.65, r: 1.0, rz: 0.55 },
  pasture: { x: 0, z: 0.25, r: 0.95, rz: 0.8 },
  sheeppen: { x: 0.15, z: 0.35, r: 0.8, rz: 0.68 },
};
const DECO_BOUNDS = { minX: -11.5, maxX: 14.5, minZ: -7.4, maxZ: 7.4 };
const PLANT_OFFSETS = [[-0.5, -0.4], [0.45, -0.35], [-0.15, 0.12], [0.55, 0.35], [-0.55, 0.45], [0.1, -0.55]] as const;
const GREEN = 0x3f9e4d, GREEN_D = 0x2f7d3c, WOOD = 0x8a5f3c;

/** One plant: sprout group (scales with growth) + fruit group (appears late). */
function buildPlantUnit(cropId: string): { sprout: THREE.Group; fruit: THREE.Group } {
  const sprout = new THREE.Group();
  const fruit = new THREE.Group();
  if (cropId === "carrot") {
    for (let k = 0; k < 3; k++) {
      const leaf = cone(0.07, 0.34, GREEN);
      leaf.position.set((k - 1) * 0.08, 0.28, (k % 2) * 0.06 - 0.03);
      leaf.rotation.z = (k - 1) * 0.45;
      sprout.add(leaf);
    }
    const top = cone(0.1, 0.16, 0xe87b2e); top.position.y = 0.1; fruit.add(top);
    const body = cone(0.085, 0.3, 0xe87b2e); body.rotation.x = Math.PI; body.position.y = 0.02; fruit.add(body);
  } else if (cropId === "wheat") {
    const offs = [[-0.09, 0], [0.07, 0.05], [0, -0.07]];
    for (const [ox, oz] of offs) {
      const stem = cyl(0.018, 0.025, 0.95, 0xb9a44f, 5);
      stem.position.set(ox, 0.47, oz); stem.rotation.z = ox * 1.6;
      sprout.add(stem);
      const head = cone(0.075, 0.34, 0xd9a441);
      head.position.set(ox * 1.8, 1.05, oz); head.rotation.z = ox * 1.6;
      fruit.add(head);
    }
  } else if (cropId === "corn") {
    const stem = cyl(0.04, 0.055, 1.4, GREEN_D, 6); stem.position.y = 0.7; sprout.add(stem);
    for (let k = 0; k < 4; k++) {
      const leaf = cone(0.07, 0.55, GREEN);
      const a = k * Math.PI * 0.9 + 0.5;
      leaf.position.set(Math.cos(a) * 0.16, 0.45 + k * 0.24, Math.sin(a) * 0.16);
      leaf.rotation.set(Math.sin(a) * 0.85, 0, -Math.cos(a) * 0.85);
      sprout.add(leaf);
    }
    const cob = cyl(0.07, 0.08, 0.34, 0xf2c531, 7);
    cob.position.set(0.14, 0.85, 0.05); cob.rotation.z = -0.55;
    fruit.add(cob);
    const husk = cone(0.09, 0.3, GREEN);
    husk.position.set(0.1, 0.68, 0.05); husk.rotation.z = -0.55 + Math.PI;
    husk.rotation.x = Math.PI;
    fruit.add(husk);
  } else { // pumpkin / melon vines
    const leafColor = cropId === "pumpkin" ? GREEN : 0x5db45e;
    for (let k = 0; k < 3; k++) {
      const leaf = ball(0.17, leafColor, 1, 0.45, 1);
      leaf.position.set((k - 1) * 0.2, 0.1, ((k * 7) % 3 - 1) * 0.14);
      leaf.rotation.y = k * 1.3;
      sprout.add(leaf);
    }
    const vine = cyl(0.025, 0.025, 0.7, GREEN_D, 5);
    vine.rotation.z = Math.PI / 2; vine.position.set(0.1, 0.05, 0.15);
    sprout.add(vine);
    const isPumpkin = cropId === "pumpkin";
    const fbody = ball(isPumpkin ? 0.3 : 0.33, isPumpkin ? 0xe07a24 : 0xcfe08f, 1, 0.78, 1);
    fbody.position.set(0.22, isPumpkin ? 0.22 : 0.24, 0.12);
    fruit.add(fbody);
    const fst = cyl(0.035, 0.045, 0.14, 0x6b4a2f, 5);
    fst.position.set(0.22, (isPumpkin ? 0.46 : 0.5), 0.12); fst.rotation.z = 0.3;
    fruit.add(fst);
  }
  return { sprout, fruit };
}

function buildAnimalMesh(animalId: string): THREE.Group {
  const g = new THREE.Group();
  const eyes = (parent: THREE.Group, y: number, z: number, spread: number, r: number) => {
    for (const sx of [-1, 1]) {
      const e = ball(r, 0x1a1a1a); e.castShadow = false;
      e.position.set(sx * spread, y, z);
      parent.add(e);
    }
  };
  const legs = (parent: THREE.Group, h: number, color: number, xs: number[], zs: number[]) => {
    for (const lx of xs) for (const lz of zs) {
      const leg = cyl(0.055, 0.05, h, color, 6);
      leg.position.set(lx, h / 2, lz);
      parent.add(leg);
    }
  };
  if (animalId === "chicken") {
    const body = ball(0.34, 0xf7f3e8, 1, 0.85, 1.05); body.position.y = 0.42; g.add(body);
    for (const sx of [-1, 1]) {
      const wing = ball(0.2, 0xede5d3, 0.4, 0.7, 1); wing.position.set(sx * 0.3, 0.42, -0.02); g.add(wing);
      const leg = cyl(0.025, 0.025, 0.2, 0xe8a33d, 5); leg.position.set(sx * 0.12, 0.1, 0.05); g.add(leg);
    }
    const tail = cone(0.16, 0.4, 0xe8e0cc); tail.position.set(0, 0.6, -0.32); tail.rotation.x = -0.8; g.add(tail);
    const head = ball(0.2, 0xf7f3e8); head.position.set(0, 0.74, 0.3); g.add(head);
    const beak = cone(0.07, 0.18, 0xe87b2e); beak.position.set(0, 0.72, 0.5); beak.rotation.x = Math.PI / 2; g.add(beak);
    for (const dz of [0.24, 0.32]) {
      const comb = ball(0.07, 0xd63a32); comb.position.set(0, 0.92, dz); g.add(comb);
    }
    eyes(g, 0.79, 0.44, 0.11, 0.032);
  } else if (animalId === "cow") {
    const body = ball(0.56, 0xb9835a, 1.25, 0.9, 0.9); body.position.y = 0.78; g.add(body);
    for (const [px, pz, s] of [[-0.2, 0.42, 0.24], [0.35, -0.4, 0.2]] as const) {
      const patch = ball(s, 0xf3ead9, 1, 0.7, 0.35); patch.position.set(px, 0.9, pz); g.add(patch);
    }
    const head = ball(0.35, 0xc99a6d, 0.88, 0.92, 0.95); head.position.set(0, 0.98, 0.62); g.add(head);
    const snout = ball(0.19, 0xe8a7b8, 1.15, 0.7, 0.65); snout.position.set(0, 0.86, 0.9); g.add(snout);
    for (const sx of [-1, 1]) {
      const horn = cone(0.06, 0.22, 0xf0e2c0); horn.position.set(sx * 0.3, 1.28, 0.58); horn.rotation.z = sx * -0.7; g.add(horn);
      const ear = ball(0.13, 0xc99a6d, 1.3, 0.5, 0.8); ear.position.set(sx * 0.34, 1.12, 0.58); g.add(ear);
    }
    const udder = ball(0.16, 0xe8a7b8, 1, 0.8, 1); udder.position.set(0, 0.42, -0.42); g.add(udder);
    legs(g, 0.5, 0xa06a42, [-0.32, 0.32], [-0.32, 0.32]);
    eyes(g, 1.08, 0.88, 0.17, 0.045);
  } else if (animalId === "horse") {
    const bodyC = 0xa06a42, dark = 0x4a3520;
    legs(g, 0.78, bodyC, [-0.27, 0.27], [-0.42, 0.42]);
    for (const lx of [-0.27, 0.27]) for (const lz of [-0.42, 0.42]) {
      const hoof = cyl(0.075, 0.08, 0.09, dark, 6); hoof.position.set(lx, 0.045, lz); g.add(hoof);
    }
    const body = ball(0.62, bodyC, 0.92, 0.95, 1.38); body.position.y = 1.08; g.add(body);
    const neck = cyl(0.15, 0.22, 0.75, bodyC, 7); neck.position.set(0, 1.5, 0.68); neck.rotation.x = 0.65; g.add(neck);
    const mane = box(0.09, 0.7, 0.34, dark); mane.position.set(0, 1.66, 0.52); mane.rotation.x = 0.65; g.add(mane);
    const head = box(0.34, 0.38, 0.64, 0xb07a4e); head.position.set(0, 1.78, 0.98); head.rotation.x = 0.45; g.add(head);
    const muzzle = box(0.26, 0.27, 0.32, 0xe8d3ae); muzzle.position.set(0, 1.62, 1.26); muzzle.rotation.x = 0.45; g.add(muzzle);
    for (const sx of [-1, 1]) {
      const ear = cone(0.06, 0.18, bodyC); ear.position.set(sx * 0.12, 2.02, 0.8); ear.rotation.z = sx * -0.25; g.add(ear);
    }
    const tail = cone(0.11, 0.72, dark); tail.position.set(0, 1.18, -0.88); tail.rotation.x = 2.75; g.add(tail);
    eyes(g, 1.84, 1.14, 0.18, 0.045);
  } else if (animalId === "sheep") {
    const wool = 0xf7f2e7, dark = 0x5b4a3f;
    for (const [px, py, pz, s] of [[0, 0.62, 0, 0.5], [0.3, 0.55, 0.15, 0.38], [-0.3, 0.55, -0.1, 0.4], [0.1, 0.82, -0.2, 0.36], [-0.15, 0.8, 0.25, 0.34], [0.25, 0.74, -0.3, 0.32]] as const) {
      const b = ball(s, wool); b.position.set(px, py, pz); g.add(b);
    }
    const head = ball(0.26, dark, 0.9, 0.95, 1.1); head.position.set(0, 0.68, 0.52); g.add(head);
    const snout = ball(0.14, 0x6e5a4c, 1, 0.8, 1); snout.position.set(0, 0.6, 0.72); g.add(snout);
    for (const sx of [-1, 1]) {
      const ear = ball(0.11, dark, 1.3, 0.55, 0.8); ear.position.set(sx * 0.27, 0.78, 0.5); g.add(ear);
    }
    const top = ball(0.2, wool); top.position.set(0, 0.92, 0.46); g.add(top);
    legs(g, 0.36, dark, [-0.24, 0.24], [-0.26, 0.26]);
    eyes(g, 0.74, 0.7, 0.12, 0.04);
  } else { // pig
    const body = ball(0.5, 0xf2a7bb, 1.15, 0.88, 0.95); body.position.y = 0.6; g.add(body);
    const head = ball(0.34, 0xf5b3c4); head.position.set(0, 0.76, 0.48); g.add(head);
    const snout = cyl(0.13, 0.13, 0.1, 0xe87f9d, 10); snout.position.set(0, 0.7, 0.8); snout.rotation.x = Math.PI / 2; g.add(snout);
    for (const sx of [-1, 1]) {
      const ear = cone(0.11, 0.22, 0xe87f9d); ear.position.set(sx * 0.22, 1.05, 0.45); ear.rotation.z = sx * -0.35; g.add(ear);
      const nostril = ball(0.03, 0x9c4a63); nostril.castShadow = false; nostril.position.set(sx * 0.05, 0.7, 0.86); g.add(nostril);
    }
    const tail = cone(0.05, 0.2, 0xe87f9d); tail.position.set(0, 0.78, -0.48); tail.rotation.x = -2.2; g.add(tail);
    legs(g, 0.34, 0xe87f9d, [-0.28, 0.28], [-0.26, 0.28]);
    eyes(g, 0.84, 0.74, 0.15, 0.04);
  }
  return g;
}

function buildTree(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const trunk = cyl(0.14 * scale, 0.2 * scale, 1.1 * scale, 0x6b4a2f, 7); trunk.position.y = 0.55 * scale; g.add(trunk);
  const blobs: Array<[number, number, number, number]> = [[0, 1.55, 0, 0.85], [-0.55, 1.25, 0.15, 0.6], [0.55, 1.3, -0.1, 0.62], [0.1, 1.95, 0.25, 0.55]];
  for (const [x, y, z, r] of blobs) {
    const b = ball(r * scale, y > 1.8 ? 0x4cb85c : GREEN, 1, 0.9, 1);
    b.position.set(x * scale, y * scale, z * scale);
    g.add(b);
  }
  return g;
}

function buildBush(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const shades = [0x3f9e4d, 0x4cb85c, 0x2f7d3c];
  const blobs: Array<[number, number, number, number]> = [[0, 0.42, 0, 0.55], [0.42, 0.34, 0.12, 0.42], [-0.42, 0.34, -0.1, 0.44], [0.15, 0.3, -0.35, 0.38], [-0.2, 0.28, 0.32, 0.36]];
  blobs.forEach(([x, y, z, r], i) => {
    const b = ball(r * scale, shades[i % shades.length], 1, 0.8, 1);
    b.position.set(x * scale, y * scale, z * scale);
    g.add(b);
  });
  return g;
}

function buildGrassTuft(scale = 1): THREE.Group {
  const g = new THREE.Group();
  for (const [ox, oz, h, lean] of [[0, 0, 0.55, 0], [-0.13, 0.07, 0.42, 0.35], [0.14, -0.06, 0.48, -0.3]] as const) {
    const c = cone(0.07 * scale, h * scale, 0x4c9440);
    c.position.set(ox * scale, (h * scale) / 2, oz * scale);
    c.rotation.z = lean;
    c.castShadow = false;
    g.add(c);
  }
  return g;
}

/** Shop keeper NPC: straw-hat farmer behind a market counter. Clicking opens the Shop. */
function buildShopKeeper(): THREE.Group {
  const g = new THREE.Group();
  // Counter
  const counter = box(1.7, 0.55, 0.7, 0x8a5f3c); counter.position.set(0, 0.28, 0.85); g.add(counter);
  const counterTop = box(1.85, 0.08, 0.85, 0xa84a38); counterTop.position.set(0, 0.59, 0.85); g.add(counterTop);
  for (const sx of [-0.55, 0, 0.55]) {
    const veg = ball(0.13, sx === 0 ? 0xe87b2e : 0x4cb85c, 1, 0.85, 1);
    veg.position.set(sx, 0.72, 0.85); g.add(veg);
  }
  // Legs & boots
  for (const sx of [-1, 1]) {
    const leg = cyl(0.09, 0.1, 0.55, 0x4a5a7a, 6); leg.position.set(sx * 0.16, 0.28, 0); g.add(leg);
    const boot = box(0.16, 0.1, 0.28, 0x4a3520); boot.position.set(sx * 0.16, 0.05, 0.06); g.add(boot);
  }
  // Body (shirt + apron)
  const torso = cyl(0.3, 0.36, 0.75, 0x3a9e8f, 10); torso.position.y = 0.92; g.add(torso);
  const apron = box(0.5, 0.6, 0.08, 0xf3ead9); apron.position.set(0, 0.88, 0.3); g.add(apron);
  // Arms resting toward the counter
  for (const sx of [-1, 1]) {
    const arm = cyl(0.075, 0.085, 0.62, 0x3a9e8f, 6);
    arm.position.set(sx * 0.4, 0.98, 0.18); arm.rotation.x = -0.85; arm.rotation.z = sx * 0.25;
    g.add(arm);
    const hand = ball(0.09, 0xf2c49b); hand.position.set(sx * 0.48, 0.8, 0.42); g.add(hand);
  }
  // Head + straw hat + smile eyes
  const head = ball(0.27, 0xf2c49b); head.position.y = 1.52; g.add(head);
  for (const sx of [-1, 1]) {
    const eye = ball(0.035, 0x1a1a1a); eye.castShadow = false;
    eye.position.set(sx * 0.1, 1.56, 0.24); g.add(eye);
    const cheek = ball(0.06, 0xf0a78b, 1, 0.7, 0.5); cheek.castShadow = false;
    cheek.position.set(sx * 0.17, 1.44, 0.2); g.add(cheek);
  }
  const brim = cyl(0.46, 0.46, 0.05, 0xe8cf7a, 12); brim.position.y = 1.72; g.add(brim);
  const crown = cyl(0.22, 0.27, 0.2, 0xe8cf7a, 10); crown.position.y = 1.84; g.add(crown);
  const band = cyl(0.28, 0.28, 0.07, 0xa84a38, 10); band.position.y = 1.76; g.add(band);
  return g;
}

/** Landscape architect NPC: hard-hat engineer with blueprints, standing by a drafting table. */
function buildArchitect(): THREE.Group {
  const g = new THREE.Group();
  // Drafting table
  const table = box(1.6, 0.5, 0.8, 0x7a5f3c); table.position.set(0, 0.25, 0.8); g.add(table);
  const tableTop = box(1.75, 0.06, 0.95, 0x9a7a4c); tableTop.position.set(0, 0.53, 0.8); g.add(tableTop);
  // Blueprint roll
  const roll = cyl(0.08, 0.08, 0.35, 0xffffff, 8); roll.position.set(-0.3, 0.6, 0.8); roll.rotation.z = 0.15; g.add(roll);
  const rollEnd = cyl(0.1, 0.1, 0.06, 0xa84a38, 8); rollEnd.position.set(-0.3, 0.6, 0.98); g.add(rollEnd);
  // Coffee mug
  const mug = cyl(0.08, 0.08, 0.12, 0x2a1c10, 8); mug.position.set(0.45, 0.58, 0.8); g.add(mug);
  // Legs & boots
  for (const sx of [-1, 1]) {
    const leg = cyl(0.09, 0.1, 0.55, 0x2a2a3a, 6); leg.position.set(sx * 0.16, 0.28, 0); g.add(leg);
    const boot = box(0.16, 0.1, 0.28, 0x1a1a1a); boot.position.set(sx * 0.16, 0.05, 0.06); g.add(boot);
  }
  // Body (work shirt + tool belt)
  const torso = cyl(0.3, 0.36, 0.75, 0x4a6a8f, 10); torso.position.y = 0.92; g.add(torso);
  const belt = box(0.62, 0.12, 0.08, 0x3a2a1a); belt.position.set(0, 0.72, 0.36); g.add(belt);
  for (const sx of [-1, 1]) {
    const pouch = box(0.14, 0.14, 0.08, 0x5a3a2a); pouch.position.set(sx * 0.3, 0.72, 0.36); g.add(pouch);
  }
  // Arms - one holding a measuring tape
  const armL = cyl(0.075, 0.085, 0.62, 0x4a6a8f, 6);
  armL.position.set(-0.4, 0.98, 0.18); armL.rotation.x = -0.85; armL.rotation.z = -0.25;
  g.add(armL);
  const handL = ball(0.09, 0xf2c49b); handL.position.set(-0.48, 0.8, 0.42); g.add(handL);
  const tape = cyl(0.06, 0.06, 0.25, 0xfcd34d, 8); tape.position.set(-0.48, 0.85, 0.5); tape.rotation.x = -0.5; g.add(tape);
  const armR = cyl(0.075, 0.085, 0.62, 0x4a6a8f, 6);
  armR.position.set(0.4, 0.98, 0.18); armR.rotation.x = -0.7; armR.rotation.z = 0.2;
  g.add(armR);
  const handR = ball(0.09, 0xf2c49b); handR.position.set(0.48, 0.8, 0.42); g.add(handR);
  // Head + hard hat
  const head = ball(0.27, 0xf2c49b); head.position.y = 1.52; g.add(head);
  for (const sx of [-1, 1]) {
    const eye = ball(0.035, 0x1a1a1a); eye.castShadow = false;
    eye.position.set(sx * 0.1, 1.56, 0.24); g.add(eye);
    const brow = box(0.08, 0.03, 0.04, 0x8a7a6a); brow.position.set(sx * 0.1, 1.62, 0.24); g.add(brow);
  }
  // Hard hat
  const hatBrim = cyl(0.4, 0.4, 0.05, 0xfcd34d, 12); hatBrim.position.y = 1.72; g.add(hatBrim);
  const hatCrown = cyl(0.24, 0.28, 0.22, 0xfcd34d, 10); hatCrown.position.y = 1.85; g.add(hatCrown);
  const hatBand = cyl(0.28, 0.28, 0.07, 0xa84a38, 10); hatBand.position.y = 1.76; g.add(hatBand);
  return g;
}

function buildDecoration(id: string): THREE.Group {
  const g = new THREE.Group();
  if (id === "tree") {
    g.add(buildTree(1));
  } else if (id === "flowers") {
    const colors = [0xf28bb4, 0xffd94d, 0xb48ce8, 0xffffff, 0xe85d5d];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const stem = cyl(0.02, 0.025, 0.4, GREEN_D, 5);
      stem.position.set(Math.cos(a) * 0.3, 0.2, Math.sin(a) * 0.3);
      g.add(stem);
      const head = ball(0.11, colors[k], 1, 0.8, 1);
      head.position.set(Math.cos(a) * 0.3, 0.45, Math.sin(a) * 0.3);
      g.add(head);
    }
  } else if (id === "fence") {
    for (let k = 0; k < 3; k++) {
      const post = box(0.12, 0.75, 0.12, WOOD);
      post.position.set(-0.8 + k * 0.8, 0.37, 0);
      g.add(post);
    }
    for (const y of [0.25, 0.55]) {
      const rail = box(1.9, 0.09, 0.06, 0x9c7248);
      rail.position.set(0, y, 0.06);
      g.add(rail);
    }
  } else if (id === "pond") {
    const rim = cyl(0.95, 1.0, 0.1, 0xd8c28e, 14); rim.position.y = 0.05; g.add(rim);
    const water = cyl(0.82, 0.82, 0.08, 0x4db8e8, 14); water.position.y = 0.1; water.castShadow = false; g.add(water);
    const duckBody = ball(0.17, 0xffffff, 1, 0.85, 1.1); duckBody.position.set(0.25, 0.2, 0.1); g.add(duckBody);
    const duckHead = ball(0.11, 0xffffff); duckHead.position.set(0.25, 0.36, 0.26); g.add(duckHead);
    const beak = cone(0.05, 0.13, 0xe87b2e); beak.position.set(0.25, 0.34, 0.39); beak.rotation.x = Math.PI / 2; g.add(beak);
  } else { // statue
    const base = box(0.75, 0.45, 0.75, 0x8b9094); base.position.y = 0.22; g.add(base);
    const body = box(0.48, 0.85, 0.32, 0x9aa0a3); body.position.y = 0.87; g.add(body);
    const head = ball(0.27, 0x9aa0a3, 0.9, 1.15, 0.9); head.position.y = 1.55; g.add(head);
    const brow = box(0.42, 0.09, 0.1, 0x7e858a); brow.position.set(0, 1.66, 0.22); g.add(brow);
  }
  return g;
}

function addFenceSquare(g: THREE.Group, size: number, color = WOOD) {
  const h = size / 2;
  for (const [px, pz] of [[-h, -h], [h, -h], [-h, h], [h, h]] as const) {
    const post = box(0.13, 0.8, 0.13, color);
    post.position.set(px, 0.45, pz);
    g.add(post);
  }
  for (const y of [0.32, 0.62]) {
    for (const s of [-1, 1]) {
      const railX = box(size + 0.1, 0.09, 0.06, color); railX.position.set(0, y, s * h); g.add(railX);
      const railZ = box(0.06, 0.09, size + 0.1, color); railZ.position.set(s * h, y, 0); g.add(railZ);
    }
  }
}

function buildHome(type: string): THREE.Group {
  const g = new THREE.Group();
  if (type === "coop") {
    for (const [lx, lz] of [[-0.65, -0.55], [0.65, -0.55], [-0.65, 0.55], [0.65, 0.55]] as const) {
      const leg = cyl(0.06, 0.06, 0.3, WOOD, 6); leg.position.set(lx, 0.15, lz); g.add(leg);
    }
    const walls = box(1.7, 1.0, 1.5, 0xd9b380); walls.position.y = 0.82; g.add(walls);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.85, 4), std(0xa84a38));
    roof.rotation.y = Math.PI / 4; roof.scale.set(1.18, 1, 1.05); roof.position.y = 1.72; roof.castShadow = true; roof.receiveShadow = true;
    g.add(roof);
    const door = box(0.6, 0.7, 0.07, 0x2a1c10); door.position.set(0, 0.72, 0.76); g.add(door);
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.06), std(0xffd94d, { emissive: 0xffca3d, emissiveIntensity: 0.8 }));
    win.position.set(-0.48, 1.0, 0.76); g.add(win);
    const ramp = box(0.65, 0.06, 1.0, 0x9c7248); ramp.position.set(0, 0.22, 1.15); ramp.rotation.x = 0.38; g.add(ramp);
    const perch = cyl(0.035, 0.035, 1.5, WOOD, 6); perch.rotation.z = Math.PI / 2; perch.position.set(0, 0.38, 1.0); g.add(perch);
    const straw = cyl(0.75, 0.85, 0.09, 0xe8cf7a, 12); straw.position.set(0, 0.05, 1.45); straw.castShadow = false; g.add(straw);
  } else if (type === "pigpen") {
    const base = cyl(1.35, 1.45, 0.12, 0x8a6b48, 14); base.position.y = 0.06; base.castShadow = false; g.add(base);
    const mud = cyl(0.95, 1.0, 0.07, 0x6e5133, 14); mud.position.set(-0.15, 0.13, 0.1); mud.castShadow = false; g.add(mud);
    addFenceSquare(g, 2.5);
    const trough = box(0.9, 0.24, 0.4, 0x7a8894); trough.position.set(0.85, 0.18, 0.85); trough.rotation.y = 0.4; g.add(trough);
  } else if (type === "den") {
    const walls = box(2.3, 1.5, 1.9, 0x8a6242); walls.position.y = 0.8; g.add(walls);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.95, 1.0, 4), std(0x6e3b2e));
    roof.rotation.y = Math.PI / 4; roof.scale.set(1.15, 1, 1.0); roof.position.y = 2.02; roof.castShadow = true; roof.receiveShadow = true;
    g.add(roof);
    const door = box(0.95, 1.3, 0.08, 0x241608); door.position.set(0, 0.68, 0.96); g.add(door);
    for (const rz of [-0.72, 0.72]) {
      const brace = box(1.25, 0.09, 0.05, 0xd9b380);
      brace.position.set(0, 0.68, 1.0); brace.rotation.z = rz;
      g.add(brace);
    }
    const hay = cyl(0.42, 0.42, 0.7, 0xe8cf7a, 10); hay.rotation.z = Math.PI / 2; hay.position.set(1.4, 0.42, 0.6); g.add(hay);
    // Front paddock rails.
    for (const [px, pz] of [[-1.6, 2.3], [1.6, 2.3], [-1.6, 1.0], [1.6, 1.0]] as const) {
      const post = box(0.13, 0.85, 0.13, WOOD); post.position.set(px, 0.47, pz); g.add(post);
    }
    for (const y of [0.35, 0.65]) {
      const front = box(3.3, 0.09, 0.06, WOOD); front.position.set(0, y, 2.3); g.add(front);
      for (const s of [-1, 1]) {
        const side = box(0.06, 0.09, 1.35, WOOD); side.position.set(s * 1.6, y, 1.65); g.add(side);
      }
    }
  } else if (type === "sheeppen") {
    const grassDisc = cyl(1.3, 1.4, 0.09, 0x74b95e, 14); grassDisc.position.y = 0.05; grassDisc.castShadow = false; g.add(grassDisc);
    addFenceSquare(g, 2.4);
    const shelter = box(1.1, 0.8, 0.9, 0xc9a06b); shelter.position.set(-0.45, 0.4, -0.55); g.add(shelter);
    const sroof = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.55, 4), std(0x7cb342));
    sroof.rotation.y = Math.PI / 4; sroof.position.set(-0.45, 1.05, -0.55); sroof.castShadow = true; sroof.receiveShadow = true;
    g.add(sroof);
    const hay = cyl(0.34, 0.34, 0.55, 0xe8cf7a, 10); hay.rotation.z = Math.PI / 2; hay.position.set(0.75, 0.34, -0.6); g.add(hay);
    const trough = box(0.85, 0.24, 0.38, 0x7a8894); trough.position.set(0.7, 0.18, 0.8); trough.rotation.y = 0.3; g.add(trough);
  } else { // pasture
    const grassDisc = cyl(1.4, 1.5, 0.09, 0x74b95e, 14); grassDisc.position.y = 0.05; grassDisc.castShadow = false; g.add(grassDisc);
    addFenceSquare(g, 2.6);
    const trough = box(0.95, 0.26, 0.42, 0x7a8894); trough.position.set(-0.8, 0.2, 0.85); trough.rotation.y = -0.3; g.add(trough);
    const waterTop = box(0.8, 0.05, 0.3, 0x4db8e8); waterTop.position.set(-0.8, 0.32, 0.85); waterTop.rotation.y = -0.3; waterTop.castShadow = false; g.add(waterTop);
    const hay = cyl(0.36, 0.36, 0.6, 0xe8cf7a, 10); hay.rotation.z = Math.PI / 2; hay.position.set(0.9, 0.36, -0.7); g.add(hay);
  }
  return g;
}

/** Gray out a home group (locked homes read as unavailable at a glance). */
function grayify(root: THREE.Object3D) {
  root.traverse((o: any) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material) {
      const old = m.material as THREE.Material;
      m.material = std(0x8f8f8f);
      old.dispose();
    }
  });
}

/* ---------------- component ---------------- */

export default function FarmGame({ me, sendWS, wsOpen, farmSignal, users, onClose }: Props) {
  const [farm, setFarm] = useState<any | null>(null);
  const [viewingId, setViewingId] = useState<string>(me.id);
  const [plantSeedId, setPlantSeedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "shop" | "bag" | "seedshop" | "landscapeshop">(null);
  const [wateringMode, setWateringMode] = useState(false);
  const [shopTab, setShopTab] = useState<"seeds" | "pets" | "pens" | "decor">("seeds");
  const [bagSelected, setBagSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingUnlock, setPendingUnlock] = useState<null | { kind: "plot" | "pen"; index: number; cost: number; buildMs: number }>(null);
  const [selectedHomeSlot, setSelectedHomeSlot] = useState<number | null>(null);
  const rotateHomeRef = useRef<((delta: number) => void) | null>(null);
  const selectHomeRef = useRef<((slot: number | null) => void) | null>(null);
  const [now, setNow] = useState(Date.now());
  const handledNonceRef = useRef(0);
  const viewingRef = useRef(me.id);
  viewingRef.current = viewingId;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rebuildRef = useRef<(() => void) | null>(null);
  const farmRef = useRef<any>(null);
  farmRef.current = farm;
  const meRef = useRef(me.id);
  meRef.current = me.id;
  const plantSeedRef = useRef<string | null>(null);
  plantSeedRef.current = plantSeedId;
  const wateringModeRef = useRef(false);
  wateringModeRef.current = wateringMode;
  const openShopRef = useRef<(() => void) | null>(null);
  const openLandscapeShopRef = useRef<(() => void) | null>(null);
  const sendWSRef = useRef(sendWS);
  sendWSRef.current = sendWS;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(t);
  }, [notice]);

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

  /* ----- Three.js scene (built once; farm contents rebuilt on snapshot change) ----- */
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);
    const canvas = renderer.domElement;
    canvas.style.touchAction = "none";
    canvas.style.cursor = "grab";

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87bfe8);
    scene.fog = new THREE.Fog(0x87bfe8, 42, 100);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    const camTarget = new THREE.Vector3(1.2, 0.3, -0.3);
    const goal = { theta: 0.55, phi: 0.95, radius: 21 };
    const cur = { ...goal };
    const applyCam = () => {
      camera.position.set(
        camTarget.x + cur.radius * Math.sin(cur.phi) * Math.sin(cur.theta),
        camTarget.y + cur.radius * Math.cos(cur.phi),
        camTarget.z + cur.radius * Math.sin(cur.phi) * Math.cos(cur.theta),
      );
      camera.lookAt(camTarget);
    };

    scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x8a6b48, 1.0));
    const sun = new THREE.DirectionalLight(0xfff2d9, 2.3);
    sun.position.set(9, 15, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -20; sun.shadow.camera.right = 20;
    sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -20;
    sun.shadow.camera.far = 60;
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    // Static environment: island grass, backdrop trees, clouds.
    const env = new THREE.Group();
    const grass = new THREE.Mesh(new THREE.CircleGeometry(36, 40), std(0x5da34e));
    grass.rotation.x = -Math.PI / 2; grass.position.y = -0.03; grass.receiveShadow = true;
    env.add(grass);
    // Farm patch will be created in rebuild() with dynamic landscape
    const rnd = (n: number) => {
      const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let i = 0, placed = 0; placed < 42 && i < 300; i++, placed++) {
      const tx = 1.5 + (rnd(i * 3 + 1) - 0.5) * 46;
      const tz = (rnd(i * 3 + 2) - 0.5) * 32;
      if (tx > -12.3 && tx < 15.3 && tz > -8.3 && tz < 8.3) { placed--; continue; } // keep tufts off the farm patch
      const tuft = cone(0.28 + rnd(i + 200) * 0.25, 0.9 + rnd(i + 300) * 0.9, i % 2 ? 0x4c9440 : 0x6cb45a);
      tuft.position.set(tx, 0.4, tz);
      tuft.castShadow = false;
      env.add(tuft);
    }
    for (const [tx, tz, ts] of [[-13.5, -7, 2.1], [16.5, -7.5, 2.4], [-14, 6.5, 1.9], [17, 6, 2.1], [-15, -1, 1.7]] as const) {
      const t = buildTree(ts);
      t.position.set(tx, 0, tz);
      env.add(t);
    }
    // Edge dressing: bushes & grass tufts ringing the farm patch (patch edge: x -12..15, z -8..8).
    const edgeSpots: Array<[number, number]> = [];
    for (let i = 0; i < 14; i++) edgeSpots.push([-12 + i * 2.1, i % 2 ? -8.35 : 8.35]);
    for (let i = 0; i < 9; i++) { edgeSpots.push([-12.45, -7 + i * 1.75]); edgeSpots.push([15.45, -7 + i * 1.75]); }
    edgeSpots.forEach(([bx, bz], i) => {
      const bush = buildBush(0.8 + rnd(i + 500) * 0.55);
      bush.position.set(bx + (rnd(i + 600) - 0.5) * 0.7, 0, bz + (rnd(i + 700) - 0.5) * 0.5);
      bush.rotation.y = rnd(i + 800) * Math.PI * 2;
      env.add(bush);
      const tuft = buildGrassTuft(0.9 + rnd(i + 900) * 0.5);
      tuft.position.set(bx + (rnd(i + 1000) - 0.5) * 1.6, 0, bz + (rnd(i + 1100) - 0.5) * 1.2);
      tuft.rotation.y = rnd(i + 1200) * Math.PI * 2;
      env.add(tuft);
    });
    const clouds: THREE.Group[] = [];
    for (let i = 0; i < 4; i++) {
      const cl = new THREE.Group();
      for (let k = 0; k < 4; k++) {
        const puff = ball(0.9 + rnd(i * 10 + k) * 0.8, 0xffffff, 1.3, 0.62, 1);
        puff.castShadow = false; puff.receiveShadow = false;
        puff.position.set(k * 1.3 - 1.8, rnd(i + k) * 0.3, (rnd(i * 3 + k) - 0.5) * 0.8);
        cl.add(puff);
      }
      cl.position.set(-18 + i * 11, 9.5 + (i % 2) * 2.2, -8 - (i % 3) * 3);
      clouds.push(cl);
      env.add(cl);
    }
    scene.add(env);

    // Dynamic farm contents.
    interface PlotAnim { sprouts: THREE.Group[]; fruits: THREE.Group[]; plantedAt: number; readyAt: number; cropId: string }
    interface AnimalAnim { group: THREE.Group; base: THREE.Vector3; phase: number; product: boolean; cx: number; cz: number; r: number; rz: number }
    let farmGroup: THREE.Group | null = null;
    let clickTargets: THREE.Object3D[] = [];
    let decoTargets: THREE.Object3D[] = [];
    let homeTargets: THREE.Object3D[] = [];
    const homeGroups = new Map<number, THREE.Group>();
    let selectedSlotLocal: number | null = null;

    // Selection ring shown under the selected home.
    const selRing = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.05, 40),
      new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    selRing.rotation.x = -Math.PI / 2;
    selRing.position.y = 0.09;
    selRing.visible = false;
    scene.add(selRing);

    const selectHome = (slot: number | null) => {
      selectedSlotLocal = slot;
      setSelectedHomeSlot(slot);
    };
    selectHomeRef.current = selectHome;
    const rotateSelected = (delta: number) => {
      if (selectedSlotLocal === null) return;
      const hg = homeGroups.get(selectedSlotLocal);
      if (!hg) return;
      hg.rotation.y += delta;
      const twoPi = Math.PI * 2;
      const rot = Math.round((((hg.rotation.y % twoPi) + twoPi) % twoPi) * 100) / 100;
      sendWSRef.current({
        type: "farm_place_home", slotIndex: selectedSlotLocal,
        x: Math.round(hg.position.x * 100) / 100, z: Math.round(hg.position.z * 100) / 100, rot,
      });
    };
    rotateHomeRef.current = rotateSelected;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "r" || e.key === "R") rotateSelected(e.shiftKey ? -Math.PI / 4 : Math.PI / 4);
    };
    window.addEventListener("keydown", onKey);
    const plotAnims = new Map<number, PlotAnim>();
    const animalAnims: AnimalAnim[] = [];
    const bobSprites: THREE.Sprite[] = [];
    const keeperTimers: THREE.Sprite[] = [];
    const sparkleMats: THREE.SpriteMaterial[] = [];
    let pulseMats: THREE.MeshStandardMaterial[] = [];

    const rebuild = () => {
      if (farmGroup) { scene.remove(farmGroup); disposeObject(farmGroup); }
      farmGroup = new THREE.Group();
      clickTargets = [];
      decoTargets = [];
      homeTargets = [];
      homeGroups.clear();
      plotAnims.clear();
      animalAnims.length = 0;
      bobSprites.length = 0;
      keeperTimers.length = 0;
      sparkleMats.length = 0;
      pulseMats = [];
      const f = farmRef.current;
      if (f) {
        if (f.ownerId !== meRef.current) selectHome(null);
        // Farm patch with dynamic landscape
        const currentLandscape = f.currentLandscape ?? "dirt";
        const l = LANDSCAPES[currentLandscape] ?? LANDSCAPES.dirt;
        const patchMat = std(l.color, { roughness: l.roughness ?? 0.95, metalness: l.metalness ?? 0 });
        const patch = box(27, 0.1, 16, l.color);
        patch.material = patchMat;
        patch.position.set(1.5, 0.02, 0); patch.castShadow = false; patch.receiveShadow = true;
        farmGroup.add(patch);
        const mine = f.ownerId === meRef.current;
        // Plots
        for (const p of f.plots) {
          const { x, z } = PLOT_POS(p.index);
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.userData = { kind: "plot", index: p.index };
          const soilMat = std(p.unlocked ? 0x6b4a2f : 0x5c5c5c);
          const tile = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.24, 1.9), soilMat);
          tile.position.y = 0.19; tile.castShadow = true; tile.receiveShadow = true;
          g.add(tile);
          for (let r = 0; r < 3; r++) {
            const ridge = box(1.7, 0.09, 0.24, p.unlocked ? 0x54381f : 0x4c4c4c);
            ridge.position.set(0, 0.34, -0.55 + r * 0.55);
            g.add(ridge);
          }
          if (!p.unlocked) {
            const lock = emojiSprite("🔒", 0.75);
            lock.position.y = 0.85;
            g.add(lock);
            if (mine && p.index === f.unlockedPlots) pulseMats.push(soilMat);
          } else if (p.unlockReadyAt && p.unlockReadyAt > Date.now()) {
            const cone = emojiSprite("🚧", 0.9);
            cone.position.y = 0.95;
            (cone as any).userData.baseY = 0.95;
            g.add(cone);
            bobSprites.push(cone);
            pulseMats.push(soilMat);
          } else if (p.cropId) {
            const sprouts: THREE.Group[] = [];
            const fruits: THREE.Group[] = [];
            for (const [ox, oz] of PLANT_OFFSETS) {
              const unit = buildPlantUnit(p.cropId);
              unit.sprout.position.set(ox, 0.36, oz);
              unit.fruit.position.set(ox, 0.36, oz);
              g.add(unit.sprout, unit.fruit);
              sprouts.push(unit.sprout);
              fruits.push(unit.fruit);
            }
            plotAnims.set(p.index, { sprouts, fruits, plantedAt: p.plantedAt ?? 0, readyAt: p.readyAt ?? 0, cropId: p.cropId });
            if (p.watered && p.readyAt && p.readyAt > Date.now()) {
              const drop = emojiSprite("💧", 0.5);
              drop.position.set(0.62, 1.15, -0.62);
              (drop as any).userData.baseY = 1.15;
              g.add(drop);
              bobSprites.push(drop);
            }
            if (p.waterBoost > 0) {
              const boost = emojiSprite("✨", 0.45);
              boost.position.set(-0.62, 1.2, -0.62);
              (boost as any).userData.baseY = 1.2;
              g.add(boost);
              bobSprites.push(boost);
            }
            if (p.readyAt && p.readyAt <= Date.now()) {
              for (const [sx, sy] of [[-0.5, 1.25], [0.55, 1.55]] as const) {
                const sp = emojiSprite("✨", 0.55);
                sp.position.set(sx, sy, 0);
                g.add(sp);
                sparkleMats.push(sp.material as THREE.SpriteMaterial);
              }
            }
          }
          farmGroup.add(g);
          clickTargets.push(g);
        }
        // Built animal homes only (west side): placed/rotated by the owner, draggable.
        for (const a of f.animals) {
          if (!a.unlocked) continue; // unbuilt homes aren't shown — buy them from the bar below
          if (a.unlockReadyAt && a.unlockReadyAt > Date.now()) continue; // under construction — appears when the timer finishes
          const hl = f.homeLayout?.[a.slot] ?? {};
          const def = HOME_POS(a.slot);
          const hx = Number(hl.x), hz = Number(hl.z), hrot = Number(hl.rot);
          const x = Number.isFinite(hx) ? hx : def.x;
          const z = Number.isFinite(hz) ? hz : def.z;
          const homeType = HOME_TYPES[a.slot] ?? "pasture";
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.rotation.y = Number.isFinite(hrot) ? hrot : Math.PI / 2;
          g.userData = { kind: "pen", slot: a.slot, dragKind: "home" };
          g.add(buildHome(homeType));
          if (a.animalId) {
            const lp = ANIMAL_LOCAL_POS[homeType];
            const mesh = buildAnimalMesh(a.animalId);
            mesh.position.set(lp.x, lp.y, lp.z);
            mesh.rotation.y = a.slot * 0.9;
            g.add(mesh);
            const ready = !!a.readyAt && a.readyAt <= Date.now();
            if (ready) {
              const topY = HOME_TOP[homeType] ?? 2.6;
              const productSprite = emojiSprite(ANIMALS[a.animalId]?.productEmoji ?? "✨", 1.05);
              productSprite.position.set(0, topY, 0);
              (productSprite as any).userData.baseY = topY;
              g.add(productSprite);
              bobSprites.push(productSprite);
            }
            const roam = ROAM_CENTERS[homeType] ?? { x: lp.x, z: lp.z, r: 0.8, rz: 0.65 };
            animalAnims.push({ group: mesh, base: new THREE.Vector3(lp.x, lp.y, lp.z), phase: a.slot * 1.7 + 0.6, product: ready, cx: roam.x, cz: roam.z, r: roam.r, rz: roam.rz });
          }
          farmGroup.add(g);
          clickTargets.push(g);
          homeTargets.push(g);
          homeGroups.set(a.slot, g);
        }
        // Shop keeper NPC at the east edge of the map: click to open the Seed Shop.
        {
          const keeper = new THREE.Group();
          keeper.position.set(13.7, 0, 0);
          keeper.rotation.y = -Math.PI / 2 + 0.35;
          keeper.userData = { kind: "shopkeeper" };
          keeper.add(buildShopKeeper());
          const tag = emojiSprite("🛍️", 0.8);
          tag.position.set(0, 2.65, 0);
          (tag as any).userData.baseY = 2.65;
          keeper.add(tag);
          bobSprites.push(tag);
          // Restock timer above keeper
          const timerSprite = emojiSprite("⏳ 5:00", 0.7);
          timerSprite.position.set(0, 3.3, 0);
          (timerSprite as any).isShopTimer = true;
          keeper.add(timerSprite);
          keeperTimers.push(timerSprite);
          farmGroup.add(keeper);
          clickTargets.push(keeper);
        }
        // Landscape architect NPC beside the seed shopkeeper: click to open the Ground Shop.
        {
          const architect = new THREE.Group();
          architect.position.set(13.7, 0, 2.2);
          architect.rotation.y = -Math.PI / 2 + 0.35;
          architect.userData = { kind: "landscape_architect" };
          architect.add(buildArchitect());
          const tag2 = emojiSprite("🏗️", 0.8);
          tag2.position.set(0, 2.65, 0);
          (tag2 as any).userData.baseY = 2.65;
          architect.add(tag2);
          bobSprites.push(tag2);
          farmGroup.add(architect);
          clickTargets.push(architect);
        }
        // Decorations: placed instances at server-stored positions (draggable in own farm).
        const order = ["tree", "flowers", "fence", "pond", "statue"];
        const defaultPos = (slot: number) => ({ x: -5.6 + (slot % 7) * 2.25 + Math.floor(slot / 7) * 0.8, z: -5.0 - Math.floor(slot / 7) * 1.4 });
        let fallbackSlot = 0;
        let decoCounter = 0;
        for (const id of order) {
          const raw = f.decorations?.[id];
          const instances: Array<{ x: number; z: number }> = [];
          if (Array.isArray(raw)) {
            for (const p of raw) {
              const x = Number(p?.x), z = Number(p?.z);
              instances.push(Number.isFinite(x) && Number.isFinite(z) ? { x, z } : defaultPos(fallbackSlot++));
            }
          } else if (typeof raw === "number" && raw > 0) {
            for (let k = 0; k < Math.floor(raw); k++) instances.push(defaultPos(fallbackSlot++));
          }
          for (let k = 0; k < instances.length; k++) {
            const deco = buildDecoration(id);
            deco.position.set(instances[k].x, 0.05, instances[k].z);
            deco.rotation.y = decoCounter * 0.7;
            deco.userData = { kind: "deco", dragKind: "deco", decorationId: id, instanceIndex: k };
            farmGroup.add(deco);
            clickTargets.push(deco);
            decoTargets.push(deco);
            decoCounter++;
          }
        }
      }
      scene.add(farmGroup);
    };
    rebuildRef.current = rebuild;
    rebuild();

    // Pointer controls: drag orbit, wheel/pinch zoom, click (no drag) to interact.
    const raycaster = new THREE.Raycaster();
    const pointers = new Map<number, { x: number; y: number }>();
    let lastPinch = 0;
    let downAt: { x: number; y: number } | null = null;
    let dragged = false;
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
    const tmpV = new THREE.Vector3();
    interface DecoDrag { group: THREE.Group; dragKind: string; decorationId: string; instanceIndex: number; slot: number; pointerId: number; offX: number; offZ: number; origX: number; origY: number; origZ: number; moved: boolean }
    let decoDrag: DecoDrag | null = null;
    const setRay = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
    };
    const pickGround = (clientX: number, clientY: number): THREE.Vector3 | null => {
      setRay(clientX, clientY);
      return raycaster.ray.intersectPlane(groundPlane, tmpV) ? tmpV : null;
    };
    const pickDraggable = (clientX: number, clientY: number): THREE.Group | null => {
      const f = farmRef.current;
      if (!f || f.ownerId !== meRef.current) return null; // only the owner drags farm objects
      setRay(clientX, clientY);
      const hits = raycaster.intersectObjects([...decoTargets, ...homeTargets], true);
      if (!hits.length) return null;
      let node: THREE.Object3D | null = hits[0].object;
      while (node && !node.userData?.dragKind) node = node.parent;
      return (node as THREE.Group | null) ?? null;
    };
    const clampGoal = () => {
      goal.phi = Math.min(1.32, Math.max(0.28, goal.phi));
      goal.radius = Math.min(46, Math.max(7.5, goal.radius));
    };
    const handleClick = (clientX: number, clientY: number) => {
      const f = farmRef.current;
      if (!f) return;
      setRay(clientX, clientY);
      const hits = raycaster.intersectObjects(clickTargets, true);
      if (!hits.length) { selectHome(null); return; }
      let node: THREE.Object3D | null = hits[0].object;
      while (node && !node.userData?.kind) node = node.parent;
      if (!node) return;
      const send = sendWSRef.current;
      const mine = f.ownerId === meRef.current;
      if (node.userData.kind === "plot") {
        const p = f.plots.find((pp: any) => pp.index === node!.userData.index);
        if (!p) return;
        if (!p.unlocked) {
          if (mine && p.index === f.unlockedPlots) {
            setPendingUnlock({ kind: "plot", index: p.index, cost: PLOT_UNLOCK_COSTS[p.index - START_PLOTS], buildMs: PLOT_BUILD_MS });
          }
          return;
        }
        if (p.unlockReadyAt && p.unlockReadyAt > Date.now()) return; // still being built
        if (wateringModeRef.current && mine && p.cropId) {
          send({ type: "farm_water_boost", plotIndex: p.index });
          return;
        }
        if (!p.cropId) {
          if (mine && plantSeedRef.current) send({ type: "farm_plant", plotIndex: p.index, cropId: plantSeedRef.current });
          return;
        }
        const ready = !!p.readyAt && p.readyAt <= Date.now();
        if (ready) {
          if (mine) send({ type: "farm_harvest", plotIndex: p.index });
        } else if (!p.watered) {
          send({ type: "farm_water", ownerId: f.ownerId, plotIndex: p.index });
        }
      } else if (node.userData.kind === "shopkeeper") {
        openShopRef.current?.();
      } else if (node.userData.kind === "landscape_architect") {
        openLandscapeShopRef.current?.();
      } else if (node.userData.kind === "pen") {
        const a = f.animals.find((aa: any) => aa.slot === node!.userData.slot);
        if (!a || !a.unlocked || !mine) return;
        if (a.animalId && a.readyAt && a.readyAt <= Date.now()) {
          send({ type: "farm_collect", slotIndex: a.slot });
          return;
        }
        selectHome(a.slot);
      }
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        downAt = { x: e.clientX, y: e.clientY }; dragged = false;
        // Grabbing an own-farm decoration/home takes priority over orbiting.
        const grabbed = pickDraggable(e.clientX, e.clientY);
        const hitP = grabbed ? pickGround(e.clientX, e.clientY) : null;
        if (grabbed && hitP) {
          decoDrag = {
            group: grabbed, dragKind: String(grabbed.userData.dragKind),
            decorationId: String(grabbed.userData.decorationId ?? ""), instanceIndex: Number(grabbed.userData.instanceIndex ?? 0),
            slot: Number(grabbed.userData.slot ?? 0),
            pointerId: e.pointerId, offX: grabbed.position.x - hitP.x, offZ: grabbed.position.z - hitP.z,
            origX: grabbed.position.x, origY: grabbed.position.y, origZ: grabbed.position.z, moved: false,
          };
          grabbed.position.y = grabbed.position.y + 0.22;
        }
      } else if (pointers.size === 2 && decoDrag) {
        // Second finger cancels the drag (restore, no save) and pinch takes over.
        decoDrag.group.position.set(decoDrag.origX, decoDrag.origY, decoDrag.origZ);
        decoDrag = null;
      }
      canvas.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (decoDrag && decoDrag.pointerId === e.pointerId) {
        const p = pickGround(e.clientX, e.clientY);
        if (p) {
          decoDrag.group.position.x = Math.min(DECO_BOUNDS.maxX, Math.max(DECO_BOUNDS.minX, p.x + decoDrag.offX));
          decoDrag.group.position.z = Math.min(DECO_BOUNDS.maxZ, Math.max(DECO_BOUNDS.minZ, p.z + decoDrag.offZ));
          if (Math.hypot(decoDrag.group.position.x - decoDrag.origX, decoDrag.group.position.z - decoDrag.origZ) > 0.02) decoDrag.moved = true;
        }
        return;
      }
      if (pointers.size === 1) {
        if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) dragged = true;
        goal.theta -= dx * 0.005;
        goal.phi -= dy * 0.005;
      } else if (pointers.size === 2) {
        dragged = true;
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (lastPinch > 0) goal.radius *= lastPinch / Math.max(1, dist);
        lastPinch = dist;
      }
      clampGoal();
    };
    const onUp = (e: PointerEvent) => {
      if (decoDrag && decoDrag.pointerId === e.pointerId) {
        const d = decoDrag;
        decoDrag = null;
        pointers.delete(e.pointerId);
        if (d.moved) {
          d.group.position.y = d.origY;
          const nx = Math.round(d.group.position.x * 100) / 100;
          const nz = Math.round(d.group.position.z * 100) / 100;
          if (d.dragKind === "home") {
            const twoPi = Math.PI * 2;
            const rot = Math.round((((d.group.rotation.y % twoPi) + twoPi) % twoPi) * 100) / 100;
            sendWSRef.current({ type: "farm_place_home", slotIndex: d.slot, x: nx, z: nz, rot });
          } else {
            sendWSRef.current({ type: "farm_move_decoration", decorationId: d.decorationId, instanceIndex: d.instanceIndex, x: nx, z: nz });
          }
          if (pointers.size === 0) { downAt = null; canvas.style.cursor = "grab"; }
          return;
        }
        // Tap without moving: restore and treat as a click (select/collect).
        d.group.position.set(d.origX, d.origY, d.origZ);
        if (pointers.size === 0) {
          handleClick(e.clientX, e.clientY);
          downAt = null; canvas.style.cursor = "grab";
        }
        return;
      }
      pointers.delete(e.pointerId);
      if (pointers.size < 2) lastPinch = 0;
      if (!dragged && downAt && pointers.size === 0) handleClick(e.clientX, e.clientY);
      if (pointers.size === 0) { downAt = null; canvas.style.cursor = "grab"; }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      goal.radius *= Math.exp(e.deltaY * 0.0012);
      clampGoal();
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      const w = mount.clientWidth || 600, h = mount.clientHeight || 440;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const nowMs = Date.now();
      cur.theta += (goal.theta - cur.theta) * 0.14;
      cur.phi += (goal.phi - cur.phi) * 0.14;
      cur.radius += (goal.radius - cur.radius) * 0.16;
      applyCam();
      plotAnims.forEach((pa, idx) => {
        const span = Math.max(1, pa.readyAt - pa.plantedAt);
        const p = pa.plantedAt ? Math.min(1, Math.max(0, (nowMs - pa.plantedAt) / span)) : 1;
        const ready = p >= 1;
        const fruitP = Math.min(1, Math.max(0, (p - 0.45) / 0.55));
        for (const s of pa.sprouts) s.scale.set(0.45 + 0.55 * p, 0.14 + 0.86 * p, 0.45 + 0.55 * p);
        const pulse = ready ? 1 + 0.07 * Math.sin(t * 3 + idx * 1.3) : 1;
        for (const fr of pa.fruits) {
          fr.visible = fruitP > 0.02;
          fr.scale.setScalar(Math.max(0.001, fruitP * pulse));
        }
      });
      bobSprites.forEach((s, i) => {
        s.position.y = ((s as any).userData.baseY ?? s.position.y) + Math.sin(t * 2.2 + i * 1.1) * 0.06;
      });
      const timerMs = farmRef.current?.seedShop?.resetsAt ? Math.max(0, farmRef.current.seedShop.resetsAt - now) : 0;
      const timerText = timerMs > 0 ? `⏳ ${fmtDuration(timerMs)}` : "✨ Restocked!";
      keeperTimers.forEach((s) => {
        (s.material as THREE.SpriteMaterial).map?.dispose?.();
        const canvas = document.createElement("canvas");
        canvas.width = 256; canvas.height = 64;
        const ctx = canvas.getContext("2d")!;
        ctx.font = "bold 32px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = timerMs > 0 ? "#ffd94d" : "#4ade80";
        ctx.strokeStyle = "#000"; ctx.lineWidth = 4;
        ctx.strokeText(timerText, 128, 32);
        ctx.fillText(timerText, 128, 32);
        const tex = new THREE.CanvasTexture(canvas);
        (s.material as THREE.SpriteMaterial).map = tex;
        s.material.needsUpdate = true;
        s.scale.set(2.8, 0.7, 1);
      });
      for (const m of sparkleMats) m.rotation = Math.sin(t * 1.8) * 0.5;
      for (const m of pulseMats) m.emissiveIntensity = 0.3 + 0.22 * Math.sin(t * 3);
      for (const a of animalAnims) {
        const ph = a.phase;
        // Roam: smooth noise wander around the pen center, clamped to the pen ellipse.
        const roamPos = (tt: number) => {
          let ox = Math.sin(tt * 0.31 + ph) * 0.62 + Math.sin(tt * 0.13 + ph * 1.7) * 0.38;
          let oz = Math.cos(tt * 0.27 + ph * 2.3) * 0.58 + Math.cos(tt * 0.11 + ph) * 0.42;
          const len = Math.hypot(ox, oz);
          if (len > 1) { ox /= len; oz /= len; }
          return { x: a.cx + ox * a.r, z: a.cz + oz * a.rz };
        };
        const p0 = roamPos(t);
        const p1 = roamPos(t + 0.12);
        const vx = p1.x - p0.x, vz = p1.z - p0.z;
        const speed = Math.hypot(vx, vz);
        a.group.position.set(p0.x, a.base.y + Math.abs(Math.sin(t * 6.5 + ph)) * 0.05 * Math.min(1, speed * 40), p0.z);
        if (speed > 0.0008) {
          const targetYaw = Math.atan2(vx, vz);
          let diff = targetYaw - a.group.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          a.group.rotation.y += diff * Math.min(1, dt * 3.5);
        }
      }
      for (let i = 0; i < clouds.length; i++) {
        clouds[i].position.x += dt * (0.25 + i * 0.06);
        if (clouds[i].position.x > 28) clouds[i].position.x = -28;
      }
      if (selRing) {
        const hg = selectedSlotLocal !== null ? homeGroups.get(selectedSlotLocal) : undefined;
        if (hg) {
          selRing.visible = true;
          selRing.position.set(hg.position.x, 0.09, hg.position.z);
          const s = 1 + Math.sin(t * 3) * 0.04;
          selRing.scale.set(s, s, s);
        } else {
          selRing.visible = false;
        }
      }
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      rebuildRef.current = null;
      rotateHomeRef.current = null;
      selectHomeRef.current = null;
      selRing.geometry.dispose();
      (selRing.material as THREE.Material).dispose();
      if (farmGroup) disposeObject(farmGroup);
      disposeObject(env);
      renderer.dispose();
      mount.removeChild(canvas);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { rebuildRef.current?.(); }, [farm]);

  /* ----- DOM chrome ----- */
  const viewFarm = (ownerId: string) => {
    setViewingId(ownerId);
    setFarm(null);
    setNotice(null);
    setPanel(null);
    setBagSelected(null);
    setWateringMode(false);
    setPlantSeedId(null);
    if (wsOpen) sendWS({ type: "farm_get_state", ownerId });
  };
  openShopRef.current = () => {
    if (viewingId !== me.id) viewFarm(me.id);
    setPanel("seedshop");
  };
  openLandscapeShopRef.current = () => {
    if (viewingId !== me.id) viewFarm(me.id);
    setPanel("landscapeshop");
  };

  const isMine = !!farm && farm.ownerId === me.id;
  const bagCount = farm ? Object.values(farm.bag ?? {}).reduce((n: number, v: any) => n + Number(v || 0), 0) : 0;
  const bagEntries = farm
    ? [
        ...Object.entries(CROPS).flatMap(([cropId, c]) => RARITIES.map((r) => ({ itemId: cropId + r.suffix, emoji: c.emoji, name: c.name, rarity: r, price: c.unitPrice * r.priceMult }))),
        ...Object.entries(ANIMALS).flatMap(([animalId, an]) => RARITIES.map((r) => ({ itemId: ANIMAL_PRODUCTS[animalId].productId + r.suffix, emoji: an.productEmoji, name: ANIMAL_PRODUCTS[animalId].productName, rarity: r, price: an.productValue * r.priceMult }))),
      ].filter((e) => Number(farm.bag?.[e.itemId] ?? 0) > 0)
    : [];
  const bagTotal = farm ? bagEntries.reduce((s, e) => s + e.price * Number(farm.bag?.[e.itemId] ?? 0), 0) : 0;
  const seedEntries = farm
    ? Object.entries(SEEDS).map(([id, s]) => ({ seedId: id, name: s.name, emoji: s.emoji, shopPrice: s.shopPrice, n: Number(farm.bag?.[`${id}_seed`] ?? 0) })).filter((e) => e.n > 0)
    : [];
  const seedResetsAt: number | null = farm?.seedShop?.resetsAt ?? null;

  // Refetch when the seed shop restocks while its panel is open.
  useEffect(() => {
    if (panel === "seedshop" && seedResetsAt && now >= seedResetsAt && wsOpen) sendWS({ type: "farm_get_state", ownerId: me.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, panel, seedResetsAt]);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide farm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>🚜 {isMine ? "My Farm" : `${farm?.ownerUsername ?? "Farmer"}'s Farm`}</h2>
          <span className="farm-exp">⭐ {me.exp} EXP</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="farm-stage">
            <div ref={mountRef} className="farm-3d-wrap" />

            <div className="farm-stage-bar">
              {farm && isMine && (
                <>
                  <button className={`farm-tool-btn${panel === "shop" ? " sel" : ""}`} onClick={() => setPanel(panel === "shop" ? null : "shop")}>🛍️ Shop</button>
                  <button className={`farm-tool-btn${panel === "bag" ? " sel" : ""}`} onClick={() => setPanel(panel === "bag" ? null : "bag")}>🎒 Bag ({bagCount})</button>
                </>
              )}
            </div>

            <div className="farm-stage-stack">
          {notice && (
            <div className="farm-notice">
              <span>{notice}</span>
              <button className="farm-notice-close" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button>
            </div>
          )}

          {pendingUnlock && (
            <div className="farm-confirm">
              <span>
                🔓 Unlock this {pendingUnlock.kind === "plot" ? "plot" : "pen"} for <b>{pendingUnlock.cost} EXP</b>? <span className="farm-hint">(usable after {fmtDuration(pendingUnlock.buildMs)} building)</span>
                <span className="farm-hint"> (you have {me.exp} EXP)</span>
              </span>
              <span className="farm-confirm-btns">
                <button
                  className="farm-mini-btn collect"
                  onClick={() => {
                    if (pendingUnlock.kind === "plot") sendWS({ type: "farm_unlock_plot", plotIndex: pendingUnlock.index });
                    else sendWS({ type: "farm_unlock_animal_slot", slotIndex: pendingUnlock.index });
                    setPendingUnlock(null);
                  }}
                >
                  Unlock
                </button>
                <button className="farm-mini-btn" onClick={() => setPendingUnlock(null)}>Cancel</button>
              </span>
            </div>
          )}
            </div>

          {isMine && panel === "shop" && (
            <div className="farm-panel">
              <div className="farm-tabs">
                {([["pets", "🐔 Pets"], ["pens", "🏠 Pens"], ["decor", "🌳 Decorations"]] as const).map(([tab, label]) => (
                  <button key={tab} className={`farm-tab${shopTab === tab ? " sel" : ""}`} onClick={() => setShopTab(tab)}>{label}</button>
                ))}
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>

              {shopTab === "pets" && (
                <>
                  <div className="farm-shop-title">Pets — bought into an empty built home of the right type.</div>
                  <div className="farm-seeds">
                    {Object.entries(ANIMALS).map(([id, an]) => {
                      const homeIdx = SLOT_ANIMALS.indexOf(id);
                      return (
                        <div key={id} className="farm-seed shop-card">
                          <span className="farm-seed-emoji">{an.emoji}</span>
                          <span className="farm-seed-name">{an.name}</span>
                          <span className="farm-seed-meta">🏠 {HOME_LABELS[homeIdx]} · {an.cost} EXP</span>
                          <span className="farm-seed-meta">{an.productEmoji} +{an.productValue} every {fmtDuration(an.intervalMs)}</span>
                          <button className="farm-mini-btn" onClick={() => sendWS({ type: "farm_buy_animal_auto", animalId: id })}>Buy</button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {shopTab === "pens" && farm && (
                <>
                  <div className="farm-shop-title">Pens — build a home when you're ready; it appears on the farm, then drag & rotate it.</div>
                  <div className="farm-seeds">
                    {farm.animals.map((a: any) => {
                      const resident = ANIMALS[SLOT_ANIMALS[a.slot]];
                      const isNext = a.slot === farm.unlockedAnimalSlots;
                      return (
                        <div key={a.slot} className="farm-seed shop-card">
                          <span className="farm-seed-emoji">{resident?.emoji ?? "🏠"}</span>
                          <span className="farm-seed-name">{HOME_LABELS[a.slot]}</span>
                          <span className="farm-seed-meta">for {resident?.name}s</span>
                          {a.unlocked ? (
                            a.unlockReadyAt && a.unlockReadyAt > now ? (
                              <span className="farm-seed-meta">🔨 building · ready in {fmtDuration(a.unlockReadyAt - now)}</span>
                            ) : (
                              <button className="farm-mini-btn collect" onClick={() => selectHomeRef.current?.(a.slot)}>✓ On farm — locate</button>
                            )
                          ) : isNext ? (
                            <button
                              className="farm-mini-btn"
                              onClick={() => setPendingUnlock({ kind: "pen", index: a.slot, cost: ANIMAL_UNLOCK_COSTS[a.slot - START_ANIMAL_SLOTS], buildMs: PEN_BUILD_MS[a.slot] ?? 0 })}
                            >
                              Build · {ANIMAL_UNLOCK_COSTS[a.slot - START_ANIMAL_SLOTS]} EXP · {fmtDuration(PEN_BUILD_MS[a.slot] ?? 0)}
                            </button>
                          ) : (
                            <span className="farm-seed-meta">🔒 build previous homes first</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {shopTab === "decor" && farm && (
                <>
                  <div className="farm-shop-title">Decorations — bought items appear on the farm; drag to place them.</div>
                  <div className="farm-decorations">
                    {Object.entries(farm.decorations ?? {}).filter(([, n]: any) => (Array.isArray(n) ? n.length : Number(n)) > 0).length === 0 ? (
                      <span className="farm-hint">None on your farm yet.</span>
                    ) : (
                      Object.entries(farm.decorations ?? {})
                        .filter(([, n]: any) => (Array.isArray(n) ? n.length : Number(n)) > 0)
                        .map(([id, n]: any) => (
                          <span key={id} className="farm-deco-owned">{DECORATIONS[id]?.emoji ?? "✨"} ×{Array.isArray(n) ? n.length : Number(n)}</span>
                        ))
                    )}
                  </div>
                  <div className="farm-seeds">
                    {Object.entries(DECORATIONS).map(([id, d]) => (
                      <button key={id} className="farm-seed" onClick={() => sendWS({ type: "farm_buy_decoration", decorationId: id })}>
                        <span className="farm-seed-emoji">{d.emoji}</span>
                        <span className="farm-seed-name">{d.name}</span>
                        <span className="farm-seed-meta">{d.cost} EXP</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {isMine && panel === "bag" && farm && (
            <div className="farm-panel farm-bag-panel">
              <div className="farm-panel-head">
                <div className="farm-shop-title">🎒 Bag — crops & animal products stack separately by rarity. Click one to sell or trade.</div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>
              <div className="farm-bag-scroll">
              {seedEntries.length > 0 && (
                <div className="farm-seed-bag">
                  <div className="farm-shop-title">🌱 Seeds — click Plant, then click a plot</div>
                  <div className="farm-bag-list">
                    {seedEntries.map((e) => (
                      <div key={e.seedId} className="farm-bag-item">
                        <div className="farm-bag-head">
                          <span>{e.name} Seeds</span>
                          <span className="farm-bag-qty">×{e.n}</span>
                          <span className="farm-bag-emoji">{e.emoji}</span>
                          <span className="farm-hint">{e.shopPrice} EXP/seed</span>
                        </div>
                        <div className="farm-bag-actions">
                          <button
                            className="farm-mini-btn collect"
                            onClick={() => {
                              if (plantSeedId === e.seedId) { setPlantSeedId(null); setNotice(null); }
                              else { setPlantSeedId(e.seedId); setPanel(null); setNotice(`🌱 ${e.name} seeds ready — click a plot to plant`); }
                            }}
                          >
                            {plantSeedId === e.seedId ? "🌱 Click a plot…" : "🌱 Plant"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {bagCount === 0 ? (
                <div className="farm-hint">Empty — harvest crops to fill your bag.</div>
              ) : (
                <div className="farm-bag-list">
                  {bagEntries.map((e) => {
                    const n = Number(farm.bag[e.itemId]);
                    const sel = bagSelected === e.itemId;
                    const r = e.rarity;
                    return (
                      <div key={e.itemId} className={`farm-bag-item${sel ? " sel" : ""}`}>
                        <button className="farm-bag-head" onClick={() => setBagSelected(sel ? null : e.itemId)}>
                          <span className={`rarity-${r.id}`}>{e.name}</span>
                          <span className={`farm-bag-rarity rarity-${r.id}`}>{r.label}</span>
                          <span className="farm-bag-emoji">{e.emoji}</span>
                          <span className="farm-bag-qty">×{n}</span>
                          <span className="farm-hint">{r.chance} roll</span>
                          <span className="farm-hint">{e.price} EXP ea</span>
                        </button>
                        {sel && (
                          <div className="farm-bag-actions">
                            <button className="farm-mini-btn collect" onClick={() => sendWS({ type: "farm_sell_item", itemId: e.itemId, qty: 1 })}>Sell 1 · +{e.price} EXP</button>
                            <button className="farm-mini-btn collect" onClick={() => sendWS({ type: "farm_sell_item", itemId: e.itemId, qty: n })}>Sell all · +{n * e.price} EXP</button>
                            <button
                              className="farm-mini-btn"
                              title="Trading coming soon"
                              onClick={() => setNotice("🚧 Trading is coming soon — for now, sell for EXP.")}
                            >
                              ⇄ Trade
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              </div>
              {bagCount > 0 && (
                <div className="farm-bag-foot">
                  <button className="farm-mini-btn collect farm-sell-all" onClick={() => sendWS({ type: "farm_sell_all" })}>💰 Sell All · +{bagTotal} EXP</button>
                </div>
              )}
            </div>
          )}

          {isMine && panel === "seedshop" && farm && (
            <div className="farm-panel farm-bag-panel">
              <div className="farm-panel-head">
                <div className="farm-shop-title">🌰 Seed Shop — bought seeds go to your 🎒 Bag.</div>
                <div className="farm-seed-timer">⏳ Restocks in <span className="farm-timer-value">{fmtDuration(Math.max(0, (farm.seedShop?.resetsAt ?? now) - now))}</span></div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>
              <div className="farm-bag-scroll">
                {(farm.seedShop?.listings ?? []).length === 0 ? (
                  <div className="farm-hint">Nothing on the shelf right now — check back after the restock.</div>
                ) : (
                  <div className="farm-seed-shop-list">
                    {(farm.seedShop?.listings ?? []).map((l: any) => {
                      const s = SEEDS[l.seedId];
                      if (!s) return null;
                      return (
                        <div key={l.seedId} className="farm-seed-row">
                          <span className="farm-seed-emoji">{s.emoji}</span>
                          <div className="farm-seed-row-info">
                            <span className="farm-seed-row-name">{s.name}</span>
                            <span className="farm-seed-row-meta">{s.spawnLabel} spawn · ×{l.qty} seeds · {l.pricePerSeed} EXP/seed</span>
                          </div>
                          <button
                            className="farm-mini-btn collect farm-seed-buy"
                            disabled={!!l.bought}
                            onClick={() => sendWS({ type: "farm_buy_seed", seedId: l.seedId })}
                          >
                            {l.bought ? "✓ Bought" : `Buy · ${l.totalPrice} EXP`}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {isMine && panel === "landscapeshop" && farm && (
            <div className="farm-panel farm-bag-panel">
              <div className="farm-panel-head">
                <div className="farm-shop-title">🏗️ Ground Shop — click a skin to buy (500 EXP) or select (owned).</div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>
              <div className="farm-bag-scroll">
                <div className="farm-landscape-grid">
                  {Object.entries(LANDSCAPES).map(([id, l]) => {
                    const owned = farm.ownedLandscapes?.includes(id) ?? id === "dirt";
                    const current = farm.currentLandscape === id;
                    return (
                      <div key={id} className={`farm-landscape-card${owned ? " owned" : ""}${current ? " current" : ""}`}>
                        <span className="farm-landscape-emoji">{l.emoji}</span>
                        <span className="farm-landscape-name">{l.name}</span>
                        {owned ? (
                          current ? (
                            <span className="farm-landscape-status">✓ Active</span>
                          ) : (
                            <button className="farm-mini-btn farm-landscape-select" onClick={() => sendWS({ type: "farm_select_landscape", landscapeId: id })}>Select</button>
                          )
                        ) : (
                          <button className="farm-mini-btn collect farm-landscape-buy" onClick={() => sendWS({ type: "farm_buy_landscape", landscapeId: id })}>Buy · {l.price} EXP</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {isMine && selectedHomeSlot !== null && (
            <div className="farm-rotate-bar farm-stage-rotate">
              <span>🏠 {HOME_LABELS[selectedHomeSlot] ?? "Home"} selected</span>
              <button className="farm-mini-btn" onClick={() => rotateHomeRef.current?.(-Math.PI / 4)}>⟲ Rotate</button>
              <button className="farm-mini-btn" onClick={() => rotateHomeRef.current?.(Math.PI / 4)}>⟳ Rotate</button>
              <button className="farm-mini-btn" onClick={() => selectHomeRef.current?.(null)}>Done</button>
              <span className="farm-hint">drag to move · R rotates · ⇧R rotates back</span>
            </div>
          )}

            {farm && isMine && (
              <div className="farm-stage-water">
                <button
                  className={`farm-tool-btn${wateringMode ? " sel" : ""}`}
                  onClick={() => setWateringMode(!wateringMode)}
                  title="Watering mode: click your crops to boost rarity (+0.01%, 5 EXP, once per crop)"
                >
                  🚿 Water
                </button>
              </div>
            )}

            <div className="farm-stage-visit">
              <label className="farm-stage-pill">
                Visit:{" "}
                <select className="farm-select" value={viewingId} onChange={(e) => viewFarm(e.target.value)}>
                  <option value={me.id}>My farm</option>
                  {users.filter((u) => u.id !== me.id).map((u) => (
                    <option key={u.id} value={u.id}>{u.username}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="farm-hint farm-controls-hint">🖱️ Drag to orbit · scroll/pinch to zoom · click plots, homes & decorations · drag homes/decorations to move · click a home + R to rotate</div>

          {!farm && <div className="farm-loading">Loading farm…</div>}
        </div>
      </div>
    </div>
  );
}
