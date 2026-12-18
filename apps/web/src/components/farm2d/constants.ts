/* ---------------- Farm 2D Constants ---------------- */

export const TILE_SIZE = 32;
export const TILE_SIZE_HD = 64;

export const GRID_W = 9;
export const GRID_H = 7;

export const FARM_PIXEL_W = GRID_W * TILE_SIZE;
export const FARM_PIXEL_H = GRID_H * TILE_SIZE;

export const LAYER_ORDER = [
  'ground',
  'plots',
  'decorations',
  'npcs',
  'pets',
  'players',
  'effects',
] as const;

export type LayerName = typeof LAYER_ORDER[number];

export const PLOT_GRID_POS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 },
  { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 },
  { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 4, y: 3 },
];

export const NPC_GRID_POS = {
  seedDealer: { x: 6, y: 1 },
  eggDealer: { x: 6, y: 2 },
} as const;

export const DIRECTIONS = {
  DOWN: 0,
  LEFT: 1,
  RIGHT: 2,
  UP: 3,
} as const;

export type Direction = 0 | 1 | 2 | 3;

export const DIR_VECTORS: ReadonlyArray<{ dx: number; dy: number }> = [
  { dx: 0, dy: 1 },   // DOWN
  { dx: -1, dy: 0 },  // LEFT
  { dx: 1, dy: 0 },   // RIGHT
  { dx: 0, dy: -1 },  // UP
];

export const CROP_IDS = [
  'carrot', 'wheat', 'corn', 'pumpkin', 'melon',
  'sprout', 'cabbage', 'eggplant', 'lemon',
  'tomato', 'chili', 'pea', 'cocoa',
] as const;

export type CropId = typeof CROP_IDS[number];

export const CROP_STAGES = ['seedling', 'growing', 'ready'] as const;
export type CropStage = typeof CROP_STAGES[number];

export const PET_TYPE_IDS = [
  'cat', 'dog', 'chicken', 'pig', 'sheep',
  'cow', 'turkey', 'alpaca', 'peacock',
] as const;

export type PetTypeId = typeof PET_TYPE_IDS[number];

export const PET_RARITY_IDS = ['normal', 'gold', 'ethereal', 'godsent'] as const;
export type PetRarityId = typeof PET_RARITY_IDS[number];

export const PET_SIZE_IDS = ['very_small', 'small', 'normal', 'large', 'extra_large'] as const;
export type PetSizeId = typeof PET_SIZE_IDS[number];

export const DECORATION_IDS = ['tree', 'flowers', 'fence', 'pond', 'statue'] as const;
export type DecorationId = typeof DECORATION_IDS[number];

export const LANDSCAPE_IDS = ['dirt', 'grass', 'cement', 'barn'] as const;
export type LandscapeId = typeof LANDSCAPE_IDS[number];

export const LANDSCAPE_COLORS: Record<LandscapeId, number> = {
  dirt: 0x8b6b42,
  grass: 0x4cb85c,
  cement: 0x9aa0a3,
  barn: 0x5d3a1a,
};

export const LANDSCAPE_EMOJIS: Record<LandscapeId, string> = {
  dirt: '🟤',
  grass: '🟢',
  cement: '⬜',
  barn: '🪵',
};

export const CROP_EMOJIS: Record<CropId, string> = {
  carrot: '🥕', wheat: '🌾', corn: '🌽', pumpkin: '🎃', melon: '🍈',
  sprout: '🌱', cabbage: '🥬', eggplant: '🍆', lemon: '🍋',
  tomato: '🍅', chili: '🌶️', pea: '🫛', cocoa: '🫘',
};

export const PET_EMOJIS: Record<PetTypeId, string> = {
  cat: '🐱', dog: '🐶', chicken: '🐔', pig: '🐖', sheep: '🐑',
  cow: '🐄', turkey: '🦃', alpaca: '🦙', peacock: '🦚',
};

export const DECORATION_EMOJIS: Record<DecorationId, string> = {
  tree: '🌳', flowers: '🌸', fence: '🪵', pond: '🦆', statue: '🗿',
};

export const NPC_EMOJIS = {
  seedDealer: '🌱',
  eggDealer: '🥚',
} as const;

export const PLAYER_EMOJI = '👤';

export const INTERACTION_RANGE = 1;

export const ANIM_FRAME_RATE = 8;

export const CAMERA_LERP = 0.15;
export const CAMERA_CLAMP_PADDING = 2 * TILE_SIZE;