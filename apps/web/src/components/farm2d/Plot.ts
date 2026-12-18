/* ---------------- Farm 2D Plot ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, CROP_STAGES, type CropStage } from './constants';
import { getTexture } from './assets';

export interface PlotData {
  index: number;
  cropId: string | null;
  stage: CropStage;
  progress: number; // 0-1
  tileX: number;
  tileY: number;
}

export class Plot {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public readonly progressBar: PIXI.Graphics;
  public data: PlotData | null = null;
  private waterEffect: PIXI.Sprite | null = null;
  private waterTimer = 0;

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'plot';

    this.sprite = new PIXI.Sprite();
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);

    this.progressBar = new PIXI.Graphics();
    this.progressBar.visible = false;
    this.container.addChild(this.progressBar);
  }

  public update(data: PlotData): void {
    this.data = data;
    this.container.x = data.tileX * TILE_SIZE + TILE_SIZE / 2;
    this.container.y = data.tileY * TILE_SIZE + TILE_SIZE;

    if (!data.cropId) {
      this.sprite.visible = false;
      this.progressBar.visible = false;
      return;
    }

    this.sprite.visible = true;
    const texKey = `crop_${data.cropId}_${data.stage}`;
    const tex = getTexture(texKey);
    if (tex) this.sprite.texture = tex;

    if (data.stage !== 'ready') {
      this.progressBar.visible = true;
      this.drawProgressBar(data.progress);
    } else {
      this.progressBar.visible = false;
    }
  }

  private drawProgressBar(progress: number): void {
    const w = TILE_SIZE - 8;
    const h = 4;
    this.progressBar.clear();
    this.progressBar.rect(-w / 2, -TILE_SIZE - 6, w, h);
    this.progressBar.fill({ color: 0x1a1a1a });
    this.progressBar.rect(-w / 2, -TILE_SIZE - 6, w * progress, h);
    this.progressBar.fill({ color: progress >= 1 ? 0x4ade80 : 0xffd94d });
  }

  public showWaterEffect(): void {
    if (this.waterEffect) return;
    this.waterEffect = new PIXI.Sprite(getTexture('effect_water'));
    this.waterEffect.anchor.set(0.5);
    this.waterEffect.x = 0;
    this.waterEffect.y = -TILE_SIZE / 2;
    this.waterEffect.alpha = 0;
    this.container.addChild(this.waterEffect);
    this.animateWater();
  }

  private animateWater(): void {
    if (!this.waterEffect) return;
    const start = performance.now();
    const duration = 600;
    const animate = () => {
      if (!this.waterEffect) return;
      const elapsed = performance.now() - start;
      const t = Math.min(elapsed / duration, 1);
      this.waterEffect.alpha = 1 - t;
      this.waterEffect.scale.set(0.5 + t);
      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this.waterEffect.destroy();
        this.waterEffect = null;
      }
    };
    animate();
  }

  public showHarvestSparkle(): void {
    const sparkle = new PIXI.Sprite(getTexture('effect_sparkle'));
    sparkle.anchor.set(0.5);
    sparkle.x = (Math.random() - 0.5) * TILE_SIZE * 0.5;
    sparkle.y = -TILE_SIZE / 2 + (Math.random() - 0.5) * TILE_SIZE * 0.5;
    sparkle.scale.set(0.5);
    sparkle.alpha = 1;
    this.container.addChild(sparkle);

    const start = performance.now();
    const duration = 400;
    const animate = () => {
      const elapsed = performance.now() - start;
      const t = Math.min(elapsed / duration, 1);
      sparkle.alpha = 1 - t;
      sparkle.scale.set(0.5 + t);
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