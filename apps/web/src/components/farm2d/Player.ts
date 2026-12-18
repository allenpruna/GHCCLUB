/* ---------------- Farm 2D Player ---------------- */

import * as PIXI from 'pixi.js';
import { TILE_SIZE, DIRECTIONS, type Direction, DIR_VECTORS, ANIM_FRAME_RATE } from './constants';
import { getTexture } from './assets';

export type PlayerState = 'idle' | 'walk';

export interface PlayerOptions {
  id: string;
  username: string;
  startTileX: number;
  startTileY: number;
  startDirection?: Direction;
}

export class Player {
  public readonly container: PIXI.Container;
  public readonly sprite: PIXI.Sprite;
  public readonly usernameText: PIXI.Text;
  public id: string;
  public username: string;
  public tileX: number;
  public tileY: number;
  public targetTileX: number;
  public targetTileY: number;
  public direction: Direction;
  public state: PlayerState = 'idle';
  public isMoving = false;
  public moveSpeed = 8; // tiles per second
  private moveProgress = 0;
  private animFrame = 0;
  private animTimer = 0;
  private idleFrame = 0;
  private idleTimer = 0;

  constructor(opts: PlayerOptions) {
    this.id = opts.id;
    this.username = opts.username;
    this.tileX = opts.startTileX;
    this.tileY = opts.startTileY;
    this.targetTileX = opts.startTileX;
    this.targetTileY = opts.startTileY;
    this.direction = opts.startDirection ?? DIRECTIONS.DOWN;

    this.container = new PIXI.Container();
    this.container.name = `player_${this.id}`;

    this.sprite = new PIXI.Sprite(getTexture(`player_idle_down_0`));
    this.sprite.anchor.set(0.5, 1);
    this.container.addChild(this.sprite);

    this.usernameText = new PIXI.Text({
      text: this.username,
      style: {
        fontFamily: 'sans-serif',
        fontSize: 12,
        fill: 0xffffff,
        stroke: { color: 0x000000, width: 3 },
        align: 'center',
      },
    });
    this.usernameText.anchor.set(0.5, 1);
    this.usernameText.y = -TILE_SIZE - 4;
    this.container.addChild(this.usernameText);

    this.updateSprite();
    this.container.x = this.tileX * TILE_SIZE + TILE_SIZE / 2;
    this.container.y = this.tileY * TILE_SIZE + TILE_SIZE / 2;
  }

  public moveTo(tx: number, ty: number): boolean {
    if (this.isMoving) return false;
    if (tx === this.tileX && ty === this.tileY) return false;

    const dx = tx - this.tileX;
    const dy = ty - this.tileY;
    if (Math.abs(dx) + Math.abs(dy) !== 1) return false; // only adjacent

    this.targetTileX = tx;
    this.targetTileY = ty;
    this.isMoving = true;
    this.state = 'walk';
    this.moveProgress = 0;

    if (dx === 1) this.direction = DIRECTIONS.RIGHT;
    else if (dx === -1) this.direction = DIRECTIONS.LEFT;
    else if (dy === 1) this.direction = DIRECTIONS.DOWN;
    else if (dy === -1) this.direction = DIRECTIONS.UP;

    return true;
  }

  public update(dt: number): void {
    if (this.isMoving) {
      this.moveProgress += this.moveSpeed * dt;
      if (this.moveProgress >= 1) {
        this.moveProgress = 1;
        this.tileX = this.targetTileX;
        this.tileY = this.targetTileY;
        this.isMoving = false;
        this.state = 'idle';
        this.animFrame = 0;
        this.animTimer = 0;
      }
      this.updatePosition();
    }

    this.updateAnimation(dt);
    this.updateSprite();
  }

  private updatePosition(): void {
    const startX = this.tileX * TILE_SIZE + TILE_SIZE / 2;
    const startY = this.tileY * TILE_SIZE + TILE_SIZE / 2;
    const targetX = this.targetTileX * TILE_SIZE + TILE_SIZE / 2;
    const targetY = this.targetTileY * TILE_SIZE + TILE_SIZE / 2;
    this.container.x = startX + (targetX - startX) * this.moveProgress;
    this.container.y = startY + (targetY - startY) * this.moveProgress;
  }

  private updateAnimation(dt: number): void {
    if (this.state === 'walk') {
      this.animTimer += dt;
      const frameTime = 1 / ANIM_FRAME_RATE;
      if (this.animTimer >= frameTime) {
        this.animTimer -= frameTime;
        this.animFrame = (this.animFrame + 1) % 6;
      }
    } else {
      this.idleTimer += dt;
      const frameTime = 1 / (ANIM_FRAME_RATE * 0.5); // slower idle
      if (this.idleTimer >= frameTime) {
        this.idleTimer -= frameTime;
        this.idleFrame = (this.idleFrame + 1) % 4;
      }
    }
  }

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

  public setDirection(dir: Direction): void {
    this.direction = dir;
    this.updateSprite();
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}