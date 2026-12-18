/* ---------------- Farm 2D Remote Player ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, type Direction, DIRECTIONS } from './constants';
import { getTexture } from './assets';

export interface RemotePlayerData {
  id: string;
  username: string;
  tileX: number;
  tileY: number;
  targetTileX: number;
  targetTileY: number;
  direction: Direction;
  isMoving: boolean;
}

export class RemotePlayer {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public readonly usernameText: PIXI.Text;
  public data: RemotePlayerData | null = null;
  private moveProgress = 0;
  private animFrame = 0;
  private animTimer = 0;
  private idleFrame = 0;
  private idleTimer = 0;

  constructor() {
    this.container = new PIXI.Container();
    this.container.name = 'remote_player';

    this.sprite = new PIXI.Sprite(getTexture('player_idle_down_0'));
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);

    this.usernameText = new PIXI.Text({
      text: '',
      style: {
        fontFamily: 'sans-serif',
        fontSize: 11,
        fill: 0x87bfe8,
        stroke: { color: 0x000000, width: 3 },
        align: 'center',
      },
    });
    this.usernameText.anchor.set(0.5, 1);
    this.usernameText.y = -TILE_SIZE - 4;
    this.container.addChild(this.usernameText);
  }

  public update(data: RemotePlayerData): void {
    this.data = data;
    this.usernameText.text = data.username;

    if (data.isMoving) {
      this.moveProgress = 0; // Will be interpolated in updateAnimation
      this.updateAnimation(0); // Force position update
    } else {
      this.container.x = data.tileX * TILE_SIZE + TILE_SIZE / 2;
      this.container.y = data.tileY * TILE_SIZE + TILE_SIZE;
    }
    this.direction = data.direction;
  }

  public updateAnimation(dt: number): void {
    if (!this.data) return;

    if (this.data.isMoving) {
      // Smooth interpolation toward target
      const startX = this.data.tileX * TILE_SIZE + TILE_SIZE / 2;
      const startY = this.data.tileY * TILE_SIZE + TILE_SIZE;
      const targetX = this.data.targetTileX * TILE_SIZE + TILE_SIZE / 2;
      const targetY = this.data.targetTileY * TILE_SIZE + TILE_SIZE;

      // Lerp factor based on distance (approx 8 tiles/sec)
      const dist = Math.hypot(targetX - this.container.x, targetY - this.container.y);
      const factor = Math.min(dt * 10, 1);
      this.container.x += (targetX - this.container.x) * factor;
      this.container.y += (targetY - this.container.y) * factor;

      // Walking animation
      this.animTimer += dt;
      const frameTime = 1 / 8;
      if (this.animTimer >= frameTime) {
        this.animTimer -= frameTime;
        this.animFrame = (this.animFrame + 1) % 6;
      }
      this.state = 'walk';
    } else {
      // Snap to exact tile
      this.container.x = this.data.tileX * TILE_SIZE + TILE_SIZE / 2;
      this.container.y = this.data.tileY * TILE_SIZE + TILE_SIZE;

      // Idle animation
      this.idleTimer += dt;
      const frameTime = 1 / 4;
      if (this.idleTimer >= frameTime) {
        this.idleTimer -= frameTime;
        this.idleFrame = (this.idleFrame + 1) % 4;
      }
      this.state = 'idle';
    }

    this.updateSprite();
  }

  private state: 'idle' | 'walk' = 'idle';
  private direction: Direction = DIRECTIONS.DOWN;

  private updateSprite(): void {
    const dirName = this.getDirectionName();
    const frame = this.state === 'walk' ? this.animFrame : this.idleFrame;
    const key = `player_${this.state}_${dirName}_${frame}`;
    const tex = getTexture(key);
    if (tex) this.sprite.texture = tex;
  }

  private getDirectionName(): string {
    switch (this.direction) {
      case DIRECTIONS.DOWN: return 'down';
      case DIRECTIONS.LEFT: return 'left';
      case DIRECTIONS.RIGHT: return 'right';
      case DIRECTIONS.UP: return 'up';
      default: return 'down';
    }
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}