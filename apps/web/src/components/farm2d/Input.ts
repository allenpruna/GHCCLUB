/* ---------------- Farm 2D Input ---------------- */

import { TILE_SIZE, GRID_W, GRID_H, type Direction, DIRECTIONS, DIR_VECTORS } from './constants';
import { Player } from './Player';
import { Camera } from './Camera';
import { TileMap } from './TileMap';

export type InputAction =
  | { type: 'move'; direction: Direction }
  | { type: 'click_move'; tileX: number; tileY: number }
  | { type: 'interact' }
  | { type: 'cancel' };

export class InputManager {
  private player: Player;
  private camera: Camera;
  private tileMap: TileMap;
  private canvas: HTMLCanvasElement;
  private keysDown = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private onAction: (action: InputAction) => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundContextMenu: (e: PointerEvent) => void;

  constructor(
    player: Player,
    camera: Camera,
    tileMap: TileMap,
    canvas: HTMLCanvasElement,
    onAction: (action: InputAction) => void
  ) {
    this.player = player;
    this.camera = camera;
    this.tileMap = tileMap;
    this.canvas = canvas;
    this.onAction = onAction;

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundContextMenu = this.handleContextMenu.bind(this);

    this.attach();
  }

  private attach(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointerleave', this.boundPointerUp);
    this.canvas.addEventListener('contextmenu', this.boundContextMenu);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointerleave', this.boundPointerUp);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.keysDown.add(e.code);

    // Prevent default for game keys
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyE'].includes(e.code)) {
      e.preventDefault();
    }

    // Movement keys
    let dir: Direction | null = null;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') dir = DIRECTIONS.UP;
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') dir = DIRECTIONS.DOWN;
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') dir = DIRECTIONS.LEFT;
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') dir = DIRECTIONS.RIGHT;

    if (dir !== null) {
      this.onAction({ type: 'move', direction: dir });
    } else if (e.code === 'Space' || e.code === 'KeyE') {
      this.onAction({ type: 'interact' });
    } else if (e.code === 'Escape') {
      this.onAction({ type: 'cancel' });
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return; // left click only
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.canvas.setPointerCapture(e.pointerId);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    const start = this.pointers.get(e.pointerId)!;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const dist = Math.hypot(dx, dy);

    // Treat as click if minimal movement
    if (dist < 8) {
      this.handleClick(e.clientX, e.clientY);
    }

    this.pointers.delete(e.pointerId);
    this.canvas.releasePointerCapture(e.pointerId);
  }

  private handleClick(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const screenX = clientX - rect.left;
    const screenY = clientY - rect.top;

    const viewWidth = this.canvas.width;
    const viewHeight = this.canvas.height;

    const world = this.camera.screenToWorld(screenX, screenY, viewWidth, viewHeight);
    const tile = this.tileMap.worldToTile(world.x, world.y);

    if (tile.x >= 0 && tile.x < GRID_W && tile.y >= 0 && tile.y < GRID_H) {
      this.onAction({ type: 'click_move', tileX: tile.x, tileY: tile.y });
    }
  }

  private handleContextMenu(e: PointerEvent): void {
    e.preventDefault();
  }

  public update(): void {
    // Continuous movement from held keys (optional - for smooth movement)
    // Currently using single-step per keydown for grid movement
  }
}

// Pathfinding helper (simple A* for grid)
export function findPath(
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  isWalkable: (x: number, y: number) => boolean
): Array<{ x: number; y: number }> | null {
  if (!isWalkable(goalX, goalY)) return null;
  if (startX === goalX && startY === goalY) return [];

  const openSet = new Set<string>();
  const closedSet = new Set<string>();
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>();
  const fScore = new Map<string, number>();

  const key = (x: number, y: number) => `${x},${y}`;
  const startKey = key(startX, startY);
  const goalKey = key(goalX, goalY);

  openSet.add(startKey);
  gScore.set(startKey, 0);
  fScore.set(startKey, heuristic(startX, startY, goalX, goalY));

  while (openSet.size > 0) {
    let currentKey = '';
    let lowestF = Infinity;
    for (const k of openSet) {
      const f = fScore.get(k) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        currentKey = k;
      }
    }

    if (currentKey === goalKey) {
      return reconstructPath(cameFrom, currentKey);
    }

    openSet.delete(currentKey);
    closedSet.add(currentKey);

    const [cx, cy] = currentKey.split(',').map(Number);
    for (const { dx, dy } of DIR_VECTORS) {
      const nx = cx + dx;
      const ny = cy + dy;
      const nKey = key(nx, ny);

      if (closedSet.has(nKey)) continue;
      if (!isWalkable(nx, ny)) continue;

      const tentativeG = (gScore.get(currentKey) ?? Infinity) + 1;
      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        cameFrom.set(nKey, currentKey);
        gScore.set(nKey, tentativeG);
        fScore.set(nKey, tentativeG + heuristic(nx, ny, goalX, goalY));
        openSet.add(nKey);
      }
    }
  }

  return null;
}

function heuristic(x1: number, y1: number, x2: number, y2: number): number {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

function reconstructPath(cameFrom: Map<string, string>, currentKey: string): Array<{ x: number; y: number }> {
  const path: Array<{ x: number; y: number }> = [];
  let current = currentKey;
  while (cameFrom.has(current)) {
    const [x, y] = current.split(',').map(Number);
    path.unshift({ x, y });
    current = cameFrom.get(current)!;
  }
  return path;
}