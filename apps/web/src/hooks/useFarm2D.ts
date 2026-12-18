/* ---------------- Farm 2D React Hook ---------------- */

import { useEffect, useRef, useState, useCallback } from 'react';
import {
  FarmScene,
  FarmSnapshot,
  PlayerData,
  GameAction,
} from '../components/farm2d';

export interface UseFarm2DReturn {
  sceneRef: React.RefObject<HTMLDivElement | null>;
  farm: FarmSnapshot | null;
  viewingId: string;
  panel: null | 'shop' | 'bag' | 'decorations' | 'seedshop' | 'eggshop' | 'landscapeshop';
  setPanel: (panel: null | 'shop' | 'bag' | 'decorations' | 'seedshop' | 'eggshop' | 'landscapeshop') => void;
  bagSelected: string | null;
  setBagSelected: (id: string | null) => void;
  bagTab: 'seeds' | 'eggs' | 'crops';
  setBagTab: (tab: 'seeds' | 'eggs' | 'crops') => void;
  seedQuantities: Record<string, number>;
  setSeedQuantities: (qty: Record<string, number>) => void;
  eggQuantities: Record<string, number>;
  setEggQuantities: (qty: Record<string, number>) => void;
  notice: string | null;
  setNotice: (notice: string | null) => void;
  placingEggId: string | null;
  setPlacingEggId: (id: string | null) => void;
  placingPetId: string | null;
  setPlacingPetId: (id: string | null) => void;
  hatchRoulette: null | {
    eggId: string;
    petType: string;
    petRarity: string;
    petSize: string;
    spinning: boolean;
    landed: boolean;
  };
  setHatchRoulette: (r: null | {
    eggId: string;
    petType: string;
    petRarity: string;
    petSize: string;
    spinning: boolean;
    landed: boolean;
  }) => void;
  pendingUnlock: null | { kind: 'plot'; index: number; cost: number; buildMs: number };
  setPendingUnlock: (p: null | { kind: 'plot'; index: number; cost: number; buildMs: number }) => void;
  shopTab: 'eggs' | 'seeds' | 'decor';
  setShopTab: (tab: 'eggs' | 'seeds' | 'decor') => void;
  sendWS: (msg: any) => void;
  wsOpen: boolean;
  me: { id: string; username: string; exp: number; level?: number };
}

export function useFarm2D(
  me: { id: string; username: string; exp: number; level?: number },
  sendWS: (m: any) => void,
  wsOpen: boolean,
  farmSignal: { nonce: number; type: string; farm?: any; error?: string } | null,
  users: { id: string; username: string }[],
  onClose: () => void
): UseFarm2DReturn {
  const sceneRef = useRef<HTMLDivElement>(null);
  const farmSceneRef = useRef<FarmScene | null>(null);
  const handledNonceRef = useRef(0);
  const sendWSRef = useRef(sendWS);
  const viewingRef = useRef(me.id);

  sendWSRef.current = sendWS;
  viewingRef.current = me.id;

  const [farm, setFarm] = useState<FarmSnapshot | null>(null);
  const [viewingId, setViewingId] = useState(me.id);
  const [panel, setPanel] = useState<null | 'shop' | 'bag' | 'decorations' | 'seedshop' | 'eggshop' | 'landscapeshop'>(null);
  const [bagSelected, setBagSelected] = useState<string | null>(null);
  const [bagTab, setBagTab] = useState<'seeds' | 'eggs' | 'crops'>('seeds');
  const [seedQuantities, setSeedQuantities] = useState<Record<string, number>>({});
  const [eggQuantities, setEggQuantities] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [placingEggId, setPlacingEggId] = useState<string | null>(null);
  const [placingPetId, setPlacingPetId] = useState<string | null>(null);
  const [hatchRoulette, setHatchRoulette] = useState<null | {
    eggId: string; petType: string; petRarity: string; petSize: string;
    spinning: boolean; landed: boolean;
  }>(null);
  const [pendingUnlock, setPendingUnlock] = useState<null | { kind: 'plot'; index: number; cost: number; buildMs: number }>(null);
  const [shopTab, setShopTab] = useState<'eggs' | 'seeds' | 'decor'>('eggs');

  // Initialize FarmScene
  useEffect(() => {
    console.log('[useFarm2D] Initializing FarmScene, sceneRef:', sceneRef.current);
    if (!sceneRef.current) return;

    const scene = new FarmScene({
      container: sceneRef.current,
      backgroundColor: 0x87bfe8,
    });

    let unsubAction: (() => void) | null = null;
    let unsubPendingPlant: (() => void) | null = null;

    scene.whenReady().then(() => {
      scene.initializeLocalPlayer(me.id, me.username, 3, 3); // Start at center of farm
      scene.start();

      // Handle game actions from scene
      unsubAction = scene.on('game_action', (event: { type: string; data: GameAction }) => {
        const action = event.data;
        sendWSRef.current(action);
      });

      unsubPendingPlant = scene.on('pending_plant', (event: { type: string; data: { plotIndex: number } }) => {
        // Open seed shop with pending plot context
        setPanel('seedshop');
      });

      farmSceneRef.current = scene;
    });

    return () => {
      console.log('[useFarm2D] Cleaning up FarmScene');
      unsubAction?.();
      unsubPendingPlant?.();
      scene.destroy();
      farmSceneRef.current = null;
    };
  }, [me.id, me.username]);

  // Handle WebSocket messages
  useEffect(() => {
    console.log('[useFarm2D] farmSignal received:', farmSignal?.type, farmSignal?.nonce);
    if (!farmSignal || farmSignal.nonce === handledNonceRef.current) return;
    handledNonceRef.current = farmSignal.nonce;

    if (farmSignal.type === 'farm_state' && farmSignal.farm) {
      const f = farmSignal.farm;
      console.log('[useFarm2D] farm_state data:', { currentLandscape: f.currentLandscape, plots: f.plots?.length, decorations: f.decorations, pets: f.pets?.length });
      const snapshot: FarmSnapshot = {
        currentLandscape: f.currentLandscape ?? 'dirt',
        plots: (f.plots ?? []).map((p: any) => ({
          index: p.index,
          cropId: p.cropId ?? null,
          stage: p.stage ?? 'seedling',
          progress: p.progress ?? 0,
        })),
        decorations: f.decorations, // pass through as-is (object or array)
        pets: (f.pets ?? []).map((p: any) => ({
          id: p.id,
          petType: p.petType,
          rarity: p.rarity,
          size: p.size,
          x: p.x,
          y: p.y,
        })),
        ownerId: f.ownerId,
        seedShop: f.seedShop,
        eggShop: f.eggShop,
        ownedLandscapes: f.ownedLandscapes,
        plotsUnlocked: f.plotsUnlocked,
        inventory: f.inventory,
      };
      setFarm(snapshot);

      // Update scene
      const scene = farmSceneRef.current;
      if (scene) {
        console.log('[useFarm2D] Calling scene.update and resize');
        // Force resize in case modal just became visible
        (scene as any).resize?.();
        const playerData: PlayerData[] = users.map(u => ({
          id: u.id,
          username: u.username,
          x: 3,
          y: 3,
          direction: 0,
          isMoving: false,
        }));
        scene.update(snapshot, me.id, playerData);
      }

      setNotice(null);
    } else if (farmSignal.type === 'farm_error' && farmSignal.error) {
      setNotice(farmSignal.error);
    }
  }, [farmSignal, users, me.id]);

  // Request farm state when ws opens or viewing changes
  useEffect(() => {
    if (wsOpen) {
      sendWS({ type: 'farm_get_state', ownerId: viewingRef.current });
    }
  }, [wsOpen]);

  // Auto-refresh when restock timer expires
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!farm) return;
    const seedResetsAt = (farm as any).seedResetsAt;
    const eggResetsAt = (farm as any).eggResetsAt;
    if (panel === 'seedshop' && seedResetsAt && now >= seedResetsAt && wsOpen) {
      sendWS({ type: 'farm_get_state', ownerId: me.id });
    }
    if (panel === 'eggshop' && eggResetsAt && now >= eggResetsAt && wsOpen) {
      sendWS({ type: 'farm_get_state', ownerId: me.id });
    }
  }, [now, panel, farm, wsOpen, me.id, sendWS]);

  // Clear notice after 3s
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  return {
    sceneRef,
    farm,
    viewingId,
    panel,
    setPanel,
    bagSelected,
    setBagSelected,
    bagTab,
    setBagTab,
    seedQuantities,
    setSeedQuantities,
    eggQuantities,
    setEggQuantities,
    notice,
    setNotice,
    placingEggId,
    setPlacingEggId,
    placingPetId,
    setPlacingPetId,
    hatchRoulette,
    setHatchRoulette,
    pendingUnlock,
    setPendingUnlock,
    shopTab,
    setShopTab,
    sendWS,
    wsOpen,
    me,
  };
}