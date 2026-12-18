/* ---------------- Farm 2D TileMap ---------------- */

import * as PIXI from 'pixi.js';
import {
  TILE_SIZE,
  GRID_W, GRID_H,
  LAYER_ORDER, type LayerName,
  PLOT_GRID_POS,
  NPC_GRID_POS,
  LANDSCAPE_IDS, type LandscapeId,
} from './constants';
import { getTexture, initAssets } from './assets';

export interface TileMapLayers {
  ground: PIXI.Container;
  entities: PIXI.Container;
  effects: PIXI.Container;
}

export class TileMap {
  public readonly container: PIXI.Container;
  public readonly layers: TileMapLayers;
  private groundSprites: PIXI.Sprite[][] = [];
  private currentLandscape: LandscapeId = 'dirt';

  constructor() {
    initAssets();
    this.container = new PIXI.Container();
    this.layers = this.createLayers();
    this.initGround();
  }

  private createLayers(): TileMapLayers {
    const layers = {} as TileMapLayers;
    for (const name of LAYER_ORDER) {
      const c = new PIXI.Container();
      c.name = name;
      c.sortableChildren = true;
      this.container.addChild(c);
      (layers as any)[name] = c;
    }
    return layers;
  }

  private initGround(): void {
    this.groundSprites = [];
    for (let y = 0; y < GRID_H; y++) {
      this.groundSprites[y] = [];
      for (let x = 0; x < GRID_W; x++) {
        const spr = new PIXI.Sprite(getTexture(`landscape_${this.currentLandscape}`));
        spr.x = x * TILE_SIZE;
        spr.y = y * TILE_SIZE;
        this.layers.ground.addChild(spr);
        this.groundSprites[y][x] = spr;
      }
    }
  }

  public setLandscape(landscape: LandscapeId): void {
    if (landscape === this.currentLandscape) return;
    this.currentLandscape = landscape;
    const tex = getTexture(`landscape_${landscape}`);
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        this.groundSprites[y][x].texture = tex;
      }
    }
  }

  public getEntitiesLayer(): PIXI.Container {
    return this.layers.entities;
  }

  public getEffectsLayer(): PIXI.Container {
    return this.layers.effects;
  }

  public worldToTile(px: number, py: number): { x: number; y: number } {
    return {
      x: Math.floor(px / TILE_SIZE),
      y: Math.floor(py / TILE_SIZE),
    };
  }

  public tileToWorld(tx: number, ty: number): { x: number; y: number } {
    return {
      x: tx * TILE_SIZE + TILE_SIZE / 2,
      y: ty * TILE_SIZE + TILE_SIZE / 2,
    };
  }

  public isWalkable(tx: number, ty: number, excludePlotIndex?: number): boolean {
    if (tx < 0 || tx >= GRID_W || ty < 0 || ty >= GRID_H) return false;
    for (let i = 0; i < PLOT_GRID_POS.length; i++) {
      if (i === excludePlotIndex) continue;
      const p = PLOT_GRID_POS[i];
      if (p.x === tx && p.y === ty) return false;
    }
    for (const pos of Object.values(NPC_GRID_POS)) {
      if (pos.x === tx && pos.y === ty) return false;
    }
    return true;
  }

  public getPlotAt(tx: number, ty: number): number | null {
    for (let i = 0; i < PLOT_GRID_POS.length; i++) {
      if (PLOT_GRID_POS[i].x === tx && PLOT_GRID_POS[i].y === ty) return i;
    }
    return null;
  }

  public getNPCAt(tx: number, ty: number): string | null {
    for (const [npcId, pos] of Object.entries(NPC_GRID_POS)) {
      if (pos.x === tx && pos.y === ty) return npcId;
    }
    return null;
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}