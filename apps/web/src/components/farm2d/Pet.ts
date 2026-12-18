/* ---------------- Farm 2D Pet ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, PET_SIZE_IDS, type PetSizeId } from './constants';
import { getTexture } from './assets';

export interface PetData {
  id: string;
  petType: string;
  rarity: string;
  size: PetSizeId;
  tileX: number;
  tileY: number;
  expPerMin: number;
  lastCollected: number;
}

export class Pet {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public readonly expBubble: PIXI.Container;
  public readonly expText: PIXI.Text;
  public data: PetData | null = null;
  private bobOffset = 0;
  private bobDirection = 1;
  private expAccumulator = 0;

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'pet';
    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';

    this.sprite = new PIXI.Sprite();
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);

    this.expBubble = new PIXI.Container();
    this.expBubble.visible = false;
    this.container.addChild(this.expBubble);

    const bubbleBg = new PIXI.Graphics();
    bubbleBg.roundRect(-30, -20, 60, 20, 6);
    bubbleBg.fill({ color: 0x4ade80, alpha: 0.9 });
    this.expBubble.addChild(bubbleBg);

    this.expText = new PIXI.Text({
      text: '+0 EXP',
      style: {
        fontFamily: 'sans-serif',
        fontSize: 11,
        fontWeight: 'bold',
        fill: 0x000000,
        align: 'center',
      },
    });
    this.expText.anchor.set(0.5);
    this.expBubble.addChild(this.expText);
  }

  public update(data: PetData): void {
    this.data = data;
    this.container.x = data.tileX * TILE_SIZE + TILE_SIZE / 2;
    this.container.y = data.tileY * TILE_SIZE + TILE_SIZE;

    const texKey = `pet_${data.petType}_${data.rarity}_${data.size}`;
    const tex = getTexture(texKey) ?? getTexture(`pet_${data.petType}_normal_normal`);
    if (tex) this.sprite.texture = tex;

    this.updateExpBubble();
  }

  private updateExpBubble(): void {
    if (!this.data) return;
    const now = Date.now();
    const elapsedMin = (now - this.data.lastCollected) / 60000;
    const expGain = Math.floor(this.data.expPerMin * elapsedMin);
    if (expGain > 0) {
      this.expBubble.visible = true;
      this.expText.text = `+${expGain} EXP`;
      this.expBubble.y = -TILE_SIZE - 30;
    } else {
      this.expBubble.visible = false;
    }
  }

  public updateAnimation(dt: number): void {
    this.bobOffset += dt * 0.4 * this.bobDirection;
    if (Math.abs(this.bobOffset) > 1.5) this.bobDirection *= -1;
    this.sprite.y = this.bobOffset;

    this.updateExpBubble();
  }

  public showCollectEffect(): void {
    const sparkle = new PIXI.Sprite(getTexture('effect_sparkle'));
    sparkle.anchor.set(0.5);
    sparkle.x = (Math.random() - 0.5) * TILE_SIZE * 0.5;
    sparkle.y = -TILE_SIZE / 2 + (Math.random() - 0.5) * TILE_SIZE * 0.5;
    sparkle.scale.set(0.8);
    sparkle.alpha = 1;
    this.container.addChild(sparkle);

    const start = performance.now();
    const duration = 500;
    const animate = () => {
      const elapsed = performance.now() - start;
      const t = Math.min(elapsed / duration, 1);
      sparkle.alpha = 1 - t;
      sparkle.scale.set(0.8 + t);
      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        sparkle.destroy();
      }
    };
    animate();
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}