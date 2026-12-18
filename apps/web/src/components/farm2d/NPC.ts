/* ---------------- Farm 2D NPC ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, NPC_GRID_POS } from './constants';
import { getTexture } from './assets';

export type NPCType = 'seedDealer' | 'eggDealer';

export interface NPCData {
  type: NPCType;
  tileX: number;
  tileY: number;
}

export class NPC {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public readonly nameText: PIXI.Text;
  public data: NPCData | null = null;
  private bobOffset = 0;
  private bobDirection = 1;

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'npc';
    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';

    this.sprite = new PIXI.Sprite();
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);

    this.nameText = new PIXI.Text({
      text: '',
      style: {
        fontFamily: 'sans-serif',
        fontSize: 11,
        fill: 0xffd94d,
        stroke: { color: 0x000000, width: 3 },
        align: 'center',
      },
    });
    this.nameText.anchor.set(0.5, 1);
    this.nameText.y = -TILE_SIZE * 1.5 - 4;
    this.container.addChild(this.nameText);
  }

  public update(data: NPCData): void {
    this.data = data;
    const pos = NPC_GRID_POS[data.type];
    this.container.x = pos.x * TILE_SIZE + TILE_SIZE / 2;
    this.container.y = pos.y * TILE_SIZE + TILE_SIZE;

    const tex = getTexture(`npc_${data.type}`);
    if (tex) this.sprite.texture = tex;

    const names: Record<NPCType, string> = {
      seedDealer: 'Seed Dealer',
      eggDealer: 'Egg Dealer',
    };
    this.nameText.text = names[data.type];
  }

  public updateAnimation(dt: number): void {
    this.bobOffset += dt * 0.5 * this.bobDirection;
    if (Math.abs(this.bobOffset) > 2) this.bobDirection *= -1;
    this.sprite.y = this.bobOffset;
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}