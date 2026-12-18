/* ---------------- Farm 2D Assets (Procedural) ---------------- */

import * as PIXI from 'pixi.js';
import {
  TILE_SIZE,
  TILE_SIZE_HD,
  CROP_IDS, CROP_STAGES, CROP_EMOJIS,
  PET_TYPE_IDS, PET_RARITY_IDS, PET_SIZE_IDS, PET_EMOJIS,
  DECORATION_IDS, DECORATION_EMOJIS,
  LANDSCAPE_IDS, LANDSCAPE_EMOJIS, LANDSCAPE_COLORS,
  NPC_EMOJIS, PLAYER_EMOJI,
  DIRECTIONS,
} from './constants';

const texCache = new Map<string, PIXI.Texture>();

function setTexture(key: string, tex: PIXI.Texture): void {
  texCache.set(key, tex);
}

function getCachedTexture(key: string): PIXI.Texture | undefined {
  return texCache.get(key);
}

function canvasToTexture(canvas: HTMLCanvasElement): PIXI.Texture {
  const tex = PIXI.Texture.from(canvas);
  tex.baseTexture.scaleMode = 'nearest';
  return tex;
}

function drawEmoji(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, emoji: string, size: number): void {
  ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, canvas.width / 2, canvas.height / 2 + size * 0.1);
}

function drawRect(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, color: number, alpha = 1): void {
  ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
  ctx.globalAlpha = alpha;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
}

export function initAssets(): void {
  const hd = window.devicePixelRatio >= 2;
  const tile = hd ? TILE_SIZE_HD : TILE_SIZE;
  const half = tile / 2;
  const fontSize = Math.floor(tile * 0.7);

  // Landscapes (ground tiles)
  for (const id of LANDSCAPE_IDS) {
    const key = `landscape_${id}`;
    if (getCachedTexture(key)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tile;
    const ctx = canvas.getContext('2d')!;
    drawRect(canvas, ctx, LANDSCAPE_COLORS[id]);
    drawEmoji(canvas, ctx, LANDSCAPE_EMOJIS[id], fontSize);
    setTexture(key, canvasToTexture(canvas));
  }

  // Crops: 3 stages per crop
  for (const cropId of CROP_IDS) {
    for (const stage of CROP_STAGES) {
      const key = `crop_${cropId}_${stage}`;
      if (getCachedTexture(key)) continue;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = tile;
      const ctx = canvas.getContext('2d')!;
      const emoji = CROP_EMOJIS[cropId];
      let scale = 1;
      if (stage === 'seedling') scale = 0.5;
      else if (stage === 'growing') scale = 0.75;
      drawEmoji(canvas, ctx, emoji, fontSize * scale);
      setTexture(key, canvasToTexture(canvas));
    }
  }

  // Pets: compose type + rarity + size (use emoji for now)
  for (const petId of PET_TYPE_IDS) {
    for (const rarity of PET_RARITY_IDS) {
      for (const size of PET_SIZE_IDS) {
        const key = `pet_${petId}_${rarity}_${size}`;
        if (getCachedTexture(key)) continue;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = tile;
        const ctx = canvas.getContext('2d')!;
        const emoji = PET_EMOJIS[petId];
        let scale = 1;
        if (size === 'very_small') scale = 0.5;
        else if (size === 'small') scale = 0.75;
        else if (size === 'large') scale = 1.3;
        else if (size === 'extra_large') scale = 1.7;
        drawEmoji(canvas, ctx, emoji, fontSize * scale);
        // rarity tint (subtle)
        if (rarity === 'gold') ctx.filter = 'sepia(0.3) saturate(1.5)';
        else if (rarity === 'ethereal') ctx.filter = 'hue-rotate(220deg) saturate(1.5)';
        else if (rarity === 'godsent') ctx.filter = 'hue-rotate(60deg) saturate(2) brightness(1.2)';
        setTexture(key, canvasToTexture(canvas));
      }
    }
  }

  // Decorations
  for (const decId of DECORATION_IDS) {
    const key = `decoration_${decId}`;
    if (getCachedTexture(key)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tile * 2;
    const ctx = canvas.getContext('2d')!;
    drawEmoji(canvas, ctx, DECORATION_EMOJIS[decId], fontSize * 2);
    setTexture(key, canvasToTexture(canvas));
  }

  // NPCs
  for (const [npcId, emoji] of Object.entries(NPC_EMOJIS)) {
    const key = `npc_${npcId}`;
    if (getCachedTexture(key)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tile * 1.5;
    const ctx = canvas.getContext('2d')!;
    drawEmoji(canvas, ctx, emoji, fontSize * 1.5);
    setTexture(key, canvasToTexture(canvas));
  }

  // Player: 4 directions × idle/walk frames (use emoji for now, tint by direction)
  for (const [dirName, dirVal] of Object.entries(DIRECTIONS)) {
    for (const state of ['idle', 'walk']) {
      for (let frame = 0; frame < (state === 'idle' ? 4 : 6); frame++) {
        const key = `player_${state}_${dirName.toLowerCase()}_${frame}`;
        if (getCachedTexture(key)) continue;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = tile;
        const ctx = canvas.getContext('2d')!;
        drawEmoji(canvas, ctx, PLAYER_EMOJI, fontSize);
        // subtle direction indicator
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        if (dirVal === DIRECTIONS.DOWN) ctx.fillRect(half - 2, tile - 4, 4, 2);
        else if (dirVal === DIRECTIONS.UP) ctx.fillRect(half - 2, 2, 4, 2);
        else if (dirVal === DIRECTIONS.LEFT) ctx.fillRect(2, half - 2, 2, 4);
        else if (dirVal === DIRECTIONS.RIGHT) ctx.fillRect(tile - 4, half - 2, 2, 4);
        setTexture(key, canvasToTexture(canvas));
      }
    }
  }

  // Effects: harvest sparkle, water droplet, EXP bubble
  const effects = ['sparkle', 'water', 'exp_bubble'];
  for (const eff of effects) {
    const key = `effect_${eff}`;
    if (getCachedTexture(key)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tile;
    const ctx = canvas.getContext('2d')!;
    if (eff === 'sparkle') {
      ctx.fillStyle = '#ffd94d';
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const x = half + Math.cos(a) * half * 0.8;
        const y = half + Math.sin(a) * half * 0.8;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (eff === 'water') {
      ctx.fillStyle = '#4da6ff';
      ctx.beginPath();
      ctx.arc(half, half, half * 0.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (eff === 'exp_bubble') {
      ctx.fillStyle = '#4ade80';
      ctx.font = `${fontSize * 0.6}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+EXP', half, half);
    }
    setTexture(key, canvasToTexture(canvas));
  }
}

export function getTexture(key: string): PIXI.Texture {
  const tex = texCache.get(key);
  if (!tex) throw new Error(`Texture not found: ${key}`);
  return tex;
}

export function hasTexture(key: string): boolean {
  return texCache.has(key);
}

export function clearAssets(): void {
  for (const tex of texCache.values()) {
    tex.destroy(true);
  }
  texCache.clear();
}