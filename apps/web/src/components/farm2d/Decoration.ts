/* ---------------- Farm 2D Decoration ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, DECORATION_IDS, type DecorationId } from './constants';
import { getTexture } from './assets';

export interface DecorationData {
  id: string;
  type: DecorationId;
  tileX: number;
  tileY: number;
}

export class Decoration {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public data: DecorationData | null = null;

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'decoration';

    this.sprite = new PIXI.Sprite();
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);
  }

  public update(data: DecorationData): void {
    this.data = data;
    this.container.x = data.tileX * TILE_SIZE + TILE_SIZE / 2;
    this.container.y = data.tileY * TILE_SIZE + TILE_SIZE;
    this.container.zIndex = data.tileY * 1000;

    const texKey = `decoration_${data.type}`;
    const tex = getTexture(texKey);
    if (tex) this.sprite.texture = tex;
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}