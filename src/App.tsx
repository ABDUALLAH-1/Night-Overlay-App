import { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Settings, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

// Types
import type { AppState, CharacterData, ZoneType } from '@/types';
import type { AvatarDraft, AvatarVerificationResult } from '@/shared/avatar';

// Screens
import { NightLoadingScreen } from '@/screens/NightLoadingScreen';
import { NightAuth } from '@/screens/NightAuth';
import { NightCharacters } from '@/screens/NightCharacters';
import { InGameScreen } from '@/screens/InGameScreen';
import { authApi } from '@/lib/authApi';
import { getDeviceToken } from '@/lib/apiClient';

// HUD & Overlay Components
import { NightHUD } from '@/components/hud/NightHUD';
import { ZoneOverlay } from '@/components/hud/ZoneOverlay';
import { NightDeath } from '@/components/hud/NightDeath';

// In-Game Feature Systems
import { NightATM } from '@/components/systems/NightATM';
import { NightInventory } from '@/components/systems/NightInventory';
import { NightPhone } from '@/components/systems/NightPhone';
import { DynamicIslandNotification, dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import { NightRadio } from '@/components/systems/NightRadio';
import { NightPoliceHub } from '@/components/systems/NightPoliceHub';
import { NightMDT } from '@/components/systems/NightMDT';
import { NightBadge } from '@/components/systems/NightBadge';
import { NightDealership } from '@/components/systems/NightDealership';
import { NightMap } from '@/components/systems/NightMap';
import { NightSettings } from '@/components/systems/NightSettings';
import { NightPauseMenu } from '@/components/systems/NightPauseMenu';
import { AvatarSetupPanel } from '@/components/avatar/AvatarSetupPanel';
import { AvatarVerificationDialog } from '@/components/avatar/AvatarVerificationDialog';
import { DevMenuBar } from '@/components/dev/DevMenuBar';
import { NightMapEditor } from '@/components/dev/NightMapEditor';
import { Toaster } from '@/components/ui/sonner';

// Hooks & Libraries
import { useOverlayKeybinds } from '@/hooks/useOverlayKeybinds';
import { useMouseClickThrough } from '@/hooks/useMouseClickThrough';
import { useVoiceEngine } from '@/hooks/useVoiceEngine';
import { useGameStore } from '@/lib/gameStore';
import { soundManager } from '@/lib/soundManager';
import { activateAvatarSession, avatarApi, AvatarApiError } from '@/lib/avatarApi';
import { coordinateEngine, useCoordinates, type ErlcKillLog } from '@/lib/coordinateEngine';
import { useTranslation } from '@/i18n';

const notify = (props: {
  title: string;
  description?: string;
  type?: 'success' | 'error' | 'inform' | 'warning';
}) => {
  switch (props.type) {
    case 'success':
      toast.success(props.title, { description: props.description });
      break;
    case 'error':
      toast.error(props.title, { description: props.description });
      break;
    case 'warning':
      toast.warning(props.title, { description: props.description });
      break;
    case 'inform':
    default:
      toast.info(props.title, { description: props.description });
      break;
  }
};

export default function App() {
  const { language } = useTranslation();
  const [appState, setAppState] = useState<AppState>('LOADING');
  const {
    characters,
    selectedCharIndex,
    activeCharacter: character,
    selectCharacter,
    createCharacter,
    deleteCharacter,
    withdrawMoney,
    depositMoney,
    transferMoney,
    payFine,
    issueFine,
    purchaseVehicle,
    setVehicleState,
    hasItem,
    isPolice,
    syncFromMongo,
    updatePin,
    resetSession,
  } = useGameStore();

  const [robloxSession, setRobloxSession] = useState<{ robloxId?: string; robloxUsername?: string }>(() => {
    try {
      const stored = localStorage.getItem('night_roblox_session');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.robloxId) return parsed;
      }
    } catch {}
    return {};
  });
  const [isOverlayActive, setIsOverlayActive] = useState<boolean>(() => {
    return typeof window.electronAPI === 'undefined';
  });
  const [forceOverlay, setForceOverlay] = useState(false);
  const isAwake = isOverlayActive || forceOverlay;

  // Listen for Force Overlay event from System Tray (سهم التاسك بار) or Tauri core
  useEffect(() => {
    const api = window.electronAPI;
    const unsub = api?.onForceOverlay?.(() => {
      setForceOverlay(true);
    });
    const handleForce = () => setForceOverlay(true);
    window.addEventListener('night:force-overlay', handleForce);
    return () => {
      unsub?.();
      window.removeEventListener('night:force-overlay', handleForce);
    };
  }, []);

  // ─── Avatar identity lock ──────────────────────────────────────────────────
  // The baseline is written once during first-time character creation. Entry is
  // gated by verification, and unknown/unavailable fields are never reported as
  // confirmed mismatches.
  const [avatarGateBusy, setAvatarGateBusy] = useState(false);
  const [avatarGateError, setAvatarGateError] = useState<string | null>(null);
  const [avatarGateResult, setAvatarGateResult] = useState<AvatarVerificationResult | null>(null);
  const [baselineSetupOpen, setBaselineSetupOpen] = useState(false);
  const [baselineSetupBusy, setBaselineSetupBusy] = useState(false);
  const [baselineSetupError, setBaselineSetupError] = useState<string | null>(null);
  const enterAfterGateRef = useRef(false);
  // Character creation persists asynchronously. Remember the created character
  // so a failed baseline save can be retried without duplicating the persona.
  const pendingCreationRef = useRef<{ citizenId: string; name: string } | null>(null);

  const avatarErrorMessage = (err: unknown): string => {
    if (err instanceof AvatarApiError) return err.message;
    if (err instanceof Error) return err.message;
    return 'The avatar service returned an unexpected error.';
  };

  const verifyAvatarGate = async (citizenId: string, robloxId: string): Promise<void> => {
    setAvatarGateBusy(true);
    setAvatarGateError(null);
    setAvatarGateResult(null);

    try {
      await activateAvatarSession({
        citizenId,
        robloxId,
        robloxUsername: robloxSession.robloxUsername || '',
      });

      const summary = await avatarApi.getSummary(citizenId);
      if (!summary.exists) {
        // Legacy character: create the missing baseline through the same
        // two-path setup before allowing entry.
        enterAfterGateRef.current = true;
        setBaselineSetupError(null);
        setBaselineSetupOpen(true);
        return;
      }

      // Entry checks must observe the current avatar, not a snapshot cached
      // during setup. The server enforces an 8-second forced-fetch cooldown.
      const result = await avatarApi.verify(citizenId, { force: true });
      if (result.status === 'match') {
        setAppState('IN_GAME');
        return;
      }

      enterAfterGateRef.current = result.enforcement.canContinue;
      setAvatarGateResult(result);
    } catch (err) {
      // A failed check is "Unable to Verify", not a confirmed change. Let the
      // player retry, inspect the profile, or continue with that fact stated.
      setAvatarGateError(avatarErrorMessage(err));
    } finally {
      setAvatarGateBusy(false);
    }
  };

  const handleEnterTown = () => {
    const robloxId = robloxSession.robloxId || '2823312235';
    const citizenId = character?.citizenId;

    if (!citizenId || characters.length === 0) {
      notify({
        title: language === 'ar' ? 'لم يتم اختيار شخصية' : 'No Character Selected',
        description: language === 'ar' ? 'أنشئ شخصية أو اخترها قبل دخول المدينة.' : 'Create or select a character before entering town.',
        type: 'error',
      });
      return;
    }

    // Instantly transition into active gameplay mode
    setAppState('IN_GAME');
    setAvatarGateBusy(false);
    setBaselineSetupOpen(false);
    setAvatarGateError(null);
    setAvatarGateResult(null);

    // Non-blocking background session activation
    if (robloxId && citizenId) {
      activateAvatarSession({
        citizenId,
        robloxId,
        robloxUsername: robloxSession.robloxUsername || '',
      }).catch(() => {});
    }
  };

  const handleFinishCharacter = async (
    newChar: CharacterData,
    avatarSetup?: { draft: AvatarDraft; userId: string }
  ): Promise<void> => {
    const robloxId = robloxSession.robloxId || avatarSetup?.userId || '2823312235';

    let created = pendingCreationRef.current;
    if (!created) {
      const stored = createCharacter(newChar, robloxId);
      if (!stored) {
        notify({
          title: language === 'ar' ? 'تعذر إنشاء الشخصية' : 'Failed to Create Character',
          description: language === 'ar' ? 'تأكد من صحة هوية Roblox أو من عدم بلوغ الحد الأقصى للشخصيات (2).' : 'Verify your Roblox identity or ensure you have not reached the character limit.',
          type: 'error',
        });
        throw new Error('The character could not be created.');
      }
      created = { citizenId: stored.citizenId, name: stored.name };
      pendingCreationRef.current = created;
    }

    try {
      await activateAvatarSession({
        citizenId: created.citizenId,
        robloxId,
        robloxUsername: robloxSession.robloxUsername || '',
      });
      if (avatarSetup?.draft) {
        await avatarApi.createBaseline({
          citizenId: created.citizenId,
          userId: avatarSetup.userId || robloxId,
          draft: avatarSetup.draft,
          characterName: created.name,
        });
      }
    } catch (err) {
      console.warn('[NightOS] Avatar baseline setup non-blocking warning:', err);
    }

    setAvatarGateBusy(false);
    setBaselineSetupOpen(false);
    setAvatarGateError(null);
    setAvatarGateResult(null);
    pendingCreationRef.current = null;
    setAppState('IN_GAME');
  };

  // Initial sync with live MongoDB Atlas database isolated by player robloxId
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.getGameSession) {
      api.getGameSession()
        .then((s) => {
          const active = s?.isTargetActive ?? s?.isInGame ?? Boolean(s?.placeId);
          setIsOverlayActive(Boolean(active));
          if (s?.robloxId) {
            setRobloxSession({ robloxId: s.robloxId, robloxUsername: s.robloxUsername });
            syncFromMongo(s.robloxId);
            if (api.db?.registerUser && s.robloxUsername) {
              api.db.registerUser(s.robloxId, s.robloxUsername);
            }
          } else {
            syncFromMongo();
          }
        })
        .catch(() => syncFromMongo());
    } else {
      syncFromMongo();
    }
  }, [syncFromMongo]);

  useEffect(() => {
    const handleIdentity = (e: Event) => {
      const detail = (e as CustomEvent<{ robloxId: string; robloxUsername: string }>).detail;
      if (detail?.robloxId) {
        setRobloxSession({ robloxId: detail.robloxId, robloxUsername: detail.robloxUsername });
        syncFromMongo(detail.robloxId);
        const api = window.electronAPI;
        if (api?.db?.registerUser && detail.robloxUsername) {
          api.db.registerUser(detail.robloxId, detail.robloxUsername).catch(() => {});
        }
      }
    };
    window.addEventListener('night:identity-updated', handleIdentity);
    return () => window.removeEventListener('night:identity-updated', handleIdentity);
  }, [syncFromMongo]);

  const handleLoadingReady = async () => {
    // 1. The backend is the source of truth: check-device rotates the device
    //    token and refuses devices whose binding was revoked (logout).
    try {
      const res = await authApi.checkDevice();
      if (res.verified && res.user?.robloxId) {
        authApi.setStoredSession({
          verified: true,
          robloxUser: {
            robloxId: res.user.robloxId,
            robloxUsername: res.user.robloxUsername,
            robloxDisplayName: res.user.robloxDisplayName || res.user.robloxUsername,
            robloxThumbnail: res.user.robloxThumbnail,
          },
          discordUser: {
            id: res.user.discordId,
            username: res.user.discordUsername,
            avatarUrl: res.user.discordAvatar,
          },
        });
        setRobloxSession({
          robloxId: res.user.robloxId,
          robloxUsername: res.user.robloxUsername,
        });
        syncFromMongo(res.user.robloxId);
        setAppState('SELECT_CHARACTER');
        return;
      }
    } catch {}

    // 2. Vite web development has no proxy-injected HWID, so keep supporting a
    //    cached session as long as it still has a device token.
    const localSession = authApi.getStoredSession();
    if (localSession?.verified && localSession.robloxUser?.robloxId && getDeviceToken()) {
      setRobloxSession({
        robloxId: localSession.robloxUser.robloxId,
        robloxUsername: localSession.robloxUser.robloxUsername,
      });
      syncFromMongo(localSession.robloxUser.robloxId);
      setAppState('SELECT_CHARACTER');
      return;
    }

    // 3. Unauthenticated device -> route to Sign In portal
    setAppState('SIGN_IN');
  };

  const handleAuthSuccess = (identity: {
    robloxId: string;
    robloxUsername: string;
    robloxDisplayName?: string;
    discordUser?: any;
  }) => {
    setRobloxSession({
      robloxId: identity.robloxId,
      robloxUsername: identity.robloxUsername,
    });
    syncFromMongo(identity.robloxId);
    setAppState('SELECT_CHARACTER');
  };

  const handleLogout = async () => {
    await authApi.logout();
    resetSession();
    setRobloxSession({});
    setSettingsOpen(false);
    setPauseMenuOpen(false);
    setMapOpen(false);
    setMapEditorOpen(false);
    setMdtOpen(false);
    setPoliceHubOpen(false);
    setPhoneOpen(false);
    setInventoryOpen(false);
    setAtmOpen(false);
    setRadioOpen(false);
    setBadgeOpen(false);
    setVehicleShopOpen(false);
    setDevMenuOpen(false);
    setAppState('SIGN_IN');
  };

  const { x, z, activeZone, activeZoneDetails, nearbyInteractive } = useCoordinates();

  // Unified Voice Engine integration (PTT, 2D Spatial panner, Radio, LiveKit WebRTC)
  const voice = useVoiceEngine({
    appState,
    character,
    coords: { x, z },
  });

  const currentZone: ZoneType = appState === 'IN_GAME' ? activeZone : null;
  const [atmOpen, setAtmOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [badgeOpen, setBadgeOpen] = useState(false);
  const [isDead, setIsDead] = useState(false);
  const [policeHubOpen, setPoliceHubOpen] = useState(false);
  const [radioOpen, setRadioOpen] = useState(false);
  const [mdtOpen, setMdtOpen] = useState(false);
  const [vehicleShopOpen, setVehicleShopOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [mapEditorOpen, setMapEditorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [devMenuOpen, setDevMenuOpen] = useState(false);
  const [_inGamePanelHovered, setInGamePanelHovered] = useState(false);
  const playerId = character?.citizenId || '000';

  // Strict Full-Screen Modals Rule:
  // ONLY Loading Screen, Character Creation, Death Screen, Settings, Map, and Map Editor block the game/background completely.
  const isFullScreenModal =
    appState === 'LOADING' ||
    appState === 'SIGN_IN' ||
    appState === 'SELECT_CHARACTER' ||
    appState === 'CREATE_CHARACTER' ||
    isDead ||
    settingsOpen ||
    mapOpen ||
    mapEditorOpen;

  // Modal mode: menus that take the whole window's mouse and keyboard focus.
  // Phone, radio and badge are widgets instead: they stay in the rect
  // hit-test so the player can keep looking around and clicking in the game.
  const isModalMode =
    isFullScreenModal ||
    pauseMenuOpen ||
    inventoryOpen ||
    policeHubOpen ||
    mdtOpen ||
    vehicleShopOpen ||
    devMenuOpen ||
    atmOpen;

  // Web-preview click-through: active ONLY during in-game mode when no modal menu is open (inert under Tauri)
  useMouseClickThrough(appState === 'IN_GAME' && !isModalMode);

  // Inform Tauri Rust hit-test engine whether we are in active gameplay or a modal menu.
  // Leaving modal mode hands keyboard focus back to the game.
  const wasModalRef = useRef(false);
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.setInGameMode) {
      api.setInGameMode(appState === 'IN_GAME' && !isModalMode);
    }
    if (isModalMode) {
      api?.focusWindow?.();
      window.focus();
    } else if (wasModalRef.current) {
      api?.restorePreviousFocus?.();
    }
    wasModalRef.current = isModalMode;
  }, [isModalMode, appState]);

  // ─── Coordinate Engine: Automatic Safe / Red Zone Detection ───
  useEffect(() => {
    if (appState !== 'IN_GAME') return;

    if (activeZone === 'safe') {
      notify({
        title: language === 'ar' ? 'منطقة آمنة' : 'Safe Zone',
        description: activeZoneDetails?.label || (language === 'ar' ? 'أنت الآن في منطقة آمنة ومحمية' : 'You are now inside a protected safe zone'),
        type: 'success',
      });
    } else if (activeZone === 'red') {
      notify({
        title: language === 'ar' ? 'تحذير: منطقة اشتباك' : 'Warning: Combat Zone',
        description: activeZoneDetails?.label || (language === 'ar' ? 'أنت الآن في منطقة اشتباك خطرة!' : 'You have entered a dangerous combat zone!'),
        type: 'error',
      });
    }
  }, [activeZone, activeZoneDetails, appState, language]);

  // ─── Coordinate Engine: Interactive Prompt ([E] at ATM / Dealer) ───
  const [nearbyPrompt, setNearbyPrompt] = useState<string | null>(null);

  useEffect(() => {
    if (appState === 'IN_GAME' && nearbyInteractive && !atmOpen && !vehicleShopOpen) {
      const promptText = language === 'ar'
        ? (nearbyInteractive.type === 'atm' ? 'استخدام الصراف الآلي' : nearbyInteractive.type === 'vehicleshop' ? 'معرض السيارات' : nearbyInteractive.label)
        : nearbyInteractive.label;
      setNearbyPrompt(`[E] - ${promptText}`);
    } else {
      setNearbyPrompt(null);
    }
  }, [appState, nearbyInteractive, atmOpen, vehicleShopOpen, language]);

  // Listen to Game Session Updates from Tauri Core (PlaceID Matching & Roblox Identity)
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.onGameSessionUpdate) {
      const unsubscribe = api.onGameSessionUpdate((session) => {
        const active = session.isTargetActive ?? session.isInGame ?? Boolean(session.placeId);
        setIsOverlayActive(Boolean(active));
        if (session.robloxId && session.robloxId !== robloxSession.robloxId) {
          setRobloxSession({ robloxId: session.robloxId, robloxUsername: session.robloxUsername });
          syncFromMongo(session.robloxId);
          if (api.db?.registerUser && session.robloxUsername) {
            api.db.registerUser(session.robloxId, session.robloxUsername);
          }
        }
        if (!session.isTargetActive) {
          setDevMenuOpen(false);
        }
      });
      return () => {
        unsubscribe();
      };
    }
  }, [robloxSession.robloxId, syncFromMongo]);

  // Secret Developer Hotkey Listener: Ctrl + Shift + D (DevMenuBar) and Ctrl + Shift + M (Map Editor)
  useEffect(() => {
    const handleSecretKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        if (e.key === 'D' || e.key === 'd') {
          e.preventDefault();
          setDevMenuOpen((prev) => !prev);
        } else if (e.key === 'M' || e.key === 'm') {
          e.preventDefault();
          setMapEditorOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', handleSecretKey);
    return () => window.removeEventListener('keydown', handleSecretKey);
  }, []);

  // Auto-close ATM or Dealership when walking away from interaction coordinates
  useEffect(() => {
    if (nearbyInteractive?.type !== 'atm') {
      setAtmOpen((open) => (open ? false : open));
    }
    if (nearbyInteractive?.type !== 'vehicleshop') {
      setVehicleShopOpen((open) => (open ? false : open));
    }
  }, [nearbyInteractive?.type]);

  // ─── ER:LC Server API KillLog Listener ───
  // Automated detection of player deaths via official ER:LC Server API KillLogs
  useEffect(() => {
    const unsubscribe = coordinateEngine.onKill((kill: ErlcKillLog) => {
      if (appState === 'IN_GAME') {
        setIsDead(true);
        const killer = kill.Killer ? kill.Killer.split(':')[0] : 'Unknown';
        notify({
          title: language === 'ar' ? 'إصابة قاتلة' : 'Fatal Injury',
          description: language === 'ar'
            ? `تمت تصفيتك بواسطة ${killer} وفقاً لسجلات ER:LC KillLogs`
            : `You were downed by ${killer} according to ER:LC KillLogs`,
          type: 'error',
        });
      }
    });
    return () => {
      unsubscribe();
    };
  }, [appState, language]);

  // ─── ER:LC Central Live Polling Engine ───
  // The renderer reads the local server proxy, which owns the API key, the
  // shared 4s cache and the 429 cooldown. Without a verified Roblox identity
  // there is nothing to match, so polling stays off instead of guessing.
  useEffect(() => {
    if (appState !== 'IN_GAME') return;

    const robloxId = robloxSession.robloxId;
    const robloxUsername = robloxSession.robloxUsername;
    if (!robloxId && !robloxUsername) return;

    // Immediate initial sync
    coordinateEngine.fetchErlcPlayerData(robloxId, robloxUsername);

    // Periodic query every 6.5 seconds (the server cache already de-duplicates)
    const interval = setInterval(() => {
      coordinateEngine.fetchErlcPlayerData(robloxId, robloxUsername);
    }, 6500);

    return () => clearInterval(interval);
  }, [appState, robloxSession.robloxId, robloxSession.robloxUsername]);

  // ─── Shared identity cookie for every embedded surface ───
  // The MDT, police hub, badge and death screen are same-origin iframes and
  // read this signed cookie server-side; they never trust the page itself.
  useEffect(() => {
    const robloxId = robloxSession.robloxId;
    const citizenId = appState === 'IN_GAME' ? character?.citizenId : '';

    if (!robloxId || !citizenId) {
      fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
      return;
    }

    fetch('/api/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        citizenId,
        robloxId,
        robloxUsername: robloxSession.robloxUsername || '',
      }),
    }).catch((err) => console.warn('[NightOS] Could not persist the shared session:', err));
  }, [appState, character?.citizenId, robloxSession.robloxId, robloxSession.robloxUsername]);

  // Listen for global hotkey:toggle events from Tauri Core with strict roleplay security
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.onHotkeyToggle) {
      const unsubscribe = api.onHotkeyToggle((system: string) => {
        // Settings must stay reachable before spawning: the player needs to
        // enter their Roblox identity manually when the log watcher cannot
        // discover it (Roblox not installed / logs disabled).
        if (system === 'settings') {
          setSettingsOpen((prev) => !prev);
          return;
        }

        if (appState !== 'IN_GAME') return;

        if (system === 'phone') {
          if (!hasItem('phone')) {
            notify({
              title: 'NightInventory',
              description: language === 'ar' ? 'لا تمتلك هاتف NightPhone في حقيبتك!' : 'You do not have a NightPhone in your inventory!',
              type: 'error',
            });
            return;
          }
          setPhoneOpen((prev) => !prev);
        } else if (system === 'radio') {
          if (!hasItem('radio')) {
            notify({
              title: 'NightInventory',
              description: language === 'ar' ? 'لا تمتلك جهاز NightRadio في حقيبتك!' : 'You do not have a NightRadio in your inventory!',
              type: 'error',
            });
            return;
          }
          setRadioOpen((prev) => !prev);
        } else if (system === 'policeHub') {
          if (!isPolice()) {
            notify({
              title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
              description: language === 'ar' ? 'نظام NightPoliceHub مصرح لقوات الشرطة فقط!' : 'NightPoliceHub is restricted to police officers only!',
              type: 'error',
            });
            return;
          }
          setPoliceHubOpen((prev) => !prev);
        } else if (system === 'mdt') {
          if (!isPolice()) {
            notify({
              title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
              description: language === 'ar' ? 'حاسوب العمليات (NightMDT) مصرح لقوات الشرطة فقط!' : 'NightMDT Terminal is restricted to police officers only!',
              type: 'error',
            });
            return;
          }
          setMdtOpen((prev) => !prev);
        } else if (system === 'inventory') {
          setInventoryOpen((prev) => !prev);
        } else if (system === 'map') {
          setMapOpen((prev) => !prev);
        } else if (system === 'interact') {
          if (nearbyInteractive?.type === 'atm') {
            setAtmOpen((prev) => !prev);
          } else if (nearbyInteractive?.type === 'vehicleshop') {
            setVehicleShopOpen((prev) => !prev);
          }
        } else if (system === 'devMenu') {
          setDevMenuOpen((prev) => !prev);
        } else if (system === 'closeActive' || system === 'closeAll') {
          setPhoneOpen(false);
          setAtmOpen(false);
          setInventoryOpen(false);
          setRadioOpen(false);
          setPoliceHubOpen(false);
          setMdtOpen(false);
          setBadgeOpen(false);
          setVehicleShopOpen(false);
          setMapOpen(false);
          setSettingsOpen(false);
          setPauseMenuOpen(false);
        }
      });
      return () => {
        unsubscribe();
      };
    }
  }, [appState, hasItem, isPolice, nearbyInteractive, language]);

  // In-app keyboard shortcuts with strict inventory & team enforcement
  useOverlayKeybinds({
    appState,
    hasItem,
    isPolice,
    nearbyInteractive,
    setAtmOpen,
    setPhoneOpen,
    setInventoryOpen,
    setRadioOpen,
    setPoliceHubOpen,
    setMdtOpen,
    setBadgeOpen,
    setVehicleShopOpen,
    setMapOpen,
    setSettingsOpen,
    setPauseMenuOpen,
  });

  const saveBaselineFromGate = async (draft: AvatarDraft): Promise<void> => {
    const robloxId = robloxSession.robloxId;
    const citizenId = character?.citizenId;
    if (!robloxId || !citizenId) return;

    setBaselineSetupBusy(true);
    setBaselineSetupError(null);
    try {
      await activateAvatarSession({
        citizenId,
        robloxId,
        robloxUsername: robloxSession.robloxUsername || '',
      });
      await avatarApi.createBaseline({
        citizenId,
        userId: robloxId,
        draft,
        characterName: character?.name,
      });
      setBaselineSetupOpen(false);
      if (enterAfterGateRef.current) {
        enterAfterGateRef.current = false;
        setAppState('IN_GAME');
      }
    } catch (err) {
      if (err instanceof AvatarApiError && err.code === 'baseline_exists') {
        // Another window created it first. Re-verify instead of overwriting.
        setBaselineSetupOpen(false);
        void verifyAvatarGate(citizenId, robloxId);
        return;
      }
      setBaselineSetupError(avatarErrorMessage(err));
    } finally {
      setBaselineSetupBusy(false);
    }
  };

  // ─── Silent Standby Mode ──────────────────────────────────────────────────
  // Nothing is rendered on screen (no loading, no auth, no character selection, no HUD)
  // until the Roblox ER:LC Place ID is detected by the log watcher,
  // or until the user triggers "Force Overlay" from the System Tray or dev menu.
  if (!isAwake) {
    return null;
  }

  return (
    <div
      className={`w-screen h-screen overflow-hidden text-white font-sans relative ${
        appState === 'IN_GAME' && !isModalMode
          ? 'bg-transparent pointer-events-none'
          : (isFullScreenModal ? 'bg-[#05070a] pointer-events-auto' : 'bg-transparent pointer-events-auto')
      }`}
    >
      {/* Modern shadcn Sonner Toast Notifications (Glassmorphic & Global) */}
      <Toaster position="top-right" richColors theme="dark" closeButton />
      {isFullScreenModal && (
        <div className="fixed inset-0 bg-[#05070a]/90 backdrop-blur-md z-[500]" />
      )}

      {/* rw_zones Real-time Overlay (Safe Area & Danger Area) */}
      {appState === 'IN_GAME' && <ZoneOverlay currentZone={currentZone} />}

      {/* Persistent Player Profile HUD */}
      {appState === 'IN_GAME' && (
        <NightHUD
          character={character}
          isTalking={voice.isTalking}
          isRadioActive={voice.isRadioActive}
          voiceRange={voice.voiceRange}
          onCycleVoiceRange={voice.cycleVoiceRange}
          onOpenBadge={() => {
            if (!isPolice()) {
              notify({
                title: language === 'ar' ? 'تصريح أمني' : 'Access Denied',
                description: language === 'ar' ? 'شارة الشرطة مخصصة لأفراد جهاز الشرطة فقط!' : 'Police badge is reserved for police officers only!',
                type: 'error',
              });
              return;
            }
            if (!hasItem('police_badge') && !hasItem('id_card')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك شارة الشرطة في حقيبتك!' : 'You do not have a police badge in your inventory!',
                type: 'error',
              });
              return;
            }
            setBadgeOpen((prev) => !prev);
          }}
          onOpenMap={() => setMapOpen((prev) => !prev)}
        />
      )}

      {/* Dynamic Island Heads-Up Notifications (Works even when phone is closed) */}
      <DynamicIslandNotification onOpenPhone={() => setPhoneOpen(true)} />

      {/* Interactive Point Prompt ([E] at ATM / Vehicle Shop) */}
      <AnimatePresence>
        {nearbyPrompt && (
          <div className="fixed right-6 top-1/2 -translate-y-1/2 z-40 pointer-events-auto">
            <motion.div
              initial={{ opacity: 0, x: 20, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 20, scale: 0.95 }}
              transition={{ duration: 0.18 }}
              onClick={() => {
                if (!nearbyInteractive) return;
                if (nearbyInteractive.type === 'atm' && !atmOpen) setAtmOpen(true);
                else if (nearbyInteractive.type === 'vehicleshop' && !vehicleShopOpen) setVehicleShopOpen(true);
              }}
              className="bg-[#0d0f14]/95 backdrop-blur-xl border border-[#27272a] shadow-2xl text-white px-4 py-2.5 rounded-xl flex items-center gap-3 cursor-pointer select-none hover:border-primary/50 transition-colors"
            >
              <div className="size-7 rounded-lg bg-primary/15 text-primary flex items-center justify-center">
                <Sparkles className="size-4" />
              </div>
              <span className="text-xs font-semibold tracking-wide">{nearbyPrompt}</span>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 24-Slot Drag-and-Drop Item Inventory */}
      {appState === 'IN_GAME' && (
        <NightInventory
          isOpen={inventoryOpen}
          onClose={() => setInventoryOpen(false)}
          onOpenPhone={() => {
            if (!hasItem('phone')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك هاتف في حقيبتك!' : 'You do not have a phone in your inventory!',
                type: 'error',
              });
              return;
            }
            setPhoneOpen(true);
          }}
          onOpenRadio={() => {
            if (!hasItem('radio')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك جهاز راديو في حقيبتك!' : 'You do not have a radio in your inventory!',
                type: 'error',
              });
              return;
            }
            setRadioOpen(true);
          }}
          onOpenBadge={() => {
            if (!isPolice()) {
              notify({
                title: language === 'ar' ? 'تصريح أمني' : 'Access Denied',
                description: language === 'ar' ? 'شارة الشرطة مخصصة لأفراد جهاز الشرطة فقط!' : 'Police badge is reserved for police officers only!',
                type: 'error',
              });
              return;
            }
            if (!hasItem('police_badge') && !hasItem('id_card')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك شارة الشرطة في حقيبتك!' : 'You do not have a police badge in your inventory!',
                type: 'error',
              });
              return;
            }
            setBadgeOpen(true);
          }}
        />
      )}

      {/* Official Night Phone OS Embed */}
      {appState === 'IN_GAME' && (
        <NightPhone
          isOpen={phoneOpen}
          onClose={() => setPhoneOpen(false)}
          character={character}
          onStartCall={voice.startPhoneCall}
          onEndCall={voice.endPhoneCall}
          onValetRequest={(plate) => {
            const res = withdrawMoney(250);
            if (!res.success) {
              notify({ title: 'Valet Service', description: 'Insufficient funds for $250 valet fee', type: 'error' });
              return { success: false, error: 'insufficient_funds' };
            }
            setVehicleState(plate, 'out');
            notify({ title: 'Valet Service', description: `Vehicle [${plate}] dispatched to your location ($250 fee paid).`, type: 'success' });
            return { success: true };
          }}
          onTransaction={(type, amount, target) => {
            if (type === 'withdraw') {
              const res = withdrawMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من البنك` : `Withdrew $${amount.toLocaleString()} from Bank`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'سحب نقدي' : 'Cash Withdrawal',
                  subtitle: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من حسابك بنجاح` : `Withdrew $${amount.toLocaleString()} from account`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية السحب' : 'Withdrawal failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'deposit') {
              const res = depositMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في البنك` : `Deposited $${amount.toLocaleString()} to Bank`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'إيداع بنكي' : 'Bank Deposit',
                  subtitle: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في حسابك البنكي` : `Deposited $${amount.toLocaleString()} to bank account`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية الإيداع' : 'Deposit failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'transfer' && target) {
              const res = transferMoney(amount, target);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${target}` : `Transferred $${amount.toLocaleString()} to Citizen #${target}`,
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'حوالة بنكية صادرة' : 'Outgoing Wire Transfer',
                  subtitle: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${target}` : `Transferred $${amount.toLocaleString()} to Citizen #${target}`,
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || (language === 'ar' ? 'فشلت عملية التحويل' : 'Transfer failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            }
            return { success: false, error: 'unknown_type' };
          }}
          onPayFine={(fineId) => {
            const res = payFine(fineId);
            if (res.success && res.fine) {
              soundManager.cash();
              notify({
                title: language === 'ar' ? 'سداد مخالفة' : 'Citation Paid',
                description: language === 'ar'
                  ? `تم سداد المخالفة بنجاح: "${res.fine.reason}" بقيمة $${res.fine.amount.toLocaleString()}`
                  : `Successfully paid citation: "${res.fine.reason}" for $${res.fine.amount.toLocaleString()}`,
                type: 'success',
              });
              dispatchPhoneNotification({
                app: 'banking',
                title: language === 'ar' ? 'سداد فاتورة' : 'Invoice Paid',
                subtitle: language === 'ar'
                  ? `تم خصم $${res.fine.amount.toLocaleString()} لسداد المخالفة`
                  : `Deducted $${res.fine.amount.toLocaleString()} for citation payment`,
              });
              return { success: true };
            } else {
              notify({
                title: language === 'ar' ? 'خطأ في السداد' : 'Payment Failed',
                description: res.error || (language === 'ar' ? 'فشل سداد المخالفة' : 'Could not pay citation'),
                type: 'error',
              });
              return { success: false, error: res.error };
            }
          }}
        />
      )}

      {/* Tactical LiveKit Radio (F9) */}
      {appState === 'IN_GAME' && (
        <NightRadio
          isOpen={radioOpen}
          onClose={() => setRadioOpen(false)}
          pttActive={voice.isRadioPttActive}
        />
      )}

      {/* Police Department Hub & Roster (F10) */}
      {appState === 'IN_GAME' && (
        <NightPoliceHub
          isOpen={policeHubOpen}
          onClose={() => setPoliceHubOpen(false)}
        />
      )}

      {/* Mobile Data Terminal (F11) */}
      {appState === 'IN_GAME' && (
        <NightMDT
          isOpen={mdtOpen}
          onClose={() => setMdtOpen(false)}
          onIssueFine={(data) => {
            const res = issueFine(data);
            if (res.success && res.fine) {
              soundManager.dispatchChime();
              notify({
                title: 'MDT • Citation Issued',
                description: `Citation #${res.fine.id.slice(-4)} issued to Citizen #${data.citizenId} for $${data.amount.toLocaleString()}`,
                type: 'success',
              });
              if (character.citizenId === data.citizenId) {
                dispatchPhoneNotification({
                  app: 'banking',
                  title: language === 'ar' ? 'مخالفة مرورية جديدة' : 'New Citation Issued',
                  subtitle: `${data.reason} - $${data.amount.toLocaleString()}`,
                });
              }
            }
          }}
        />
      )}

      {/* Incapacitation / Medical Emergency Overlay (Mandatory 5:00 Min) */}
      {isDead && (
        <NightDeath
          isOpen={isDead}
          playerId={playerId}
          onEvent={(event) => {
            if (event === 'callEmergency') {
              notify({
                title: language === 'ar' ? 'خدمات الطوارئ' : 'Emergency Services (911)',
                description: language === 'ar' ? 'تم إرسال نداء استغاثة 911 إلى فرق الإسعاف مع إحداثيات موقعك!' : 'Emergency 911 beacon dispatched with your coordinates!',
                type: 'inform',
              });
            } else if (event === 'faceDeath' || event === 'timeExpired') {
              coordinateEngine.resetKillWatermark();
              setIsDead(false);
              notify({
                title: language === 'ar' ? 'المستشفى المركزي' : 'Central Medical Center',
                description: language === 'ar' ? 'تم إنعاشك ونقلك إلى المركز الطبي.' : 'You have been revived and transferred to the Medical Center.',
                type: 'success',
              });
            }
          }}
        />
      )}

      {/* Official Identity / Police Badge Overlay */}
      {character && (
        <NightBadge
          isOpen={badgeOpen}
          character={character}
          isPolice={isPolice()}
          onClose={() => setBadgeOpen(false)}
        />
      )}

      {/* Banking ATM Modal (vrp_Jsfour-atm-master) - Coordinate Restricted */}
      <AnimatePresence>
        {atmOpen && (
          <NightATM
            key="atm-modal"
            balance={character?.bank ?? 0}
            cash={character?.cash ?? 0}
            characterName={character?.name ?? 'Citizen'}
            citizenId={character?.citizenId ?? '000'}
            iban={character?.iban}
            pin={character?.pin || '1234'}
            onClose={() => setAtmOpen(false)}
            onPinChange={(newPin) => {
              updatePin(newPin);
              notify({
                title: 'NightATM',
                description: language === 'ar' ? `تم حفظ وتحديث الرقم السري للبطاقة بنجاح (${newPin})` : `Card PIN updated successfully (${newPin})`,
                type: 'success',
              });
            }}
            onTransaction={(type, amount, targetId) => {
              if (type === 'withdraw') {
                const res = withdrawMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم سحب $${amount.toLocaleString()} بنجاح` : `Withdrew $${amount.toLocaleString()} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'سحب نقدي من الصراف' : 'ATM Cash Withdrawal',
                    subtitle: language === 'ar' ? `تم سحب $${amount.toLocaleString()} من بطاقة الصراف الآلي` : `Withdrew $${amount.toLocaleString()} from ATM card`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية السحب' : 'Withdrawal failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'deposit') {
                const res = depositMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} بنجاح` : `Deposited $${amount.toLocaleString()} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'إيداع صراف آلي' : 'ATM Bank Deposit',
                    subtitle: language === 'ar' ? `تم إيداع $${amount.toLocaleString()} في حسابك البنكي` : `Deposited $${amount.toLocaleString()} to your bank account`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية الإيداع' : 'Deposit failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'transfer') {
                if (!targetId) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? 'يرجى إدخال رقم آيبان أو هوية صحيحة للمستلم' : 'Please enter a valid recipient IBAN or Citizen ID',
                    type: 'error',
                  });
                  return;
                }
                const res = transferMoney(amount, targetId);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى المواطن #${targetId} بنجاح` : `Transferred $${amount.toLocaleString()} to citizen #${targetId} successfully`,
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: language === 'ar' ? 'حوالة مصرفية صادرة' : 'Outgoing ATM Wire',
                    subtitle: language === 'ar' ? `تم تحويل $${amount.toLocaleString()} إلى الحساب #${targetId}` : `Transferred $${amount.toLocaleString()} to account #${targetId}`,
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || (language === 'ar' ? 'فشلت عملية التحويل البنكي' : 'Wire transfer failed'),
                    type: 'error',
                  });
                }
              }
            }}
          />
        )}
      </AnimatePresence>

      {/* Vehicle Dealership (stg_vehicleshop) - Coordinate Restricted */}
      <NightDealership
        isOpen={vehicleShopOpen}
        onClose={() => setVehicleShopOpen(false)}
        onBuy={(data) => {
          const res = purchaseVehicle({
            model: data.vehicle,
            label: data.vehicle.toUpperCase(),
            price: Number(data.price) || 0,
            paymentType: data.type === 'cash' ? 'cash' : 'bank',
          });

          if (res.success && res.vehicle) {
            notify({
              title: 'NightDealership',
              description: language === 'ar'
                ? `تم شراء ${res.vehicle.label} بنجاح! رقم اللوحة: ${res.vehicle.plate}`
                : `Purchased ${res.vehicle.label}! Plate: ${res.vehicle.plate}`,
              type: 'success',
            });
          } else {
            notify({
              title: 'NightDealership',
              description: res.error || (language === 'ar' ? 'تم رفض العملية' : 'Transaction rejected'),
              type: 'error',
            });
          }
        }}
      />

      {/* Liberty County Map (ER:LC Tools) */}
      <NightMap
        isOpen={mapOpen}
        onClose={() => setMapOpen(false)}
        character={character}
      />

      {/* 3D Diegetic Pause Menu (FiveM Style Bento Overlay) */}
      <NightPauseMenu
        isOpen={pauseMenuOpen}
        onClose={() => setPauseMenuOpen(false)}
        character={character}
        onOpenSettings={() => {
          setPauseMenuOpen(false);
          setSettingsOpen(true);
        }}
        onOpenMap={() => {
          setPauseMenuOpen(false);
          setMapOpen(true);
        }}
        onOpenHUD={() => {
          setPauseMenuOpen(false);
          setSettingsOpen(true);
        }}
        onQuitGame={() => {
          setPauseMenuOpen(false);
          setAppState('SELECT_CHARACTER');
        }}
      />

      {/* Settings & Keybinds Modal (Escape Triggered) */}
      <NightSettings
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        robloxSession={robloxSession}
        character={character}
        onLogout={() => {
          void handleLogout();
        }}
      />

      {/* Pre-game settings: identity, keybinds and voice must be reachable
          before spawning so the player can fix a missing Roblox identity. */}
      {(appState === 'SELECT_CHARACTER' || appState === 'CREATE_CHARACTER') && (
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="fixed top-4 right-4 z-[9995] pointer-events-auto flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b0e14]/90 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
          title="Settings (Escape)"
        >
          <Settings className="size-4" />
          <span>Settings</span>
        </button>
      )}

      {/* Primary State Router: Fullscreen Sequence (Loading -> Sign-In -> 2-Persona Screen -> Enter City) */}
      <AnimatePresence mode="sync">
        {appState === 'LOADING' && (
          <NightLoadingScreen
            key="loading"
            onReady={handleLoadingReady}
          />
        )}

        {appState === 'SIGN_IN' && (
          <NightAuth
            key="auth"
            onAuthenticated={handleAuthSuccess}
          />
        )}

        {(appState === 'SELECT_CHARACTER' || appState === 'CREATE_CHARACTER') && (
          <NightCharacters
            key="charcreator"
            characters={characters}
            selectedCharIndex={selectedCharIndex}
            robloxSession={robloxSession}
            onSelectCharacter={selectCharacter}
            onDeleteCharacter={deleteCharacter}
            onFinish={handleFinishCharacter}
            onPlay={handleEnterTown}
          />
        )}

        {appState === 'IN_GAME' && (
          <InGameScreen
            key="ingame"
            onBack={() => {
              // Disallowed by user rule during active gameplay session
            }}
            currentZone={currentZone}
            nearATM={nearbyInteractive?.type === 'atm'}
            onToggleATM={() => {
              if (nearbyInteractive?.type === 'atm') setAtmOpen((prev) => !prev);
            }}
            onOpenATM={() => {
              if (nearbyInteractive?.type === 'atm') setAtmOpen(true);
            }}
            phoneOpen={phoneOpen}
            onTogglePhone={() => {
              if (hasItem('phone')) setPhoneOpen((prev) => !prev);
            }}
            inventoryOpen={inventoryOpen}
            onToggleInventory={() => setInventoryOpen((prev) => !prev)}
            radioOpen={radioOpen}
            onToggleRadio={() => {
              if (hasItem('radio')) setRadioOpen((prev) => !prev);
            }}
            policeHubOpen={policeHubOpen}
            onTogglePoliceHub={() => {
              if (isPolice()) setPoliceHubOpen((prev) => !prev);
            }}
            mdtOpen={mdtOpen}
            onToggleMDT={() => {
              if (isPolice()) setMdtOpen((prev) => !prev);
            }}
            badgeOpen={badgeOpen}
            onToggleBadge={() => {
              if (hasItem('police_badge') || hasItem('id_card')) {
                setBadgeOpen((prev) => !prev);
              }
            }}
            onToggleDead={() => {
              if (isDead) {
                coordinateEngine.resetKillWatermark();
                setIsDead(false);
              } else {
                coordinateEngine.simulateKill('Officer_Jane:654321');
              }
            }}
            onHoverPanel={setInGamePanelHovered}
          />
        )}
      </AnimatePresence>

      {/* Dev & Quick Action Bar (GPS Teleporter, Team Switcher & Bag Sandbox) - Gated by secret key Ctrl+Shift+D */}
      {appState === 'IN_GAME' && devMenuOpen && (
        <DevMenuBar
          onClose={() => setDevMenuOpen(false)}
          onToggleATM={() => {
            setAtmOpen((prev) => !prev);
          }}
          onToggleDealership={() => {
            setVehicleShopOpen((prev) => !prev);
          }}
          onTogglePhone={() => {
            if (!hasItem('phone')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك هاتف NightPhone في حقيبتك!' : 'You do not have a NightPhone in your inventory!',
                type: 'error',
              });
              return;
            }
            setPhoneOpen((prev) => !prev);
          }}
          onToggleInventory={() => setInventoryOpen((prev) => !prev)}
          onToggleBadge={() => {
            if (!isPolice()) {
              notify({
                title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                description: language === 'ar' ? 'شارة NightBadge مخصصة لقوات الشرطة فقط!' : 'NightBadge is restricted to police officers only!',
                type: 'error',
              });
              return;
            }
            if (!hasItem('police_badge') && !hasItem('id_card')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك شارة NightBadge في حقيبتك!' : 'You do not have a NightBadge in your inventory!',
                type: 'error',
              });
              return;
            }
            setBadgeOpen((prev) => !prev);
          }}
          onToggleRadio={() => {
            if (!hasItem('radio')) {
              notify({
                title: 'NightInventory',
                description: language === 'ar' ? 'لا تمتلك جهاز NightRadio في حقيبتك!' : 'You do not have a NightRadio in your inventory!',
                type: 'error',
              });
              return;
            }
            setRadioOpen((prev) => !prev);
          }}
          onTogglePoliceHub={() => {
            if (!isPolice()) {
              notify({
                title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                description: language === 'ar' ? 'نظام NightPoliceHub مصرح لقوات الشرطة فقط!' : 'NightPoliceHub is restricted to police officers only!',
                type: 'error',
              });
              return;
            }
            setPoliceHubOpen((prev) => !prev);
          }}
          onToggleMDT={() => {
            if (!isPolice()) {
              notify({
                title: language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied',
                description: language === 'ar' ? 'حاسوب العمليات (NightMDT) مصرح لقوات الشرطة فقط!' : 'NightMDT Terminal is restricted to police officers only!',
                type: 'error',
              });
              return;
            }
            setMdtOpen((prev) => !prev);
          }}
          onToggleDeath={() => {
            if (isDead) {
              coordinateEngine.resetKillWatermark();
              setIsDead(false);
            } else {
              coordinateEngine.simulateKill('Suspect_99:77102');
            }
          }}
          onToggleMap={() => setMapOpen((prev) => !prev)}
          onToggleSettings={() => setSettingsOpen((prev) => !prev)}
          onTogglePauseMenu={() => setPauseMenuOpen((prev) => !prev)}
          onToggleMapEditor={() => setMapEditorOpen((prev) => !prev)}
        />
      )}

      {/* Admin / Dev Map & Region Editor (draw polygons, safe/red zones, ATMs, Dealerships) */}
      <NightMapEditor
        isOpen={mapEditorOpen}
        onClose={() => setMapEditorOpen(false)}
      />

      {/* Avatar entry gate: verifying overlay */}
      {avatarGateBusy && (
        <div className="fixed inset-0 z-[10003] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm pointer-events-auto">
          <div className="flex items-center gap-3 rounded-xl border border-white/[0.1] bg-[#0b0e14] px-4 py-3 shadow-2xl">
            <Loader2 className="size-5 animate-spin text-primary" />
            <div>
              <div className="text-xs font-bold text-white">Verifying avatar identity</div>
              <div className="mt-0.5 text-[10px] font-mono text-zinc-500">
                Comparing locked fields with the approved baseline…
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Avatar entry gate: no baseline yet (legacy character) */}
      {baselineSetupOpen && character && (
        <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm pointer-events-auto">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0e14] shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-primary" />
                <div>
                  <h2 className="text-sm font-bold text-white">Set Up Avatar Identity Lock</h2>
                  <p className="text-[10px] text-zinc-500">
                    {character.name} · Citizen #{character.citizenId} has no approved baseline yet.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBaselineSetupOpen(false);
                    setBaselineSetupError(null);
                    enterAfterGateRef.current = false;
                    setAppState('IN_GAME');
                  }}
                  className="rounded-md border border-primary/40 bg-primary/20 px-2.5 py-1 text-[10px] font-bold text-primary hover:bg-primary/30 transition-colors"
                >
                  {language === 'ar' ? 'الدخول المؤقت (تخطي الآن)' : 'Temporary Bypass (Skip)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBaselineSetupOpen(false);
                    setBaselineSetupError(null);
                    enterAfterGateRef.current = false;
                    setAppState('IN_GAME');
                  }}
                  className="rounded-md border border-white/[0.08] px-2 py-1 text-[10px] text-zinc-400 hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <AvatarSetupPanel
                userId={robloxSession.robloxId || ''}
                characterName={character.name}
                mode="create"
                busy={baselineSetupBusy}
                error={baselineSetupError}
                onConfirm={saveBaselineFromGate}
                onCancel={() => {
                  setBaselineSetupOpen(false);
                  setBaselineSetupError(null);
                  enterAfterGateRef.current = false;
                  setAppState('IN_GAME');
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Avatar entry gate: confirmed mismatches, warn/block/review */}
      <AvatarVerificationDialog
        result={avatarGateResult}
        busy={avatarGateBusy}
        onClose={() => {
          setAvatarGateResult(null);
          enterAfterGateRef.current = false;
        }}
        onContinue={() => {
          const mayEnter = enterAfterGateRef.current;
          setAvatarGateResult(null);
          enterAfterGateRef.current = false;
          if (mayEnter) setAppState('IN_GAME');
        }}
        onOpenProfile={() => {
          setAvatarGateResult(null);
          enterAfterGateRef.current = false;
          setSettingsOpen(true);
        }}
      />

      {/* Avatar entry gate: Unable to Verify (network/API failure) */}
      {avatarGateError && (
        <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm pointer-events-auto">
          <div className="w-full max-w-lg rounded-2xl border border-amber-500/25 bg-[#0b0e14] p-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2 text-amber-400">
                <ShieldAlert className="size-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white">Unable to Verify</h2>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  NightOS could not check the avatar identity baseline. No change is reported for
                  any field that could not be retrieved.
                </p>
                <div className="mt-2 rounded-md border border-white/[0.07] bg-black/30 px-2.5 py-2 font-mono text-[10px] leading-snug text-amber-200/90 break-words">
                  {avatarGateError}
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
                  An unverified field is never treated as a confirmed mismatch. You can retry,
                  inspect the profile settings, or continue with verification unavailable.
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAvatarGateError(null);
                  setSettingsOpen(true);
                }}
                className="rounded-md border border-white/[0.1] px-2.5 py-1.5 text-[10px] text-zinc-300 hover:text-white"
              >
                Open Profile Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setAvatarGateError(null);
                  setAppState('IN_GAME');
                }}
                className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
              >
                Continue Without Verification
              </button>
              <button
                type="button"
                onClick={() => {
                  setAvatarGateError(null);
                  if (character?.citizenId && robloxSession.robloxId) {
                    void verifyAvatarGate(character.citizenId, robloxSession.robloxId);
                  }
                }}
                className="rounded-md bg-primary px-2.5 py-1.5 text-[10px] font-bold text-black hover:bg-primary/90"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
