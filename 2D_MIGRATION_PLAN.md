# Farm Game: 3D → 2D Birdview Migration Plan

## Overview
Replace Three.js 3D rendering with 2D canvas (PixiJS) while preserving ALL server logic, WebSocket protocol, and React UI panels.

---

## File Structure (New)

```
apps/web/src/
├── components/
│   ├── FarmGame2D.tsx          # New main component (replaces FarmGame.tsx)
│   ├── farm2d/
│   │   ├── FarmScene.ts        # PixiJS application + scene graph
│   │   ├── Player.ts           # Local player character (sprite, movement, anims)
│   │   ├── RemotePlayer.ts     # Other players (interpolated position, label)
│   │   ├── TileMap.ts          # Ground, plots, decorations as layers
│   │   ├── NPC.ts              # Seed Dealer, Egg Dealer (static, interaction zones)
│   │   ├── Plot.ts             # Crop plot states (empty, growing, ready)
│   │   ├── Pet.ts              # Placed pets (idle animation, EXP bubble)
│   │   ├── Camera.ts           # Follow player, clamp to bounds
│   │   ├── Input.ts            # Keyboard (WASD/arrows), click-to-move
│   │   ├── Interaction.ts      # Proximity detection → send WS actions
│   │   ├── assets.ts           # Texture loading, sprite sheets
│   │   └── constants.ts        # Tile size, grid dims, layers, anim frames
│   └── FarmGame.tsx            # Keep for reference / gradual swap
├── hooks/
│   └── useFarm2D.ts            # Bridge React ↔ PixiJS (state, WS, lifecycle)
└── styles/
    └── farm2d.css              # Minimal (React overlay panels only)
```

---

## Data Flow (Unchanged)

```
Server (farm.ts) ←WS→ Client (useFarm2D hook) → FarmScene (PixiJS)
                            ↓
                     React UI Panels (shops, bag, etc.)
```

- `useFarm2D` owns: `farm` state, `sendWS`, `wsOpen`, `viewingId`, `panel`, `notice`
- `FarmScene` receives: `farm` snapshot, `me.id`, `users[]`
- `FarmScene` emits: interaction events → `useFarm2D` → `sendWS`

---

## Grid & Coordinate System

| Concept | Value |
|---------|-------|
| Tile size | 32px (base), 64px (HiDPI) |
| Farm grid | 9×7 tiles (matches 3D plot positions) |
| Plot positions | `PLOT_POS(i)` → grid coords |
| Player position | Tile center (snapped) |
| Camera | Center on player, clamp to farm bounds |

**Plot grid mapping (from `PLOT_POS`):**
```
Row 0 (z=-1.5):  plots 0,1,2  →  grid y=1
Row 1 (z= 0.9):  plots 3,4,5  →  grid y=2  
Row 2 (z= 3.3):  plots 6,7,8  →  grid y=3
Cols: x=-1.9, 0.5, 2.9 → grid x=2,3,4
```

---

## Sprite Sheets Needed

| Sheet | Frames | Notes |
|-------|--------|-------|
| `player_idle.png` | 4 dirs × 4 frames | 32×32 each |
| `player_walk.png` | 4 dirs × 6 frames | 32×32 each |
| `crops.png` | 12 crops × 3 stages | seedling, growing, ready |
| `pets.png` | 10 pets × 4 rarities × 5 sizes | or compose at runtime |
| `decorations.png` | 5 items | tree, flowers, fence, pond, statue |
| `landscapes.png` | 4 grounds | dirt, grass, cement, barn |
| `npcs.png` | 2 NPCs | seed dealer, egg dealer |
| `ui_icons.png` | buttons, cursors | optional |

**Fallback:** Generate procedurally via Canvas (like current `emojiTexture`) for rapid prototyping.

---

## Core Systems

### 1. TileMap (`TileMap.ts`)
- Layers (bottom→top): `ground`, `plots`, `decorations`, `npcs`, `pets`, `players`
- `update(farm: FarmState)` — diff & patch only changed tiles
- `worldToTile(x, y)` / `tileToWorld(tx, ty)`

### 2. Player (`Player.ts`)
- State machine: `idle` | `walk` | `interact`
- `moveTo(tx, ty)` — A* or simple step (grid is open)
- `update(dt)` — animate sprite, emit position
- `setDirection(dir: 0|1|2|3)` — down/left/right/up

### 3. Camera (`Camera.ts`)
- `follow(target: Player)` — lerp to center
- `clamp(minX, maxX, minY, maxY)` — farm bounds
- `screenToWorld(sx, sy)` — for click-to-move

### 4. Input (`Input.ts`)
- Keyboard: WASD / Arrows → `player.moveTo()`
- Click: `screenToWorld` → pathfind → `player.moveTo()`
- E / Space near interactable → `Interaction.check()`

### 5. Interaction (`Interaction.ts`)
- Radius: 1 tile (adjacent)
- Targets: plots (plant/harvest), NPCs (open shop), pets (collect), decorations (move)
- Emits: `{ type: 'farm_plant', plotIndex, cropId }` etc.

### 6. RemotePlayer (`RemotePlayer.ts`)
- Interpolate position (lerp 0.15)
- Show username label above head
- Hide if `viewingId !== me.id` (other farms)

---

## Migration Steps

### Phase 1: Foundation (1-2 days)
1. Add `pixi.js` to `apps/web/package.json`
2. Create `farm2d/constants.ts` — tile size, grid, layers, crop/pet/decoration mappings
3. Create `farm2d/assets.ts` — load textures (procedural Canvas → PIXI.Texture)
4. Create `FarmScene.ts` — PixiJS Application, stage, resize, render loop
5. Create `TileMap.ts` — static ground layer + plot positions

### Phase 2: Player & Camera (1 day)
6. Create `Player.ts` — sprite, idle/walk anims, grid movement
7. Create `Camera.ts` — follow + clamp
8. Create `Input.ts` — keyboard + click handling
9. Wire into `FarmScene` — `update(dt)` calls all systems

### Phase 3: Farm Entities (2-3 days)
10. `Plot.ts` — render crop stage, progress ring, click → interact
11. `NPC.ts` — static sprites, interaction zones (Seed Dealer, Egg Dealer)
12. `Pet.ts` — placed pets, idle anim, EXP bubble timer
13. `Decoration.ts` — static decor sprites
14. `RemotePlayer.ts` — other users on same farm

### Phase 4: Integration (1 day)
15. Create `useFarm2D.ts` — React hook bridging `farmSignal` → `FarmScene.update(farm)`
16. Create `FarmGame2D.tsx` — mount `FarmScene` in ref, overlay React panels (shops, bag)
17. Swap import in `App.tsx` — `<FarmGame2D ... />`

### Phase 5: Polish (ongoing)
18. Sprite sheets (replace procedural)
19. Particle effects (harvest sparkle, water, level up)
20. Sound (footsteps, harvest, buy, hatch)
21. Mobile touch controls (virtual joystick)

---

## Preserved Logic (Zero Changes)

| Server File | Purpose |
|-------------|---------|
| `apps/server/src/lib/farm.ts` | All game logic (crops, seeds, eggs, pets, shops, inventory) |
| `apps/server/src/routes/ws.ts` | WebSocket handlers |
| `apps/server/migrations/*.sql` | Database schema |

| Client State (in `useFarm2D`) | Purpose |
|-------------------------------|---------|
| `farm` | Full farm snapshot from server |
| `panel` | Active UI panel (shop, bag, seedshop, eggshop, landscapeshop) |
| `seedQuantities`, `eggQuantities` | Shop qty selectors |
| `bagSelected`, `bagTab` | Bag UI |
| `placingEggId`, `placingPetId` | Placement mode |
| `hatchRoulette` | Egg hatch animation |
| `notice` | Toast notifications |

---

## WebSocket Messages (Unchanged)

Client → Server:
- `farm_get_state`, `farm_plant`, `farm_harvest`, `farm_water`, `farm_water_boost`
- `farm_buy_seed`, `farm_buy_egg`, `farm_buy_decoration`, `farm_buy_landscape`
- `farm_sell_item`, `farm_sell_all`, `farm_unlock_plot`
- `farm_place_egg`, `farm_collect_pet`, `farm_select_landscape`, `farm_move_decoration`

Server → Client:
- `farm_state` (full snapshot)
- `farm_error` (toast)

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| React ↔ PixiJS sync issues | Single source of truth: `useFarm2D` owns state, `FarmScene` is pure view |
| Sprite sheet production | Start with procedural Canvas textures (current `emojiTexture` approach) |
| Performance on low-end | PixiJS WebGL + `resolution: min(devicePixelRatio, 2)`, cull off-screen |
| Grid alignment bugs | Unit test `TileMap.worldToTile` / `tileToWorld` with known plot positions |

---

## Estimated Effort

| Phase | Days |
|-------|------|
| 1. Foundation | 2 |
| 2. Player & Camera | 1 |
| 3. Farm Entities | 3 |
| 4. Integration | 1 |
| 5. Polish | 2+ |
| **Total** | **~9 days** |

---

## Start Command

```bash
cd apps/web
npm install pixi.js @types/pixi.js
# Then create files per Phase 1
```