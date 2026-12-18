/* ---------------- Farm 2D Camera ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, GRID_W, GRID_H, FARM_PIXEL_W, FARM_PIXEL_H, CAMERA_LERP, CAMERA_CLAMP_PADDING } from './constants';

export class Camera {
  public readonly container: PIXI.Container;
  private target: { x: number; y: number } | null = null;
  private bounds: { minX: number; maxX: number; minY: number; maxY: number };

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'camera';
    this.bounds = this.calculateBounds();
  }

  private calculateBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    return {
      minX: -CAMERA_CLAMP_PADDING,
      maxX: FARM_PIXEL_W + CAMERA_CLAMP_PADDING,
      minY: -CAMERA_CLAMP_PADDING,
      maxY: FARM_PIXEL_H + CAMERA_CLAMP_PADDING,
    };
  }

  public follow(target: { x: number; y: number }): void {
    this.target = target;
  }

  public unfollow(): void {
    this.target = null;
  }

  public update(viewWidth: number, viewHeight: number): void {
    if (!this.target) return;

    const desiredX = -this.target.x + viewWidth / 2;
    const desiredY = -this.target.y + viewHeight / 2;

    const clampedX = Math.max(this.bounds.minX, Math.min(this.bounds.maxX - viewWidth, desiredX));
    const clampedY = Math.max(this.bounds.minY, Math.min(this.bounds.maxY - viewHeight, desiredY));

    this.container.x += (clampedX - this.container.x) * CAMERA_LERP;
    this.container.y += (clampedY - this.container.y) * CAMERA_LERP;
  }

  public screenToWorld(screenX: number, screenY: number, viewWidth: number, viewHeight: number): { x: number; y: number } {
    const worldX = screenX - this.container.x;
    const worldY = screenY - this.container.y;
    return { x: worldX, y: worldY };
  }

  public worldToScreen(worldX: number, worldY: number, viewWidth: number, viewHeight: number): { x: number; y: number } {
    return {
      x: worldX + this.container.x,
      y: worldY + this.container.y,
    };
  }

  public setBounds(minX: number, maxX: number, minY: number, maxY: number): void {
    this.bounds = { minX, maxX, minY, maxY };
  }

  public reset(): void {
    this.container.x = 0;
    this.container.y = 0;
  }
}