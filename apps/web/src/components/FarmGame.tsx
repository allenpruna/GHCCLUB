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

/* ---------------- Eggs ---------------- */
const EGGS: Record<string, { name: string; emoji: string; price: number; hatchMs: number; rarityId: string }> = {
  basic: { name: "Basic Egg", emoji: "🥚", price: 25, hatchMs: 30 * 60_000, rarityId: "default" },
  exotic: { name: "Exotic Egg", emoji: "🥚", price: 100, hatchMs: 4 * 60 * 60_000, rarityId: "gold" },
  mystic: { name: "Mystic Egg", emoji: "🥚", price: 500, hatchMs: 24 * 60 * 60_000, rarityId: "ethereal" },
};
const EGG_SHOP_WINDOW_MS = 30 * 60_000;

/* Pets that can hatch, with base EXP per minute. */
const PETS: Record<string, { name: string; emoji: string; baseExpPerMin: number }> = {
  cat: { name: "Cat", emoji: "🐱", baseExpPerMin: 5 },
  dog: { name: "Dog", emoji: "🐶", baseExpPerMin: 6 },
  chicken: { name: "Chicken", emoji: "🐔", baseExpPerMin: 5 },
  pig: { name: "Pig", emoji: "🐖", baseExpPerMin: 8 },
  sheep: { name: "Sheep", emoji: "🐑", baseExpPerMin: 7 },
  cow: { name: "Cow", emoji: "🐄", baseExpPerMin: 10 },
  turkey: { name: "Turkey", emoji: "🦃", baseExpPerMin: 6 },
  alpaca: { name: "Alpaca", emoji: "🦙", baseExpPerMin: 8 },
  peacock: { name: "Peacock", emoji: "🦚", baseExpPerMin: 12 },
};
const PET_RARITIES = [
  { id: "normal", suffix: "", label: "Normal", chance: "92.9%", expMult: 1 },
  { id: "gold", suffix: "_gold", label: "Gold", chance: "5%", expMult: 1.25 },
  { id: "ethereal", suffix: "_ethereal", label: "Ethereal", chance: "2%", expMult: 1.5 },
  { id: "godsent", suffix: "_godsent", label: "Godsent", chance: "0.1%", expMult: 2 },
] as const;
const PET_SIZES = [
  { id: "very_small", label: "Very Small", scale: 0.55 },
  { id: "small", label: "Small", scale: 0.75 },
  { id: "normal", label: "Normal", scale: 1.0 },
  { id: "large", label: "Large", scale: 1.3 },
  { id: "extra_large", label: "Extra Large", scale: 1.7 },
] as const;

const PET_TYPE_IDS = Object.keys(PETS);

function pickWeightedPet(): string {
  const roll = Math.random() * 100;
  let rarity: { id: string; chance: string };
  if (roll < 0.1) rarity = PET_RARITIES[3]; // godsent 0.1%
  else if (roll < 2.1) rarity = PET_RARITIES[2]; // ethereal 2%
  else if (roll < 7.1) rarity = PET_RARITIES[1]; // gold 5%
  else rarity = PET_RARITIES[0]; // normal 92.9%
  return PET_TYPE_IDS[Math.floor(Math.random() * PET_TYPE_IDS.length)];
}

/* ---------------- Crops / Seeds / Landscapes (mirror server) ---------------- */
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
const SEEDS: Record<string, { name: string; emoji: string; shopPrice: number; spawnLabel: string; minSeeds: number; maxSeeds: number; rarityId: string }> = {
  sprout: { name: "Sprout", emoji: "🌱", shopPrice: 3, spawnLabel: "100%", minSeeds: 1, maxSeeds: 5, rarityId: "default" },
  cabbage: { name: "Cabbage", emoji: "🥬", shopPrice: 4, spawnLabel: "75%", minSeeds: 1, maxSeeds: 5, rarityId: "default" },
  eggplant: { name: "Eggplant", emoji: "🍆", shopPrice: 9, spawnLabel: "55%", minSeeds: 1, maxSeeds: 4, rarityId: "default" },
  lemon: { name: "Lemon", emoji: "🍋", shopPrice: 20, spawnLabel: "40%", minSeeds: 1, maxSeeds: 4, rarityId: "default" },
  carrot: { name: "Carrot", emoji: "🥕", shopPrice: 2, spawnLabel: "30%", minSeeds: 1, maxSeeds: 3, rarityId: "default" },
  corn: { name: "Corn", emoji: "🌽", shopPrice: 20, spawnLabel: "22%", minSeeds: 1, maxSeeds: 3, rarityId: "default" },
  tomato: { name: "Tomato", emoji: "🍅", shopPrice: 35, spawnLabel: "15%", minSeeds: 1, maxSeeds: 2, rarityId: "gold" },
  chili: { name: "Chili Pepper", emoji: "🌶️", shopPrice: 55, spawnLabel: "10%", minSeeds: 1, maxSeeds: 2, rarityId: "gold" },
  pea: { name: "Pea", emoji: "🫛", shopPrice: 95, spawnLabel: "5%", minSeeds: 1, maxSeeds: 2, rarityId: "ethereal" },
  cocoa: { name: "Cocoa Bean", emoji: "🫘", shopPrice: 375, spawnLabel: "2%", minSeeds: 1, maxSeeds: 1, rarityId: "godsent" },
};
const LANDSCAPES: Record<string, { name: string; emoji: string; price: number; color: number; roughness?: number; metalness?: number; desc: string }> = {
  dirt: { name: "Dirt", emoji: "🟤", price: 0, color: 0x8b6b42, roughness: 0.95, desc: "Default ground. Grasses grow on the edges." },
  grass: { name: "Grass", emoji: "🟢", price: 500, color: 0x4cb85c, roughness: 0.9, desc: "Bushes on the edges, minor grasses inside." },
  cement: { name: "Cement", emoji: "⬜", price: 500, color: 0x9aa0a3, roughness: 0.85, metalness: 0.15, desc: "Stones on the edges, tile markings inside." },
  barn: { name: "Barn Floor", emoji: "🪵", price: 1000, color: 0x5d3a1a, roughness: 0.98, desc: "Barn house at the edge, hay on the edges." },
};
const RARITIES = [
  { id: "default", suffix: "", label: "Normal", priceMult: 1, chance: "76.99%" },
  { id: "gold", suffix: "_gold", label: "Gold", priceMult: 2, chance: "20%" },
  { id: "ethereal", suffix: "_ethereal", label: "Ethereal", priceMult: 10, chance: "3%" },
  { id: "godsent", suffix: "_godsent", label: "Godsent", priceMult: 100, chance: "0.01%" },
] as const;
const DECORATIONS: Record<string, { name: string; emoji: string; cost: number }> = {
  tree: { name: "Oak Tree", emoji: "🌳", cost: 30 },
  flowers: { name: "Flowers", emoji: "🌸", cost: 45 },
  fence: { name: "Fence", emoji: "🪵", cost: 60 },
  pond: { name: "Duck Pond", emoji: "🦆", cost: 120 },
  statue: { name: "Golden Statue", emoji: "🗿", cost: 300 },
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

function textSprite(text: string, scale: number): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = "#ffd94d";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 5;
  ctx.font = "bold 36px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeText(text, 128, 32);
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.setScalar(scale);
  return s;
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
const GREEN = 0x3f9e4d, GREEN_D = 0x2f7d3c, WOOD = 0x8a5f3c;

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
  } else {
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

/** Egg: a speckled ellipsoid sitting on the ground. */
function buildEgg(eggId: string): THREE.Group {
  const g = new THREE.Group();
  const egg = EGGS[eggId];
  const bodyColor = eggId === "basic" ? 0xf5f5f5 : eggId === "exotic" ? 0x8b5a2b : 0xd4af37;
  const spotColor = eggId === "basic" ? 0xd4d4d4 : eggId === "exotic" ? 0x5d3a1a : 0xb8860b;
  const shell = ball(0.42, bodyColor, 0.9, 1.1, 0.9);
  shell.position.y = 0.42;
  g.add(shell);
  for (let k = 0; k < 5; k++) {
    const spot = ball(0.07 + Math.random() * 0.05, spotColor, 0.7, 0.7, 0.7);
    spot.position.set((Math.random() - 0.5) * 0.7, 0.42 + Math.random() * 0.5, (Math.random() - 0.5) * 0.7);
    spot.rotation.set(Math.random(), Math.random(), Math.random());
    g.add(spot);
  }
  const crack = box(0.7, 0.06, 0.7, 0x2a1c10);
  crack.position.y = 0.42;
  crack.rotation.x = 0.1;
  g.add(crack);
  return g;
}

/** Pet hatchling: small 3D critter (simple sprite-based for now, scaled by size). */
function buildPet(petId: string, sizeId: string): THREE.Group {
  const g = new THREE.Group();
  const pet = PETS[petId];
  const sizeDef = PET_SIZES.find((s) => s.id === sizeId) ?? PET_SIZES[2];
  const body = ball(0.25 * sizeDef.scale, 0x8b5a2b, 1, 0.85, 1);
  body.position.y = 0.25 * sizeDef.scale;
  g.add(body);
  const head = ball(0.18 * sizeDef.scale, 0xa06a42, 1, 0.9, 1);
  head.position.set(0, 0.42 * sizeDef.scale, 0.22 * sizeDef.scale);
  g.add(head);
  const emoji = emojiSprite(pet?.emoji ?? "🐾", 0.5 * sizeDef.scale);
  emoji.position.set(0, 0.35 * sizeDef.scale, 0.3 * sizeDef.scale);
  g.add(emoji);
  return g;
}

function buildShopKeeper(): THREE.Group {
  const g = new THREE.Group();
  const counter = box(1.7, 0.55, 0.7, 0x8a5f3c); counter.position.set(0, 0.28, 0.85); g.add(counter);
  const counterTop = box(1.85, 0.08, 0.85, 0xa84a38); counterTop.position.set(0, 0.59, 0.85); g.add(counterTop);
  for (const sx of [-0.55, 0, 0.55]) {
    const veg = ball(0.13, sx === 0 ? 0xe87b2e : 0x4cb85c, 1, 0.85, 1);
    veg.position.set(sx, 0.72, 0.85); g.add(veg);
  }
  for (const sx of [-1, 1]) {
    const leg = cyl(0.09, 0.1, 0.55, 0x4a5a7a, 6); leg.position.set(sx * 0.16, 0.28, 0); g.add(leg);
    const boot = box(0.16, 0.1, 0.28, 0x4a3520); boot.position.set(sx * 0.16, 0.05, 0.06); g.add(boot);
  }
  const torso = cyl(0.3, 0.36, 0.75, 0x3a9e8f, 10); torso.position.y = 0.92; g.add(torso);
  const apron = box(0.5, 0.6, 0.08, 0xf3ead9); apron.position.set(0, 0.88, 0.3); g.add(apron);
  for (const sx of [-1, 1]) {
    const arm = cyl(0.075, 0.085, 0.62, 0x3a9e8f, 6);
    arm.position.set(sx * 0.4, 0.98, 0.18); arm.rotation.x = -0.85; arm.rotation.z = sx * 0.25;
    g.add(arm);
    const hand = ball(0.09, 0xf2c49b); hand.position.set(sx * 0.48, 0.8, 0.42); g.add(hand);
  }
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

/** Egg Dealer NPC: a merchant with an egg cart. Click to open the Egg Shop. */
function buildEggDealer(): THREE.Group {
  const g = new THREE.Group();
  // Cart
  const cart = box(1.5, 0.6, 0.8, 0x5a3a1a); cart.position.set(0, 0.3, 0.85); g.add(cart);
  const cartTop = box(1.65, 0.08, 0.9, 0x8b4a1a); cartTop.position.set(0, 0.63, 0.85); g.add(cartTop);
  // Eggs on cart
  const eggColors = [0xf5f5f5, 0x8b5a2b, 0xd4af37];
  for (let k = 0; k < 3; k++) {
    const egg = ball(0.14, eggColors[k], 0.9, 1.1, 0.9);
    egg.position.set((k - 1) * 0.4, 0.75, 0.85); g.add(egg);
  }
  // Legs & boots
  for (const sx of [-1, 1]) {
    const leg = cyl(0.09, 0.1, 0.55, 0x4a5a7a, 6); leg.position.set(sx * 0.16, 0.28, 0); g.add(leg);
    const boot = box(0.16, 0.1, 0.28, 0x4a3520); boot.position.set(sx * 0.16, 0.05, 0.06); g.add(boot);
  }
  const torso = cyl(0.3, 0.36, 0.75, 0x7a5a3a, 10); torso.position.y = 0.92; g.add(torso);
  const vest = box(0.5, 0.5, 0.08, 0x2a1c10); vest.position.set(0, 0.92, 0.3); g.add(vest);
  for (const sx of [-1, 1]) {
    const arm = cyl(0.075, 0.085, 0.62, 0x7a5a3a, 6);
    arm.position.set(sx * 0.4, 0.98, 0.18); arm.rotation.x = -0.85; arm.rotation.z = sx * 0.25;
    g.add(arm);
    const hand = ball(0.09, 0xf2c49b); hand.position.set(sx * 0.48, 0.8, 0.42); g.add(hand);
  }
  const head = ball(0.27, 0xf2c49b); head.position.y = 1.52; g.add(head);
  for (const sx of [-1, 1]) {
    const eye = ball(0.035, 0x1a1a1a); eye.castShadow = false;
    eye.position.set(sx * 0.1, 1.56, 0.24); g.add(eye);
    const cheek = ball(0.06, 0xf0a78b, 1, 0.7, 0.5); cheek.castShadow = false;
    cheek.position.set(sx * 0.17, 1.44, 0.2); g.add(cheek);
  }
  const brim = cyl(0.46, 0.46, 0.05, 0x2a1c10, 12); brim.position.y = 1.72; g.add(brim);
  const crown = cyl(0.22, 0.27, 0.2, 0x2a1c10, 10); crown.position.y = 1.84; g.add(crown);
  const band = cyl(0.28, 0.28, 0.07, 0x8b4a1a, 10); band.position.y = 1.76; g.add(band);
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
  } else {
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

function buildLandscapeDecorations(landscapeId: string): THREE.Group {
  const g = new THREE.Group();
  if (landscapeId === "dirt") {
    // Grasses on edges of the map
    const edgeSpots: Array<[number, number]> = [];
    for (let i = 0; i < 16; i++) edgeSpots.push([-12 + i * 1.8, i % 2 ? -8.4 : 8.4]);
    for (let i = 0; i < 10; i++) { edgeSpots.push([-12.45, -7 + i * 1.7]); edgeSpots.push([15.45, -7 + i * 1.7]); }
    edgeSpots.forEach(([bx, bz], i) => {
      const tuft = buildGrassTuft(0.7 + (i % 3) * 0.2);
      tuft.position.set(bx, 0.02, bz);
      tuft.rotation.y = Math.random() * Math.PI * 2;
      g.add(tuft);
    });
  } else if (landscapeId === "grass") {
    // Bushes on edges + minor grasses inside fields
    const edgeSpots: Array<[number, number]> = [];
    for (let i = 0; i < 14; i++) edgeSpots.push([-12.2 + i * 1.8, i % 2 ? -8.3 : 8.3]);
    for (let i = 0; i < 9; i++) { edgeSpots.push([-12.35, -7 + i * 1.75]); edgeSpots.push([15.35, -7 + i * 1.75]); }
    edgeSpots.forEach(([bx, bz], i) => {
      const bush = buildBush(0.7 + (i % 2) * 0.3);
      bush.position.set(bx, 0.02, bz);
      bush.rotation.y = Math.random() * Math.PI * 2;
      g.add(bush);
    });
    // Minor grasses inside fields (between plots)
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const { x, z } = PLOT_POS(r * 3 + c);
        const tuft = buildGrassTuft(0.35);
        tuft.position.set(x + (c % 2 ? 0.8 : -0.8), 0.02, z + (r % 2 ? 0.8 : -0.8));
        tuft.rotation.y = Math.random() * Math.PI * 2;
        g.add(tuft);
      }
    }
  } else if (landscapeId === "cement") {
    // Stones on edges + tile markings on fields
    const edgeSpots: Array<[number, number]> = [];
    for (let i = 0; i < 14; i++) edgeSpots.push([-12.1 + i * 1.8, i % 2 ? -8.2 : 8.2]);
    for (let i = 0; i < 9; i++) { edgeSpots.push([-12.25, -7 + i * 1.75]); edgeSpots.push([15.25, -7 + i * 1.75]); }
    edgeSpots.forEach(([bx, bz], i) => {
      const stone = ball(0.22 + (i % 2) * 0.1, 0x7a7a7a, 1, 0.5, 1);
      stone.position.set(bx, 0.03, bz);
      stone.rotation.set(Math.random(), Math.random(), Math.random());
      g.add(stone);
    });
    // Tile markings: grid lines on each plot
    for (let i = 0; i < 9; i++) {
      const { x, z } = PLOT_POS(i);
      const lineX = box(1.9, 0.04, 0.06, 0x5a5a5a); lineX.position.set(x, 0.08, z); g.add(lineX);
      const lineZ = box(0.06, 0.04, 1.9, 0x5a5a5a); lineZ.position.set(x, 0.08, z); g.add(lineZ);
      const center = box(0.1, 0.04, 0.1, 0x4a4a4a); center.position.set(x, 0.09, z); g.add(center);
    }
  } else if (landscapeId === "barn") {
    // Barn house at edge + hay on edges
    const barn = new THREE.Group();
    // Main barn building
    const walls = box(4.2, 2.2, 2.6, 0x6b4a2f); walls.position.y = 1.1; walls.castShadow = true; walls.receiveShadow = true;
    barn.add(walls);
    const roof = cone(0, 3.2, 0x4a2f1e); roof.rotation.x = -Math.PI / 2 + 0.1;
    roof.scale.set(1.0, 0.6, 1.0); roof.position.set(0, 2.4, 0);
    roof.castShadow = true; barn.add(roof);
    const door = box(1.0, 1.4, 0.08, 0x3a2a18); door.position.set(0, 0.7, 1.32);
    barn.add(door);
    const windowL = box(0.5, 0.5, 0.08, 0x5a3a20); windowL.position.set(-1.4, 1.1, 1.32); barn.add(windowL);
    const windowR = box(0.5, 0.5, 0.08, 0x5a3a20); windowR.position.set(1.4, 1.1, 1.32); barn.add(windowR);
    barn.position.set(-12.8, 0, 0.5);
    barn.rotation.y = 0.3;
    g.add(barn);
    const haySpots: Array<[number, number]> = [];
    for (let i = 0; i < 10; i++) haySpots.push([-11.5 + i * 2.2, -8.2]);
    for (let i = 0; i < 10; i++) haySpots.push([-11.5 + i * 2.2, 8.2]);
    haySpots.forEach(([bx, bz], i) => {
      const hay = ball(0.18 + (i % 2) * 0.08, 0xe8c07a, 1, 0.5, 1);
      hay.position.set(bx, 0.04, bz);
      hay.rotation.set(Math.random(), Math.random(), Math.random());
      g.add(hay);
    });
  }
  return g;
}

/* ---------------- component ---------------- */

export default function FarmGame({ me, sendWS, wsOpen, farmSignal, users, onClose }: Props) {
  const [farm, setFarm] = useState<any | null>(null);
  const [viewingId, setViewingId] = useState<string>(me.id);
  const [panel, setPanel] = useState<null | "shop" | "bag" | "decorations" | "seedshop" | "eggshop" | "landscapeshop">(null);
  const [bagSelected, setBagSelected] = useState<string | null>(null);
  const [placingEggId, setPlacingEggId] = useState<string | null>(null);
  const [placingPetId, setPlacingPetId] = useState<string | null>(null);
  const [hatchRoulette, setHatchRoulette] = useState<null | {
    eggId: string; petType: string; petRarity: string; petSize: string;
    spinning: boolean; landed: boolean;
  }>(null);
  const [shopTab, setShopTab] = useState<"eggs" | "seeds" | "decor">("eggs");
  const [seedQuantities, setSeedQuantities] = useState<Record<string, number>>({});
  const [eggQuantities, setEggQuantities] = useState<Record<string, number>>({});
  const [bagTab, setBagTab] = useState<"seeds" | "eggs" | "crops">("seeds");
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingUnlock, setPendingUnlock] = useState<null | { kind: "plot"; index: number; cost: number; buildMs: number }>(null);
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
  const sendWSRef = useRef(sendWS);
  sendWSRef.current = sendWS;
  const placingEggRef = useRef<string | null>(null);
  placingEggRef.current = placingEggId;
  const placingPetRef = useRef<string | null>(null);
  placingPetRef.current = placingPetId;
  const hatchRafRef = useRef(0);
  const hatchStartRef = useRef(0);
  const wasSpinningRef = useRef(false);
  const hatchTargetRef = useRef<{ petType: string; petRarity: string } | null>(null);
  const nowRef = useRef(now);
  nowRef.current = now;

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
  }, [wsOpen]);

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

  /* ----- Three.js scene ---------------- */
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

    const env = new THREE.Group();
    const grass = new THREE.Mesh(new THREE.CircleGeometry(36, 40), std(0x5da34e));
    grass.rotation.x = -Math.PI / 2; grass.position.y = -0.03; grass.receiveShadow = true;
    env.add(grass);
    const rnd = (n: number) => {
      const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let i = 0, placed = 0; placed < 42 && i < 300; i++, placed++) {
      const tx = 1.5 + (rnd(i * 3 + 1) - 0.5) * 46;
      const tz = (rnd(i * 3 + 2) - 0.5) * 32;
      if (tx > -12.3 && tx < 15.3 && tz > -8.3 && tz < 8.3) { placed--; continue; }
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

    let farmGroup: THREE.Group | null = null;
    let clickTargets: THREE.Object3D[] = [];
    let decoTargets: THREE.Object3D[] = [];
    const DECO_BOUNDS = { minX: -11.5, maxX: 14.5, minZ: -7.4, maxZ: 7.4 };
    const bobSprites: THREE.Sprite[] = [];
    const keeperTimers: THREE.Sprite[] = [];
    const sparkleMats: THREE.SpriteMaterial[] = [];
    const pulseMats: THREE.MeshStandardMaterial[] = [];
    let eggDrag: { group: THREE.Group; eggId: string; pointerId: number; offX: number; offZ: number; origX: number; origZ: number; moved: boolean } | null = null;

    const rebuild = () => {
      if (farmGroup) { scene.remove(farmGroup); disposeObject(farmGroup); }
      farmGroup = new THREE.Group();
      clickTargets = [];
      decoTargets = [];
      const f = farmRef.current;
      if (f) {
        // Farm patch
        const currentLandscape = f.currentLandscape ?? "dirt";
        const l = LANDSCAPES[currentLandscape] ?? LANDSCAPES.dirt;
        const patchMat = std(l.color, { roughness: l.roughness ?? 0.95, metalness: l.metalness ?? 0 });
        const patch = box(27, 0.1, 16, l.color);
        patch.material = patchMat;
        patch.position.set(1.5, 0.02, 0); patch.castShadow = false; patch.receiveShadow = true;
        patch.userData = { kind: "ground" };
        farmGroup.add(patch);
        clickTargets.push(patch);
        const landscapeDecos = buildLandscapeDecorations(currentLandscape);
        farmGroup.add(landscapeDecos);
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
          } else if (p.unlockReadyAt && p.unlockReadyAt > Date.now()) {
            const cone = emojiSprite("🚧", 0.9);
            cone.position.y = 0.95;
            (cone as any).userData.baseY = 0.95;
            g.add(cone);
            bobSprites.push(cone);
            pulseMats.push(soilMat);
          } else if (p.cropId) {
            const PLANT_OFFSETS = [[-0.5, -0.4], [0.45, -0.35], [-0.15, 0.12], [0.55, 0.35], [-0.55, 0.45], [0.1, -0.55]] as const;
            for (const [ox, oz] of PLANT_OFFSETS) {
              const { sprout, fruit } = buildPlantUnit(p.cropId);
              sprout.position.set(ox, 0.36, oz);
              fruit.position.set(ox, 0.36, oz);
              g.add(sprout, fruit);
            }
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

        // Placed eggs (owner's farm only shows hatch/collect UI)
        for (const [eggId, e] of Object.entries((f.eggs ?? {}) as Record<string, any>)) {
          const def = EGGS[eggId];
          if (!def) continue;
          // Collected eggs are removed from the farm visually
          if (e.collected) continue;
          const g = new THREE.Group();
          g.position.set(e.x, 0, e.z);
          g.userData = { kind: "egg", eggId };
          g.add(buildEgg(eggId));
          const ready = !!e.readyAt && e.readyAt <= Date.now();
          if (ready && !e.collected && mine) {
            const petDef = PETS[e.petType ?? ""];
            const rarity = PET_RARITIES.find((r) => r.id === e.petRarity) ?? PET_RARITIES[0];
            const sizeDef = PET_SIZES.find((s) => s.id === e.petSize) ?? PET_SIZES[2];
            const pet = buildPet(e.petType ?? "cat", e.petSize ?? "normal");
            pet.position.set(0, 1.0, 0);
            pet.scale.setScalar(sizeDef.scale);
            g.add(pet);
            const petLabel = emojiSprite(PETS[e.petType ?? "cat"]?.emoji ?? "🐾", 0.9);
            petLabel.position.set(0, 1.8, 0);
            (petLabel as any).userData.baseY = 1.8;
            g.add(petLabel);
            bobSprites.push(petLabel);
            const label = emojiSprite("🥚", 0.7);
            label.position.set(0, 1.6, 0);
            (label as any).userData.baseY = 1.6;
            g.add(label);
            bobSprites.push(label);
          } else if (!ready && !e.collected && mine) {
            const timer = emojiSprite("⏳", 0.6);
            timer.position.set(0, 1.5, 0);
            (timer as any).userData.baseY = 1.5;
            g.add(timer);
            bobSprites.push(timer);
            const remaining = Math.max(0, e.readyAt - nowRef.current);
            if (remaining > 0) {
              const timerLabel = textSprite(fmtDuration(remaining), 0.45);
              timerLabel.position.set(0, 2.2, 0);
              (timerLabel as any).userData.baseY = 2.2;
              g.add(timerLabel);
              bobSprites.push(timerLabel);
            }
          }
          farmGroup.add(g);
          clickTargets.push(g);
        }

        // Placed pets (owner's farm)
        for (const [petKey, p] of Object.entries((f.pets ?? {}) as Record<string, any>)) {
          const petDef = PETS[p.petType ?? "cat"];
          if (!petDef) continue;
          const g = new THREE.Group();
          g.position.set(p.x, 0, p.z);
          g.userData = { kind: "pet", petKey, petType: p.petType };
          const pet = buildPet(p.petType ?? "cat", p.petSize ?? "normal");
          pet.position.set(0, 0.5, 0);
          pet.scale.setScalar((PET_SIZES.find((s) => s.id === p.petSize) ?? PET_SIZES[2]).scale);
          g.add(pet);
          const label = emojiSprite(petDef.emoji, 0.9);
          label.position.set(0, 1.5, 0);
          (label as any).userData.baseY = 1.5;
          g.add(label);
          bobSprites.push(label);
          const nameTag = textSprite(`${petDef.name}`, 0.35);
          nameTag.position.set(0, 1.0, 0);
          (nameTag as any).userData.baseY = 1.0;
          g.add(nameTag);
          bobSprites.push(nameTag);
          farmGroup.add(g);
          clickTargets.push(g);
        }

        // Shop keeper (seed shop)
        {
          const keeper = new THREE.Group();
          keeper.position.set(13.7, 0, 0);
          keeper.rotation.y = -Math.PI / 2 + 0.35;
          keeper.userData = { kind: "shopkeeper" };
          keeper.add(buildShopKeeper());
          const tag = emojiSprite("🌱", 0.8);
          tag.position.set(0, 2.65, 0);
          (tag as any).userData.baseY = 2.65;
          keeper.add(tag);
          bobSprites.push(tag);
          farmGroup.add(keeper);
          clickTargets.push(keeper);
        }
        // Egg dealer
        {
          const dealer = new THREE.Group();
          dealer.position.set(13.7, 0, 4.2);
          dealer.rotation.y = -Math.PI / 2 + 0.35;
          dealer.userData = { kind: "egg_dealer" };
          dealer.add(buildEggDealer());
          const tag = emojiSprite("🥚", 0.8);
          tag.position.set(0, 2.65, 0);
          (tag as any).userData.baseY = 2.65;
          dealer.add(tag);
          bobSprites.push(tag);
          farmGroup.add(dealer);
          clickTargets.push(dealer);
        }
        // Landscape architect
        {
          const architect = new THREE.Group();
          architect.position.set(13.7, 0, 2.2);
          architect.rotation.y = -Math.PI / 2 + 0.35;
          architect.userData = { kind: "landscape_architect" };
          architect.add(buildShopKeeper());
          const tag2 = emojiSprite("🏗️", 0.8);
          tag2.position.set(0, 2.65, 0);
          (tag2 as any).userData.baseY = 2.65;
          architect.add(tag2);
          bobSprites.push(tag2);
          farmGroup.add(architect);
          clickTargets.push(architect);
        }
        // Decorations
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

    /* Pointer controls */
    const raycaster = new THREE.Raycaster();
    const pointers = new Map<number, { x: number; y: number }>();
    let lastPinch = 0;
    let downAt: { x: number; y: number } | null = null;
    let dragged = false;
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
    const tmpV = new THREE.Vector3();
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
      if (!f || f.ownerId !== meRef.current) return null;
      setRay(clientX, clientY);
      const hits = raycaster.intersectObjects([...decoTargets], true);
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
      if (!hits.length) { return; }
      let node: THREE.Object3D | null = hits[0].object;
      while (node && !node.userData?.kind) node = node.parent;
      if (!node) return;
      const send = sendWSRef.current;
      const mine = f.ownerId === meRef.current;
      if (node.userData.kind === "plot") {
        const p = f.plots.find((pp: any) => pp.index === node!.userData.index);
        if (!p) return;
        if (!p.unlocked) {
          if (mine && p.index >= START_PLOTS && p.index < START_PLOTS + PLOT_UNLOCK_COSTS.length) {
            setPendingUnlock({
              kind: "plot",
              index: p.index,
              cost: PLOT_UNLOCK_COSTS[p.index - START_PLOTS],
              buildMs: PLOT_BUILD_MS,
            });
          }
          return;
        }
        if (p.unlockReadyAt && p.unlockReadyAt > Date.now()) return;
        if (!p.cropId) return;
        const ready = !!p.readyAt && p.readyAt <= Date.now();
        if (ready) {
          if (mine) send({ type: "farm_harvest", plotIndex: p.index });
        } else if (!p.watered) {
          send({ type: "farm_water", ownerId: f.ownerId, plotIndex: p.index });
        }
      } else if (node.userData.kind === "shopkeeper") {
        setPanel("seedshop");
      } else if (node.userData.kind === "egg_dealer") {
        setPanel("eggshop");
      } else if (node.userData.kind === "landscape_architect") {
        setPanel("landscapeshop");
      } else if (node.userData.kind === "egg") {
        const e = (f.eggs ?? {})[node.userData.eggId];
        if (!e || !mine) return;
        const ready = !!e.readyAt && e.readyAt <= Date.now();
        if (ready && !e.collected) {
          setHatchRoulette({
            eggId: node.userData.eggId,
            petType: e.petType ?? "cat",
            petRarity: e.petRarity ?? "normal",
            petSize: e.petSize ?? "normal",
            spinning: true,
            landed: false,
          });
        }
      } else if (placingEggRef.current && node.userData.kind === "ground") {
        const eggId = placingEggRef.current;
        send({ type: "farm_place_egg", eggId, x: Number(hits[0].point.x.toFixed(2)), z: Number(hits[0].point.z.toFixed(2)) });
        placingEggRef.current = null;
        setPlacingEggId(null);
      } else if (placingPetRef.current && node.userData.kind === "ground") {
        const petId = placingPetRef.current;
        send({ type: "farm_place_pet", petId, x: Number(hits[0].point.x.toFixed(2)), z: Number(hits[0].point.z.toFixed(2)) });
        placingPetRef.current = null;
        setPlacingPetId(null);
      }
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        downAt = { x: e.clientX, y: e.clientY }; dragged = false;
        const grabbed = pickDraggable(e.clientX, e.clientY);
        const hitP = grabbed ? pickGround(e.clientX, e.clientY) : null;
        if (grabbed && hitP) {
          eggDrag = {
            group: grabbed, eggId: String(grabbed.userData.eggId ?? ""),
            pointerId: e.pointerId, offX: grabbed.position.x - hitP.x, offZ: grabbed.position.z - hitP.z,
            origX: grabbed.position.x, origZ: grabbed.position.z, moved: false,
          };
          grabbed.position.y = grabbed.position.y + 0.22;
        }
      } else if (pointers.size === 2 && eggDrag) {
        eggDrag.group.position.set(eggDrag.origX, 0, eggDrag.origZ);
        eggDrag = null;
      }
      canvas.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (eggDrag && eggDrag.pointerId === e.pointerId) {
        const p = pickGround(e.clientX, e.clientY);
        if (p) {
          eggDrag.group.position.x = Math.min(DECO_BOUNDS.maxX, Math.max(DECO_BOUNDS.minX, p.x + eggDrag.offX));
          eggDrag.group.position.z = Math.min(DECO_BOUNDS.maxZ, Math.max(DECO_BOUNDS.minZ, p.z + eggDrag.offZ));
          if (Math.hypot(eggDrag.group.position.x - eggDrag.origX, eggDrag.group.position.z - eggDrag.origZ) > 0.02) eggDrag.moved = true;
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
      if (eggDrag && eggDrag.pointerId === e.pointerId) {
        const d = eggDrag;
        eggDrag = null;
        pointers.delete(e.pointerId);
        if (d.moved) {
          d.group.position.y = 0;
          const nx = Math.round(d.group.position.x * 100) / 100;
          const nz = Math.round(d.group.position.z * 100) / 100;
          const f = farmRef.current;
          const e = f?.eggs?.[d.eggId];
          if (e && !e.collected) {
            sendWSRef.current({ type: "farm_place_egg", eggId: d.eggId, x: nx, z: nz });
          }
          if (pointers.size === 0) { downAt = null; canvas.style.cursor = "grab"; }
          return;
        }
        d.group.position.set(d.origX, 0, d.origZ);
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
      bobSprites.forEach((s, i) => {
        s.position.y = ((s as any).userData.baseY ?? s.position.y) + Math.sin(t * 2.2 + i * 1.1) * 0.06;
      });
      const timerMs = farmRef.current?.eggShop?.resetsAt ? Math.max(0, farmRef.current.eggShop.resetsAt - Date.now()) : 0;
      const timerText = timerMs > 0 ? `⏳ ${fmtDuration(timerMs)}` : "✨ Restocked!";
      keeperTimers.forEach((s) => {
        (s.material as THREE.SpriteMaterial).map?.dispose?.();
        const canvas2 = document.createElement("canvas");
        canvas2.width = 256; canvas2.height = 64;
        const ctx = canvas2.getContext("2d")!;
        ctx.font = "bold 32px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = timerMs > 0 ? "#ffd94d" : "#4ade80";
        ctx.strokeStyle = "#000"; ctx.lineWidth = 4;
        ctx.strokeText(timerText, 128, 32);
        ctx.fillText(timerText, 128, 32);
        const tex = new THREE.CanvasTexture(canvas2);
        (s.material as THREE.SpriteMaterial).map = tex;
        s.material.needsUpdate = true;
        s.scale.set(2.8, 0.7, 1);
      });
      for (const m of sparkleMats) m.rotation = Math.sin(t * 1.8) * 0.5;
      for (const m of pulseMats) m.emissiveIntensity = 0.3 + 0.22 * Math.sin(t * 3);
      for (let i = 0; i < clouds.length; i++) {
        clouds[i].position.x += dt * (0.25 + i * 0.06);
        if (clouds[i].position.x > 28) clouds[i].position.x = -28;
      }
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(hatchRafRef.current);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      rebuildRef.current = null;
      if (farmGroup) disposeObject(farmGroup);
      disposeObject(env);
      renderer.dispose();
      mount.removeChild(canvas);
    };
  }, []);

  useEffect(() => { rebuildRef.current?.(); }, [farm, now]);

  useEffect(() => {
    const isSpinning = !!hatchRoulette?.spinning && !hatchRoulette.landed;
    if (isSpinning && !wasSpinningRef.current) {
      hatchStartRef.current = Date.now();
      hatchTargetRef.current = { petType: hatchRoulette.petType, petRarity: hatchRoulette.petRarity };
    }
    wasSpinningRef.current = isSpinning;
    if (!isSpinning) return;
    const start = hatchStartRef.current;
    const target = hatchTargetRef.current;
    const loop = () => {
      if (!hatchRoulette?.spinning || hatchRoulette.landed) return;
      const elapsed = Date.now() - start;
      if (elapsed >= 4000) {
        setHatchRoulette((prev) => (prev ? { ...prev, spinning: false, landed: true, petType: target?.petType ?? prev.petType, petRarity: target?.petRarity ?? prev.petRarity } : null));
        return;
      }
      setHatchRoulette((prev) => (prev ? { ...prev, petType: pickWeightedPet() } : null));
      const progress = elapsed / 4000;
      const delay = Math.max(30, 50 + progress * 300);
      hatchRafRef.current = setTimeout(loop, delay) as unknown as number;
    };
    hatchRafRef.current = setTimeout(loop, 50) as unknown as number;
    return () => {
      if (hatchRafRef.current) clearTimeout(hatchRafRef.current);
    };
  }, [hatchRoulette]);

  /* ----- DOM chrome ----- */
  const viewFarm = (ownerId: string) => {
    setViewingId(ownerId);
    setFarm(null);
    setNotice(null);
    setPanel(null);
    setPlacingEggId(null);
    if (wsOpen) sendWS({ type: "farm_get_state", ownerId });
  };

  const isMine = !!farm && farm.ownerId === me.id;
  const bagCount = farm ? Object.values(farm.bag ?? {}).reduce((n: number, v: any) => n + Number(v || 0), 0) : 0;
  const bagEntries = farm
    ? [
        ...Object.entries(CROPS).flatMap(([cropId, c]) => RARITIES.map((r) => ({ itemId: cropId + r.suffix, emoji: c.emoji, name: c.name, rarity: r, price: c.unitPrice * r.priceMult }))),
      ].filter((e) => Number(farm.bag?.[e.itemId] ?? 0) > 0)
    : [];
  const eggEntries = farm
    ? Object.entries(EGGS).map(([id, e]) => ({
        eggId: id, name: e.name, emoji: e.emoji, price: e.price,
        n: Number(farm.bag?.[`egg_${id}`] ?? 0),
        placed: (farm.eggs ?? {})[id] ?? null,
      }))
    : [];
  const petEntries = farm
    ? Object.entries(PETS).map(([petId, p]) => ({
        petId, petType: petId, name: p.name, emoji: p.emoji,
        n: Number(farm.bag?.[`pet_${petId}`] ?? 0),
      }))
    : [];
  const bagTotal = farm ? bagEntries.reduce((s, e) => s + e.price * Number(farm.bag?.[e.itemId] ?? 0), 0) : 0;
  const eggResetsAt: number | null = farm?.eggShop?.resetsAt ?? null;
  const seedResetsAt: number | null = farm?.seedShop?.resetsAt ?? null;

  useEffect(() => {
    if (panel === "eggshop" && eggResetsAt && now >= eggResetsAt && wsOpen) sendWS({ type: "farm_get_state", ownerId: me.id });
    if (panel === "seedshop" && seedResetsAt && now >= seedResetsAt && wsOpen) sendWS({ type: "farm_get_state", ownerId: me.id });
  }, [now, panel, eggResetsAt, seedResetsAt]);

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
          {farm && (
                <>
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
                🔓 Unlock this plot for <b>{pendingUnlock.cost} EXP</b>? <span className="farm-hint">(usable after {fmtDuration(pendingUnlock.buildMs)} building)</span>
                <span className="farm-hint"> (you have {me.exp} EXP)</span>
              </span>
              <span className="farm-confirm-btns">
                <button
                  className="farm-mini-btn collect"
                  onClick={() => {
                    sendWS({ type: "farm_unlock_plot", plotIndex: pendingUnlock.index });
                    setPendingUnlock(null);
                  }}
                >
                  Unlock
                </button>
                <button className="farm-mini-btn" onClick={() => setPendingUnlock(null)}>Cancel</button>
              </span>
            </div>
          )}
 
          {hatchRoulette && (
            <div style={{
              position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,0.85)",
              display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
              backdropFilter: "blur(8px)",
            }}>
              <div style={{ fontSize: 16, color: "#ffd94d", fontWeight: 700, marginBottom: 16 }}>
                {hatchRoulette.spinning ? "🥚 Hatching…" : "🐣 It hatched!"}
              </div>
              <div style={{
                fontSize: hatchRoulette.spinning ? 110 : 140,
                lineHeight: 1,
                filter: hatchRoulette.spinning ? "blur(2px)" : "none",
              }}>
                {PETS[hatchRoulette.petType]?.emoji ?? "🐱"}
              </div>
              {hatchRoulette.landed && (
                <>
                  <div style={{ marginTop: 16, fontSize: 14, color: "var(--muted)" }}>
                    {PETS[hatchRoulette.petType]?.name ?? "Pet"} · {hatchRoulette.petRarity} · {hatchRoulette.petSize}
                  </div>
                  <div style={{ marginTop: 24, display: "flex", gap: 10 }}>
                    <button className="farm-mini-btn collect" onClick={() => {
                      const petType = hatchRoulette.petType;
                      const eggId = hatchRoulette.eggId;
                      sendWS({ type: "farm_collect_pet", eggId });
                      setFarm((prev: any) => {
                        if (!prev) return prev;
                        const bag = { ...prev.bag };
                        const key = `pet_${petType}`;
                        bag[key] = Number(bag[key] ?? 0) + 1;
                        const eggs = { ...prev.eggs };
                        if (eggs[eggId]) eggs[eggId] = { ...eggs[eggId], collected: true };
                        return { ...prev, bag, eggs };
                      });
                      setHatchRoulette(null);
                    }}>
                      Collect
                    </button>
                    <button className="farm-mini-btn" onClick={() => setHatchRoulette(null)}>
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
 
          {isMine && panel === "seedshop" && farm && (
            <div style={{
              position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
              width: "min(600px, 92vw)", background: "rgba(13,17,13,.96)", border: "1px solid var(--border)",
              borderRadius: "14px", padding: "16px", zIndex: 13, backdropFilter: "blur(6px)",
              boxShadow: "0 0 30px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: "12px",
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: "var(--text)" }}>🌱 Seed Dealer</div>
                <div style={{ fontSize: 13, color: "var(--muted)", flex: 1, textAlign: "center" }}>
                  ⏳ Restocks in <span style={{ fontWeight: 800, color: "#ffd94d" }}>{fmtDuration(Math.max(0, (farm.seedShop?.resetsAt ?? now) - now))}</span>
                </div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)} style={{ flex: "none" }}>✕ Close</button>
              </div>
              <div style={{ maxHeight: "420px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px" }}>
                {[...Object.entries(SEEDS)].sort((a, b) => a[1].shopPrice - b[1].shopPrice).map(([seedId, s]) => {
                  const listing = (farm.seedShop?.listings ?? []).find((l: any) => l.seedId === seedId);
                  const alreadyBought = !!listing?.bought;
                  const inStock = !!listing && !alreadyBought;
                  const stock = listing?.qty ?? 0;
                  const qty = Math.min(Math.max(seedQuantities[seedId] ?? 1, 1), Math.max(stock, 1));
                  const rarity = RARITIES.find((r) => r.id === s.rarityId) ?? RARITIES[0];
                  const totalPrice = (listing?.pricePerSeed ?? s.shopPrice) * qty;
                  const unavailable = !listing || alreadyBought;
                  return (
                    <div key={seedId} style={{
                      display: "flex", alignItems: "center", gap: "10px", padding: "10px",
                      background: (inStock || alreadyBought) ? "#171310" : "#0f0c0a",
                      border: `1px solid ${inStock ? "var(--border)" : unavailable ? "#444" : "#333"}`,
                      borderRadius: "10px", opacity: unavailable ? 0.5 : 1,
                    }}>
                      <span style={{ fontSize: 26 }}>{s.emoji}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                          <span style={{ fontWeight: 700, color: "var(--text)" }}>{s.name}</span>
                          <span style={{ fontSize: 10, fontWeight: 800, color: rarity.id === "default" ? "var(--muted)" : rarity.id === "gold" ? "#fbbf24" : rarity.id === "ethereal" ? "#a78bfa" : "#f59e0b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{rarity.label}</span>
                        </div>
                        {listing ? (
                          <span style={{ fontSize: 14, fontWeight: 700, color: inStock ? "#4ade80" : "#666" }}>
                            {inStock ? `×${stock} stock` : "✓ Bought"}
                          </span>
                        ) : (
                          <span style={{ fontSize: 14, fontWeight: 700, color: "#666" }}>Not available this restock</span>
                        )}
                      </div>
                      {alreadyBought ? (
                        <button className="farm-mini-btn" disabled style={{ opacity: 0.5 }}>✓ Bought</button>
                      ) : inStock ? (
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <button
                            className="farm-mini-btn"
                            onClick={() => setSeedQuantities({ ...seedQuantities, [seedId]: Math.max(1, qty - 1) })}
                            disabled={qty <= 1}
                            style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", opacity: qty <= 1 ? 0.4 : 1, borderRadius: 6 }}
                          >−</button>
                          <span style={{ minWidth: 22, textAlign: "center", fontWeight: 700, fontSize: 14 }}>{qty}</span>
                          <button
                            className="farm-mini-btn"
                            onClick={() => setSeedQuantities({ ...seedQuantities, [seedId]: Math.min(stock, qty + 1) })}
                            disabled={qty >= stock}
                            style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", opacity: qty >= stock ? 0.4 : 1, borderRadius: 6 }}
                          >+</button>
                          <button
                            className="farm-mini-btn collect"
                            onClick={() => sendWS({ type: "farm_buy_seed", seedId, qty })}
                            style={{ flex: 1 }}
                            disabled={!inStock}
                          >
                            Buy · {totalPrice} EXP
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12.5, color: "#666" }}>Unavailable</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {isMine && panel === "eggshop" && farm && (
            <div style={{
              position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
              width: "min(520px, 92vw)", background: "rgba(13,17,13,.96)", border: "1px solid var(--border)",
              borderRadius: "14px", padding: "16px", zIndex: 13, backdropFilter: "blur(6px)",
              boxShadow: "0 0 30px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: "12px",
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: "var(--text)" }}>🥚 Egg Dealer</div>
                <div style={{ fontSize: 13, color: "var(--muted)", flex: 1, textAlign: "center" }}>
                  ⏳ Restocks in <span style={{ fontWeight: 800, color: "#ffd94d" }}>{fmtDuration(Math.max(0, (farm.eggShop?.resetsAt ?? now) - now))}</span>
                </div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)} style={{ flex: "none" }}>✕ Close</button>
              </div>
              <div style={{ maxHeight: "420px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px" }}>
                {Object.entries(EGGS).sort((a, b) => a[1].price - b[1].price).map(([eggId, e]) => {
                  const listing = (farm.eggShop?.listings ?? []).find((l: any) => l.eggId === eggId);
                  const alreadyBought = !!listing?.bought;
                  const inStock = !!listing && !alreadyBought;
                  const stock = listing?.qty ?? 0;
                  const qty = Math.min(Math.max(eggQuantities[eggId] ?? 1, 1), Math.max(stock, 1));
                  const rarity = RARITIES.find((r) => r.id === e.rarityId) ?? RARITIES[0];
                  const totalPrice = (listing?.pricePerEgg ?? e.price) * qty;
                  const unavailable = !listing || alreadyBought;
                  const hatchText = e.hatchMs >= 60 * 60_000 ? `${e.hatchMs / (60 * 60_000)}h` : `${e.hatchMs / 60_000}m`;
                  return (
                    <div key={eggId} style={{
                      display: "flex", alignItems: "center", gap: "10px", padding: "10px",
                      background: (inStock || alreadyBought) ? "#171310" : "#0f0c0a",
                      border: `1px solid ${inStock ? "var(--border)" : unavailable ? "#444" : "#333"}`,
                      borderRadius: "10px", opacity: unavailable ? 0.5 : 1,
                    }}>
                      <span style={{ fontSize: 26 }}>{e.emoji}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                          <span style={{ fontWeight: 700, color: "var(--text)" }}>{e.name}</span>
                          <span style={{ fontSize: 10, fontWeight: 800, color: rarity.id === "default" ? "var(--muted)" : rarity.id === "gold" ? "#fbbf24" : rarity.id === "ethereal" ? "#a78bfa" : "#f59e0b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{rarity.label}</span>
                        </div>
                        {listing ? (
                          <span style={{ fontSize: 14, fontWeight: 700, color: inStock ? "#4ade80" : "#666" }}>
                            {inStock ? `×${stock} stock · hatches in ${hatchText}` : "✓ Bought"}
                          </span>
                        ) : (
                          <span style={{ fontSize: 14, fontWeight: 700, color: "#666" }}>Not available this restock</span>
                        )}
                      </div>
                      {alreadyBought ? (
                        <button className="farm-mini-btn" disabled style={{ opacity: 0.5 }}>✓ Bought</button>
                      ) : inStock ? (
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <button
                            className="farm-mini-btn"
                            onClick={() => setEggQuantities({ ...eggQuantities, [eggId]: Math.max(1, qty - 1) })}
                            disabled={qty <= 1}
                            style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", opacity: qty <= 1 ? 0.4 : 1, borderRadius: 6 }}
                          >−</button>
                          <span style={{ minWidth: 22, textAlign: "center", fontWeight: 700, fontSize: 14 }}>{qty}</span>
                          <button
                            className="farm-mini-btn"
                            onClick={() => setEggQuantities({ ...eggQuantities, [eggId]: Math.min(stock, qty + 1) })}
                            disabled={qty >= stock}
                            style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", opacity: qty >= stock ? 0.4 : 1, borderRadius: 6 }}
                          >+</button>
                          <button
                            className="farm-mini-btn collect"
                            onClick={() => sendWS({ type: "farm_buy_egg", eggId, qty })}
                            style={{ flex: 1 }}
                            disabled={!inStock}
                          >
                            Buy · {totalPrice} EXP
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12.5, color: "#666" }}>Unavailable</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {isMine && panel === "bag" && farm && (
            <div className="farm-panel farm-bag-panel">
              <div className="farm-panel-head">
                <div className="farm-shop-title">🎒 Bag</div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>
              <div className="farm-tabs">
                <button className={`farm-tab${bagTab === "seeds" ? " sel" : ""}`} onClick={() => setBagTab("seeds")}>🌱 Seeds</button>
                <button className={`farm-tab${bagTab === "eggs" ? " sel" : ""}`} onClick={() => setBagTab("eggs")}>🥚 Eggs</button>
                <button className={`farm-tab${bagTab === "crops" ? " sel" : ""}`} onClick={() => setBagTab("crops")}>🌾 Crops</button>
              </div>
              <div className="farm-bag-scroll">
                {bagTab === "seeds" && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "10px" }}>
                    {Object.entries(SEEDS).map(([seedId, s]) => {
                      const qty = Number(farm.bag?.[`${seedId}_seed`] ?? 0);
                      const rarity = RARITIES.find((r) => r.id === s.rarityId) ?? RARITIES[0];
                      if (qty < 1) return null;
                      const firstEmptyPlot = farm.plots.find((p: any) => p.unlocked && !p.cropId);
                      return (
                        <div key={seedId} style={{
                          display: "flex", alignItems: "center", gap: "8px", padding: "10px",
                          background: "#171310", border: "1px solid var(--border)", borderRadius: "10px",
                        }}>
                          <span style={{ fontSize: 26 }}>{s.emoji}</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                              <span style={{ fontWeight: 700, color: "var(--text)" }}>{s.name}</span>
                              <span style={{ fontSize: 10, fontWeight: 800, color: rarity.id === "default" ? "var(--muted)" : rarity.id === "gold" ? "#fbbf24" : rarity.id === "ethereal" ? "#a78bfa" : "#f59e0b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{rarity.label}</span>
                            </div>
                            <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{s.shopPrice} EXP/seed · ×{qty} in bag</span>
                          </div>
                          <button
                            className="farm-mini-btn collect"
                            onClick={() => {
                              if (!firstEmptyPlot) { setNotice("No empty unlocked plot available."); return; }
                              sendWS({ type: "farm_plant", plotIndex: firstEmptyPlot.index, cropId: seedId });
                            }}
                            disabled={!firstEmptyPlot}
                            style={{ flex: "none" }}
                          >
                            Plant
                          </button>
                        </div>
                      );
                    })}
                    {Object.entries(SEEDS).every(([seedId]) => Number(farm.bag?.[`${seedId}_seed`] ?? 0) < 1) && (
                      <div className="farm-hint" style={{ gridColumn: "1 / -1", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "200px" }}>No seeds in bag.</div>
                    )}
                  </div>
                )}
                {bagTab === "eggs" && (
                  <>
                    {eggEntries.some((e) => e.n > 0) ? (
                      <div className="farm-bag-list">
                        {eggEntries.filter((e) => e.n > 0).map((e) => {
                          const placed = e.placed;
                          const hatched = placed && placed.readyAt && placed.readyAt <= now && !placed.collected;
                          const readyMsg = hatched ? " · ready to collect" : placed ? ` · hatches in ${fmtDuration(placed.readyAt - now)}` : "";
                          return (
                            <div key={e.eggId} className={`farm-bag-item${placed && !placed.collected ? " placed" : ""}`}>
                              <div className="farm-bag-head">
                                <span>{e.name}</span>
                                <span className="farm-bag-qty">×{e.n}</span>
                                <span className="farm-bag-emoji">{e.emoji}</span>
                                <span className="farm-hint">{e.price} EXP{readyMsg}</span>
                              </div>
                              <div className="farm-bag-actions">
                                {placed && !placed.collected ? (
                                  <>
                                    <span className="farm-hint">Placed on farm{hatched ? " · 🐣 hatched!" : ""}</span>
                                    {hatched && (
                                      <button className="farm-mini-btn collect" onClick={() => {
                                        const placed = e.placed;
                                        setHatchRoulette({
                                          eggId: e.eggId,
                                          petType: placed?.petType ?? "cat",
                                          petRarity: placed?.petRarity ?? "normal",
                                          petSize: placed?.petSize ?? "normal",
                                          spinning: true,
                                          landed: false,
                                        });
                                      }}>
                                        Collect Pet
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <button
                                    className="farm-mini-btn collect"
                                    onClick={() => {
                                      setPlacingEggId(e.eggId);
                                      setPanel(null);
                                      setNotice(`🥚 ${e.name} placement mode — click on the farm to place`);
                                    }}
                                  >
                                    {placingEggId === e.eggId ? "👆 Click farm…" : "📍 Place"}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "200px" }}>
                        <div className="farm-hint">No eggs in bag.</div>
                      </div>
                    )}

                    {petEntries.some((e) => e.n > 0) ? (
                      <div className="farm-bag-list" style={{ marginTop: 20 }}>
                        <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 8, fontSize: 14, padding: "0 16px" }}>🐾 Pets</div>
                        {petEntries.map((e) => {
                          if (e.n < 1) return null;
                          return (
                            <div key={e.petId} className="farm-bag-item">
                              <div className="farm-bag-head">
                                <span>{e.name}</span>
                                <span className="farm-bag-qty">×{e.n}</span>
                                <span className="farm-bag-emoji">{e.emoji}</span>
                                <span className="farm-hint">Pet · place on farm</span>
                              </div>
                              <div className="farm-bag-actions">
                                <button
                                  className="farm-mini-btn collect"
                                  onClick={() => {
                                    setPlacingPetId(e.petId);
                                    setPanel(null);
                                    setNotice(`🐾 ${e.name} placement mode — click on the farm to place`);
                                  }}
                                >
                                  {placingPetId === e.petId ? "👆 Click farm…" : "📍 Place"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ marginTop: 20, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "80px" }}>
                        <div className="farm-hint">No pets in bag.</div>
                      </div>
                    )}
                  </>
                )}
                {bagTab === "crops" && (
                  <>
                    {bagEntries.length > 0 ? (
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
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "200px" }}>
                        <div className="farm-hint">No crops/products in bag.</div>
                      </div>
                    )}
                  </>
                )}
              </div>
              {bagTab === "crops" && bagEntries.length > 0 && (
                <div className="farm-bag-foot">
                  <button className="farm-mini-btn collect farm-sell-all" onClick={() => sendWS({ type: "farm_sell_all" })}>💰 Sell All · +{bagTotal} EXP</button>
                </div>
              )}
            </div>
          )}

          {isMine && panel === "decorations" && farm && (
            <div className="farm-panel farm-bag-panel">
              <div className="farm-panel-head">
                <div className="farm-shop-title">🏗️ Decorations — bought items appear on the farm; drag to place them.</div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)}>✕ Close</button>
              </div>
              <div className="farm-bag-scroll">
                <div className="farm-seeds">
                  {Object.entries(DECORATIONS).map(([id, d]) => (
                    <button key={id} className="farm-seed" onClick={() => sendWS({ type: "farm_buy_decoration", decorationId: id })}>
                      <span className="farm-seed-emoji">{d.emoji}</span>
                      <span className="farm-seed-name">{d.name}</span>
                      <span className="farm-seed-meta">{d.cost} EXP</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {isMine && panel === "landscapeshop" && farm && (
            <div style={{
              position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
              width: "min(520px, 92vw)", background: "rgba(13,17,13,.96)", border: "1px solid var(--border)",
              borderRadius: "14px", padding: "16px", zIndex: 13, backdropFilter: "blur(6px)",
              boxShadow: "0 0 30px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: "12px",
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: "var(--text)" }}>🏗️ Ground Shop</div>
                <button className="farm-mini-btn" onClick={() => setPanel(null)} style={{ flex: "none" }}>✕ Close</button>
              </div>
              <div style={{ maxHeight: "420px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px" }}>
                {Object.entries(LANDSCAPES).map(([id, l]) => {
                  const owned = farm.ownedLandscapes?.includes(id) ?? id === "dirt";
                  const current = farm.currentLandscape === id;
                  return (
                    <div key={id} style={{
                      display: "flex", alignItems: "center", gap: "10px", padding: "10px",
                      background: (owned && !current) ? "#171310" : current ? "#142014" : "#0f0c0a",
                      border: `1px solid ${current ? "#4ade80" : owned ? "var(--border)" : "#333"}`,
                      borderRadius: "10px", opacity: 1,
                    }}>
                      <span style={{ fontSize: 26 }}>{l.emoji}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                          <span style={{ fontWeight: 700, color: "var(--text)" }}>{l.name}</span>
                          {id === "dirt" && <span style={{ fontSize: 10, fontWeight: 800, color: "#4ade80", textTransform: "uppercase", letterSpacing: "0.05em" }}>Default</span>}
                        </div>
                        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{l.desc}</span>
                      </div>
                      {current ? (
                        <span style={{ fontSize: 13, fontWeight: 800, color: "#4ade80" }}>✓ Active</span>
                      ) : id === "dirt" ? (
                        <span style={{ fontSize: 12, color: "#4ade80" }}>Free default</span>
                      ) : (
                        <button className="farm-mini-btn" onClick={() => sendWS({ type: "farm_select_landscape", landscapeId: id })}>Select</button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {isMine && placingEggId && (
            <div style={{
              position: "absolute", top: 10, left: 10, right: 10, zIndex: 20,
              background: "rgba(13,17,13,.95)", border: "1px solid #ffd94d", color: "#ffd94d",
              borderRadius: 8, padding: "8px 12px", fontSize: 13, textAlign: "center",
              backdropFilter: "blur(4px)",
            }}>
              📍 Place {EGGS[placingEggId]?.name} — click anywhere on the farm to place
              <button onClick={() => setPlacingEggId(null)} style={{ marginLeft: 10, background: "transparent", border: 0, color: "#ffd94d", cursor: "pointer", fontWeight: 700 }}>✕ Cancel</button>
            </div>
          )}

          {farm && (
            <div style={{
              position: "absolute", bottom: 20, right: 20, zIndex: 25,
              background: "rgba(13,17,13,.95)", border: "1px solid var(--border)",
              borderRadius: 10, padding: "8px 12px", backdropFilter: "blur(4px)",
              display: "flex", alignItems: "center", gap: "8px",
            }}>
              <span style={{ fontSize: 13, color: "var(--muted)" }}>Visit:</span>
              <select className="farm-select" value={viewingId} onChange={(e) => viewFarm(e.target.value)} style={{ fontSize: 13, padding: "4px 8px", borderRadius: 6, background: "#171310", color: "var(--text)", border: "1px solid var(--border)" }}>
                <option value={me.id}>My farm</option>
                {users.filter((u) => u.id !== me.id).map((u) => (
                  <option key={u.id} value={u.id}>{u.username}</option>
                ))}
              </select>
            </div>
          )}
          </div>

          <div className="farm-hint farm-controls-hint" style={{ marginTop: 10 }}>🖱️ Drag to orbit · scroll/pinch to zoom · click eggs/decorations · drag decorations to move</div>

          {!farm && <div className="farm-loading">Loading farm…</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
