/* ---------------- Farm 2D Scene (PixiJS Application) ---------------- */

import * as PIXI from 'pixi.js';
import { TileMap } from './TileMap';
import { Player } from './Player';
import { Camera } from './Camera';
import { InputManager, InputAction, findPath } from './Input';
import { Plot } from './Plot';
import { NPC } from './NPC';
import { Pet } from './Pet';
import { Decoration } from './Decoration';
import { RemotePlayer } from './RemotePlayer';
import { TILE_SIZE, GRID_W, GRID_H, FARM_PIXEL_W, FARM_PIXEL_H, DIRECTIONS, NPC_GRID_POS, PLOT_GRID_POS } from './constants';

export interface FarmSceneOptions {
  container: HTMLDivElement;
  backgroundColor?: number;
  resolution?: number;
  autoDensity?: boolean;
}

export interface FarmSnapshot {
  currentLandscape: string;
  plots: Array<{ index: number; cropId: string | null; stage: string; progress: number }>;
  decorations: Record<string, Array<{ x: number; z: number }>> | Array<{ id: string; x: number; y: number }>;
  pets: Array<{ id: string; petType: string; rarity: string; size: string; x: number; y: number }>;
  ownerId: string;
  seedShop?: { listings: Array<{ seedId: string; qty: number; pricePerSeed: number; totalPrice: number; bought?: boolean }>; resetsAt: number };
  eggShop?: { listings: Array<{ eggId: string; qty: number; pricePerEgg: number; totalPrice: number; bought?: boolean }>; resetsAt: number };
  ownedLandscapes?: string[];
  plotsUnlocked?: number;
  inventory?: Array<{ itemId: string; qty: number }>;
  [key: string]: any;
}

export interface PlayerData {
  id: string;
  username: string;
  x: number;
  y: number;
  direction: number;
  isMoving: boolean;
}

export type FarmSceneEventCallback = (event: { type: string; data: any }) => void;

export type GameAction =
  | { type: 'plant'; plotIndex: number; cropId: string }
  | { type: 'harvest'; plotIndex: number }
  | { type: 'water'; plotIndex: number }
  | { type: 'open_seed_shop' }
  | { type: 'open_egg_shop' }
  | { type: 'collect_pet'; petId: string }
  | { type: 'move_decoration'; decorationId: string; tileX: number; tileY: number };

export class FarmScene {
  public readonly app: PIXI.Application;
  public readonly tileMap: TileMap;
  public readonly camera: Camera;
  public readonly localPlayer: Player | null = null;
  private plots = new Map<number, Plot>();
  private npcs = new Map<string, NPC>();
  private pets = new Map<string, Pet>();
  private decorations = new Map<string, Decoration>();
  private remotePlayers = new Map<string, RemotePlayer>();
  private inputManager: InputManager | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private eventCallbacks: Map<string, FarmSceneEventCallback[]> = new Map();
  private lastTime = 0;
  private animationFrameId: number | null = null;
  private meId: string = '';
  private farmSnapshot: FarmSnapshot | null = null;
  private pendingAction: GameAction | null = null;
  private initPromise: Promise<void>;

  constructor(opts: FarmSceneOptions) {
    this.app = new PIXI.Application();
    this.tileMap = new TileMap();
    this.camera = new Camera();

    this.initPromise = this.initApp(opts).then(() => {
      this.setupResize(opts.container);
      this.setupSceneGraph();
      this.initStaticEntities();
    });
  }

  public async whenReady(): Promise<void> {
    await this.initPromise;
  }

  private async initApp(opts: FarmSceneOptions): Promise<void> {
    const container = opts.container;
    console.log('[FarmScene] initApp container:', container, 'clientWidth:', container.clientWidth, 'clientHeight:', container.clientHeight);
    const width = container.clientWidth || FARM_PIXEL_W;
    const height = container.clientHeight || FARM_PIXEL_H;

    await this.app.init({
      width,
      height,
      backgroundColor: opts.backgroundColor ?? 0x87bfe8,
      resolution: opts.resolution ?? Math.min(window.devicePixelRatio, 2),
      autoDensity: opts.autoDensity ?? true,
      antialias: true,
      preference: 'webgl',
    });

    console.log('[FarmScene] PixiJS initialized:', this.app.screen.width, 'x', this.app.screen.height);
    container.appendChild(this.app.canvas);
    console.log('[FarmScene] Canvas appended, parent:', this.app.canvas.parentElement);
    this.app.canvas.style.width = '100%';
    this.app.canvas.style.height = '100%';
    this.app.canvas.style.display = 'block';
    this.app.canvas.style.touchAction = 'none';

    // Force resize after a frame to ensure container has layout
    requestAnimationFrame(() => {
      console.log('[FarmScene] RAF resize trigger');
      this.resize();
    });
  }

  public resize(): void {
    const container = this.app.canvas.parentElement;
    if (container) {
      const w = container.clientWidth || FARM_PIXEL_W;
      const h = container.clientHeight || FARM_PIXEL_H;
      console.log('[FarmScene] resize:', w, 'x', h, '| canvas:', this.app.screen.width, 'x', this.app.screen.height);
      this.app.renderer.resize(w, h);
    }
  }

  private setupSceneGraph(): void {
    this.camera.container.addChild(this.tileMap.container);
    this.app.stage.addChild(this.camera.container);
  }

  private initStaticEntities(): void {
    const entitiesLayer = this.tileMap.getEntitiesLayer();

    // NPCs (static positions)
    for (const [npcId, pos] of Object.entries(NPC_GRID_POS)) {
      const npc = new NPC();
      npc.update({ type: npcId as any, tileX: pos.x, tileY: pos.y });
      entitiesLayer.addChild(npc.container);
      this.npcs.set(npcId, npc);
    }
  }

  private setupResize(container: HTMLDivElement): void {
    const resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        this.app.renderer.resize(w, h);
      }
    };
    this.resizeObserver = new ResizeObserver(resize);
    this.resizeObserver.observe(container);
    resize();
  }

  public initializeLocalPlayer(meId: string, username: string, startTileX: number, startTileY: number): void {
    this.meId = meId;
    const player = new Player({
      id: meId,
      username,
      startTileX,
      startTileY,
    });
    this.camera.container.addChild(player.container);
    this.camera.follow(player.container);
    this.inputManager = new InputManager(
      player,
      this.camera,
      this.tileMap,
      this.app.canvas,
      this.handleInputAction.bind(this)
    );
    (this as any).localPlayer = player;
  }

  private handleInputAction(action: InputAction): void {
    const player = this.localPlayer;
    if (!player) return;

    switch (action.type) {
      case 'move': {
        const vec = { dx: 0, dy: 0 };
        if (action.direction === DIRECTIONS.UP) vec.dy = -1;
        else if (action.direction === DIRECTIONS.DOWN) vec.dy = 1;
        else if (action.direction === DIRECTIONS.LEFT) vec.dx = -1;
        else if (action.direction === DIRECTIONS.RIGHT) vec.dx = 1;
        player.moveTo(player.tileX + vec.dx, player.tileY + vec.dy);
        break;
      }
      case 'click_move': {
        const path = findPath(
          player.tileX, player.tileY,
          action.tileX, action.tileY,
          (x, y) => this.tileMap.isWalkable(x, y)
        );
        if (path && path.length > 0) {
          const next = path[0];
          player.moveTo(next.x, next.y);
        }
        break;
      }
      case 'interact': {
        this.checkInteraction(player);
        break;
      }
      case 'cancel': {
        this.pendingAction = null;
        break;
      }
    }
  }

  private checkInteraction(player: Player): void {
    const dirVec = { dx: 0, dy: 0 };
    if (player.direction === DIRECTIONS.UP) dirVec.dy = -1;
    else if (player.direction === DIRECTIONS.DOWN) dirVec.dy = 1;
    else if (player.direction === DIRECTIONS.LEFT) dirVec.dx = -1;
    else if (player.direction === DIRECTIONS.RIGHT) dirVec.dx = 1;

    const targetX = player.tileX + dirVec.dx;
    const targetY = player.tileY + dirVec.dy;

    // Check plot
    const plotIndex = this.tileMap.getPlotAt(targetX, targetY);
    if (plotIndex !== null && this.farmSnapshot) {
      const plot = this.farmSnapshot.plots[plotIndex];
      if (plot && plot.cropId) {
        if (plot.stage === 'ready') {
          this.emitAction({ type: 'harvest', plotIndex });
        } else {
          this.emitAction({ type: 'water', plotIndex });
        }
        return;
      } else if (!plot?.cropId) {
        this.pendingAction = { type: 'plant', plotIndex, cropId: '' };
        this.emit('pending_plant', { plotIndex });
        return;
      }
    }

    // Check NPC
    const npcId = this.tileMap.getNPCAt(targetX, targetY);
    if (npcId === 'seedDealer') {
      this.emitAction({ type: 'open_seed_shop' });
      return;
    }
    if (npcId === 'eggDealer') {
      this.emitAction({ type: 'open_egg_shop' });
      return;
    }

    // Check pet
    if (this.farmSnapshot) {
      for (const pet of this.farmSnapshot.pets) {
        if (pet.x === targetX && pet.y === targetY) {
          this.emitAction({ type: 'collect_pet', petId: pet.id });
          return;
        }
      }
    }
  }

  public setPendingCrop(cropId: string): void {
    if (this.pendingAction && this.pendingAction.type === 'plant') {
      this.pendingAction.cropId = cropId;
      this.emitAction(this.pendingAction);
      this.pendingAction = null;
    }
  }

  public update(farm: FarmSnapshot | null, meId: string, users: PlayerData[]): void {
    if (!farm) return;

    this.farmSnapshot = farm;
    this.meId = meId;

    this.tileMap.setLandscape(farm.currentLandscape as any);
    this.updatePlots(farm.plots);
    this.updateDecorations(farm.decorations);
    this.updatePets(farm.pets);
    this.updateRemotePlayers(users);
  }

  private updatePlots(plotsData: FarmSnapshot['plots']): void {
    const entitiesLayer = this.tileMap.getEntitiesLayer();
    const currentIndices = new Set(plotsData.map(p => p.index));

    // Remove plots no longer in data
    for (const [index, plot] of this.plots) {
      if (!currentIndices.has(index)) {
        plot.destroy();
        this.plots.delete(index);
      }
    }

    // Update or create
    for (const pData of plotsData) {
      let plot = this.plots.get(pData.index);
      const pos = PLOT_GRID_POS[pData.index];
      if (!pos) continue;

      if (!plot) {
        plot = new Plot();
        entitiesLayer.addChild(plot.container);
        this.plots.set(pData.index, plot);
      }
      plot.update({
        index: pData.index,
        cropId: pData.cropId,
        stage: pData.stage as any,
        progress: pData.progress,
        tileX: pos.x,
        tileY: pos.y,
      });
    }
  }

  private updateDecorations(decorationsData: FarmSnapshot['decorations']): void {
    const entitiesLayer = this.tileMap.getEntitiesLayer();

    // Convert object format { id: [{x, z}, ...] } to array format [{ id, x, y }, ...]
    let decoArray: Array<{ id: string; x: number; y: number }> = [];
    if (Array.isArray(decorationsData)) {
      decoArray = decorationsData;
    } else if (decorationsData && typeof decorationsData === 'object') {
      for (const [id, positions] of Object.entries(decorationsData)) {
        if (Array.isArray(positions)) {
          for (const pos of positions) {
            decoArray.push({ id, x: pos.x, y: pos.z });
          }
        }
      }
    }

    const currentIds = new Set(decoArray.map(d => d.id));

    for (const [id, dec] of this.decorations) {
      if (!currentIds.has(id)) {
        dec.destroy();
        this.decorations.delete(id);
      }
    }

    for (const dData of decoArray) {
      let dec = this.decorations.get(dData.id);
      if (!dec) {
        dec = new Decoration();
        entitiesLayer.addChild(dec.container);
        this.decorations.set(dData.id, dec);
      }
      dec.update({
        id: dData.id,
        type: dData.id as any,
        tileX: dData.x,
        tileY: dData.y,
      });
    }
  }

  private updatePets(petsData: FarmSnapshot['pets']): void {
    const entitiesLayer = this.tileMap.getEntitiesLayer();
    const currentIds = new Set(petsData.map(p => p.id));

    for (const [id, pet] of this.pets) {
      if (!currentIds.has(id)) {
        pet.destroy();
        this.pets.delete(id);
      }
    }

    for (const pData of petsData) {
      let pet = this.pets.get(pData.id);
      if (!pet) {
        pet = new Pet();
        entitiesLayer.addChild(pet.container);
        this.pets.set(pData.id, pet);
      }
      pet.update({
        id: pData.id,
        petType: pData.petType,
        rarity: pData.rarity,
        size: pData.size as any,
        tileX: pData.x,
        tileY: pData.y,
        expPerMin: 5, // TODO: get from pet type/rarity
        lastCollected: Date.now() - 60000, // TODO: from server
      });
    }
  }

  private updateRemotePlayers(users: PlayerData[]): void {
    const currentIds = new Set(users.map(u => u.id));

    for (const [id, player] of this.remotePlayers) {
      if (!currentIds.has(id)) {
        player.destroy();
        this.remotePlayers.delete(id);
      }
    }

    for (const u of users) {
      if (u.id === this.meId) continue;
      let player = this.remotePlayers.get(u.id);
      if (!player) {
        player = new RemotePlayer();
        this.camera.container.addChild(player.container);
        this.remotePlayers.set(u.id, player);
      }
      player.update({
        id: u.id,
        username: u.username,
        tileX: u.x,
        tileY: u.y,
        targetTileX: u.x,
        targetTileY: u.y,
        direction: u.direction as any,
        isMoving: u.isMoving,
      });
    }
  }

  public start(): void {
    if (this.animationFrameId) return;
    this.lastTime = performance.now();
    this.gameLoop();
  }

  public stop(): void {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  private gameLoop = (): void => {
    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    this.updateGame(dt);
    this.animationFrameId = requestAnimationFrame(this.gameLoop);
  };

  private updateGame(dt: number): void {
    // Ensure canvas is sized (handles modal opening after scene creation)
    const canvasParent = this.app.canvas.parentElement;
    if (canvasParent) {
      const w = canvasParent.clientWidth;
      const h = canvasParent.clientHeight;
      if (w > 0 && h > 0 && (w !== this.app.screen.width || h !== this.app.screen.height)) {
        this.app.renderer.resize(w, h);
      }
    }

    const player = this.localPlayer;
    if (player) {
      player.update(dt);
    }
    for (const p of this.remotePlayers.values()) {
      p.updateAnimation(dt);
    }
    for (const npc of this.npcs.values()) {
      npc.updateAnimation(dt);
    }
    for (const pet of this.pets.values()) {
      pet.updateAnimation(dt);
    }
    this.camera.update(this.app.screen.width, this.app.screen.height);
  }

  public on(event: string, callback: FarmSceneEventCallback): () => void {
    const callbacks = this.eventCallbacks.get(event) || [];
    callbacks.push(callback);
    this.eventCallbacks.set(event, callbacks);
    return () => this.off(event, callback);
  }

  public off(event: string, callback: FarmSceneEventCallback): void {
    const callbacks = this.eventCallbacks.get(event);
    if (!callbacks) return;
    const idx = callbacks.indexOf(callback);
    if (idx >= 0) callbacks.splice(idx, 1);
  }

  private emit(event: string, data: any): void {
    const callbacks = this.eventCallbacks.get(event);
    if (!callbacks) return;
    for (const cb of callbacks) cb({ type: event, data });
  }

  private emitAction(action: GameAction): void {
    this.emit('game_action', action);
  }

  public destroy(): void {
    this.stop();
    if (this.inputManager) {
      this.inputManager.detach();
      this.inputManager = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    for (const p of this.remotePlayers.values()) {
      p.destroy();
    }
    this.remotePlayers.clear();
    for (const p of this.plots.values()) {
      p.destroy();
    }
    this.plots.clear();
    for (const n of this.npcs.values()) {
      n.destroy();
    }
    this.npcs.clear();
    for (const p of this.pets.values()) {
      p.destroy();
    }
    this.pets.clear();
    for (const d of this.decorations.values()) {
      d.destroy();
    }
    this.decorations.clear();
    const player = (this as any).localPlayer as Player | null;
    if (player) player.destroy();
    this.tileMap.destroy();
    this.app.destroy(true, { children: true, texture: true });
    this.eventCallbacks.clear();
  }
}