import { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { DragonverseEngine } from './game/engine';
import { MultiplayerClient, MultiplayerStatus } from './game/multiplayer';
import { GpuCapabilities } from './game/gpuProfiler';
import { GRAPHICS_PRESETS, createDefaultProfile, getDefaultGraphicsSettings, QUESTS, SHOP_ITEMS, computePowerLevel } from './game/data';
import {
  ActivePanel,
  BiomeId,
  CharacterProfile,
  ChatMessage,
  GamePhase,
  GraphicsQuality,
  GraphicsSettings,
  HudSnapshot,
  NetPlayerState,
  NpcDef,
  RoomSummary,
  SensitivitySettings,
  WeatherId,
} from './game/types';
import { sound } from './game/audio';
import {
  addFriend,
  FriendRecord,
  listFriends,
  loadCharacterFromCloud,
  removeFriend,
  saveCharacterToCloud,
  signInWithGoogle,
  signOutUser,
  submitReport,
  subscribeAuth,
  testConnection,
} from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TitleScreen } from './components/TitleScreen';
import { CharacterCreator } from './components/CharacterCreator';
import { GameHUD } from './components/GameHUD';
import { MenuPanels } from './components/MenuPanels';
import { MobileControls } from './components/MobileControls';

const STORAGE_KEY = 'dragonverse_profile_v1';
const SENSITIVITY_KEY = 'dragonverse_sensitivity_v1';

const DEFAULT_SENSITIVITY: SensitivitySettings = {
  mouseSensitivity: 1.0,
  verticalSensitivity: 1.0,
  cameraSmoothing: 0.72,
  cameraDistance: 8.4,
  invertY: false,
  lockOnStrength: 0.75,
  mobileJoystickSensitivity: 1.0,
  mobileTouchSensitivity: 1.0,
  cameraShake: true,
  showNameplates: true,
  instinctKey: 'KeyI',
  instinctRange: 160,
  instinctDuration: 7,
  masterVolume: 0.85,
  sfxVolume: 0.75,
  ambientVolume: 0.35,
  muted: false,
};

function loadLocalSensitivity(): SensitivitySettings {
  try {
    const raw = localStorage.getItem(SENSITIVITY_KEY);
    if (raw) {
      return { ...DEFAULT_SENSITIVITY, ...(JSON.parse(raw) as Partial<SensitivitySettings>) };
    }
  } catch {
    // ignore corrupt settings
  }
  return DEFAULT_SENSITIVITY;
}

function loadLocalProfile(): CharacterProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CharacterProfile;
      if (parsed && parsed.name && parsed.appearance && parsed.stats) {
        return { ...createDefaultProfile(parsed.species, parsed.name), ...parsed };
      }
    }
  } catch {
    // ignore corrupt save
  }
  return createDefaultProfile('earthborn', 'Kairo');
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<DragonverseEngine | null>(null);
  const mpRef = useRef<MultiplayerClient | null>(null);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [profile, setProfile] = useState<CharacterProfile>(() => loadLocalProfile());
  const profileRef = useRef<CharacterProfile>(profile);
  profileRef.current = profile;

  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [activeNpc, setActiveNpc] = useState<NpcDef | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Multiplayer & Chat state
  const [mpStatus, setMpStatus] = useState<MultiplayerStatus>('signed_out');
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpConnected, setMpConnected] = useState(false);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [onlineCount, setOnlineCount] = useState(0);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [currentRoom, setCurrentRoom] = useState<RoomSummary | null>(null);
  const [remotePlayers, setRemotePlayers] = useState<NetPlayerState[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [mutedIds, setMutedIds] = useState<string[]>([]);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const pendingRoomRef = useRef<string | null>(
    (() => {
      try {
        const params = new URLSearchParams(window.location.search);
        const code = (params.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        return code || null;
      } catch {
        return null;
      }
    })()
  );
  const verifiedNameRef = useRef<string | null>(null);

  // Settings
  const [graphics, setGraphics] = useState<GraphicsSettings>(() => getDefaultGraphicsSettings());
  const [quality, setQuality] = useState<GraphicsQuality>(() => getDefaultGraphicsSettings().preset);
  const [gpuCaps, setGpuCaps] = useState<GpuCapabilities | null>(null);
  const [sensitivity, setSensitivity] = useState(0.0042);
  const [sensitivitySettings, setSensitivitySettings] = useState<SensitivitySettings>(() => loadLocalSensitivity());
  const sensRef = useRef<SensitivitySettings>(sensitivitySettings);
  sensRef.current = sensitivitySettings;
  const [timeOfDay, setTimeOfDay] = useState(0.34);
  const [weatherOverride, setWeatherOverride] = useState<WeatherId | null>(null);
  const [sfxVolume, setSfxVolume] = useState(() => loadLocalSensitivity().sfxVolume);
  const [ambientVolume, setAmbientVolume] = useState(() => loadLocalSensitivity().ambientVolume);
  const [muted, setMuted] = useState(false);

  const saveProfileLocal = useCallback((p: CharacterProfile) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    } catch {
      // ignore quota errors
    }
  }, []);

  const handleQuestEvent = useCallback(
    (type: 'defeat_enemy' | 'defeat_boss' | 'transform', targetId?: string) => {
      setProfile((prev) => {
        let changed = false;
        const next = structuredClone(prev);
        for (const q of QUESTS) {
          const st = next.questStates[q.id];
          if (!st || st.status !== 'active') continue;
          if (q.objectiveType !== type) continue;
          if (q.targetId && q.targetId !== targetId) continue;
          if (st.progress < q.targetCount) {
            st.progress += 1;
            changed = true;
            if (st.progress >= q.targetCount) {
              engineRef.current?.showBanner('Quest Objective Ready!', `Open Character > Quests to claim ${q.title}`);
            }
          }
        }
        if (changed) {
          saveProfileLocal(next);
          return next;
        }
        return prev;
      });
    },
    [saveProfileLocal]
  );

  // Initialize Three.js engine & WebSocket multiplayer client once
  useEffect(() => {
    if (!mountRef.current) return;

    testConnection().catch(() => {});

    const mp = new MultiplayerClient({
      onStatusChange: (status, connected, errorMessage) => {
        setMpStatus(status);
        setMpConnected(connected);
        setMpError(errorMessage || null);
        engineRef.current?.setNetworkMeta({
          connected,
          playerId: connected ? mp.myId : null,
          ...(connected ? {} : { latencyMs: 0 }),
        });
        if (!connected && status === 'signed_out') {
          setMyPlayerId(null);
          setAccountName(null);
          setOnlineCount(0);
          setCurrentRoom(null);
          setRooms([]);
          setRemotePlayers([]);
          engineRef.current?.clearRemotePlayers();
        }
      },
      onWelcome: (id, accName, online, rList, globalHist) => {
        setMyPlayerId(id);
        setAccountName(accName);
        verifiedNameRef.current = accName;
        setOnlineCount(online);
        setRooms(rList);
        setMpError(null);
        setMessages((prev) => (prev.length ? prev : globalHist));
        engineRef.current?.setNetworkMeta({ playerId: id, connected: true });
        if (accName) {
          setProfile((prev) => {
            if (prev.name === accName) return prev;
            const synced = { ...prev, name: accName };
            engineRef.current?.updateProfile(synced, false);
            saveProfileLocal(synced);
            return synced;
          });
        }
      },
      onRoomJoined: (room, players, bossStates, chatHist, destructibleStates, craters, shenronState) => {
        setCurrentRoom(room);
        pendingRoomRef.current = room.code;
        setRooms((prev) => {
          const exists = prev.some((r) => r.code === room.code);
          if (exists) return prev.map((r) => (r.code === room.code ? room : r));
          return room.isPublic ? [...prev, room] : prev;
        });
        const others = players.filter((p) => p.id !== mp.myId);
        setRemotePlayers(others);
        engineRef.current?.setRemotePlayers(others);
        Object.entries(bossStates).forEach(([bossId, st]) => engineRef.current?.syncBossState(bossId, st));
        if (destructibleStates) {
          Object.entries(destructibleStates).forEach(([destId, st]) =>
            engineRef.current?.applyDestructibleState(destId, st, false)
          );
        }
        if (craters) {
          craters.forEach((cr) => engineRef.current?.applyEnvCrater(cr));
        }
        if (shenronState) {
          engineRef.current?.syncShenronState(shenronState);
        }
        setMessages((prev) => {
          const globals = prev.filter((m) => m.channel === 'global');
          return [...globals, ...chatHist].slice(-80);
        });
      },
      onRoomUpdated: (room) => {
        setCurrentRoom((prev) => (prev && prev.code === room.code ? room : prev));
        setRooms((prev) => prev.map((r) => (r.code === room.code ? room : r)));
      },
      onRoomList: (rList, online) => {
        setRooms(rList);
        setOnlineCount(online);
      },
      onPlayerJoined: (player) => {
        if (!player?.id || player.id === mp.myId) return;
        setRemotePlayers((prev) => [...prev.filter((p) => p.id !== player.id), player]);
        engineRef.current?.upsertRemotePlayer(player);
      },
      onPlayerLeft: (id) => {
        setRemotePlayers((prev) => prev.filter((p) => p.id !== id));
        engineRef.current?.removeRemotePlayer(id);
      },
      onPlayerState: (st) => {
        if (st.id === mp.myId) return;
        engineRef.current?.updateRemoteState(st);
      },
      onPlayerProfile: (id, p) => {
        if (id === mp.myId) {
          engineRef.current?.setNetworkMeta({ playerId: id });
          return;
        }
        setRemotePlayers((prev) => {
          const exists = prev.some((x) => x.id === id);
          if (!exists) return [...prev, p];
          return prev.map((x) => (x.id === id ? { ...x, ...p } : x));
        });
        engineRef.current?.upsertRemotePlayer(p);
      },
      onCombatEvent: (ev) => {
        if (ev.id === mp.myId) return;
        engineRef.current?.handleRemoteCombat(ev);
      },
      onRemoteBeam: (ev) => {
        if (ev.id === mp.myId) return;
        engineRef.current?.handleRemoteBeam(ev);
      },
      onDestructibleState: (id, state, attackerId) => {
        engineRef.current?.applyDestructibleState(id, state, attackerId !== mp.myId);
      },
      onEnvCrater: (ev) => {
        engineRef.current?.applyEnvCrater(ev);
      },
      onEnvRestore: () => {
        engineRef.current?.restoreEnvironment();
      },
      onInstinctState: (ev) => {
        engineRef.current?.applyInstinctState(ev);
      },
      onLatency: (ms) => {
        engineRef.current?.setNetworkMeta({ latencyMs: ms });
      },
      onBossState: (bossId, st) => {
        engineRef.current?.syncBossState(bossId, st);
      },
      onShenronState: (st, summonedBy) => {
        engineRef.current?.syncShenronState(st, summonedBy);
      },
      onShenronAttack: (ev) => {
        engineRef.current?.handleRemoteShenronAttack(ev);
      },
      onBossDefeated: (bossId, killerName) => {
        engineRef.current?.showBanner('World Boss Vanquished!', `${killerName} felled ${bossId.replace('boss_', '').replace('_', ' ')}`);
      },
      onChatMessage: (msg) => {
        setMessages((prev) => [...prev.slice(-90), msg]);
      },
      onError: (message) => {
        engineRef.current?.showBanner('Realm Notice', message);
      },
    });
    mpRef.current = mp;

    let engine: DragonverseEngine | null = null;
    try {
      engine = new DragonverseEngine(mountRef.current, profileRef.current, {
        onHudUpdate: (h) => setHud(h),
        onProfileChange: (nextP) => {
          setProfile(structuredClone(nextP));
          saveProfileLocal(nextP);
        },
        onNpcInteract: (npc) => {
          setActiveNpc(npc);
          setActivePanel('npc');
        },
        onSendNetState: (state) => {
          mp.sendState(state);
        },
        onSendCombat: (ev) => {
          mp.sendCombat(ev);
        },
        onSendBossHit: (bossId, damage) => {
          mp.sendBossHit(bossId, damage);
        },
        onSendShenronSummon: (ax, ay, az) => {
          mp.sendShenronSummon(ax, ay, az);
        },
        onSendShenronAttack: (payload) => {
          mp.sendShenronAttack(payload);
        },
        onSendDestructibleHit: (id, damage, maxHp, impactDir, strength, material) => {
          mp.sendDestructibleHit(id, damage, maxHp, impactDir, strength, material);
        },
        onSendCrater: (x, z, radius, depth, color, stage, material) => {
          mp.sendCrater(x, z, radius, depth, color, stage, material);
        },
        onSendBeamStart: (origin, direction, color, power) => {
          mp.sendBeamStart(origin, direction, color, power);
        },
        onSendBeamUpdate: (origin, direction, hitPoint, power) => {
          mp.sendBeamUpdate(origin, direction, hitPoint, power);
        },
        onSendBeamStop: () => {
          mp.sendBeamStop();
        },
        onSendInstinctActivate: (rangeMeters) => {
          mp.sendInstinctActivate(rangeMeters);
        },
        onSendComboEvent: (stage, rating) => {
          mp.sendComboEvent(stage, rating);
        },
        onQuestEvent: (type, targetId) => handleQuestEvent(type, targetId),
        onBanner: () => {},
        onGpuDetected: (gpu) => {
          setGpuCaps(gpu);
          if (gpu.isLegacyGpu && !gpu.isSoftwareGl) {
            setQuality(gpu.recommendedPreset);
            setGraphics((prev) => ({
              ...GRAPHICS_PRESETS[gpu.recommendedPreset],
              showCrosshair: prev.showCrosshair,
              showPerfMonitor: prev.showPerfMonitor,
            }));
          }
        },
        onPerfToggle: (enabled) => {
          setGraphics((prev) => ({ ...prev, showPerfMonitor: enabled }));
        },
        onContextLost: (lost) => {
          setContextLost(lost);
        },
      });
      engine.setSensitivitySettings(sensRef.current);
      engineRef.current = engine;
    } catch (err) {
      console.error('DRAGONVERSE init error:', err);
      setEngineError(
        err instanceof Error
          ? err.message
          : 'WebGL graphics could not start in this tab. Try closing other 3D tabs and reloading.'
      );
    }

    return () => {
      engine?.dispose();
      engineRef.current = null;
      mp.disconnect();
      mpRef.current = null;
    };
  }, [handleQuestEvent, saveProfileLocal]);

  // Firebase Auth subscription — online multiplayer connects ONLY after real Google sign-in
  useEffect(() => {
    const unsub = subscribeAuth(async (u) => {
      setUser(u);
      if (u) {
        const verifiedName = (u.displayName || u.email?.split('@')[0] || '').trim();
        verifiedNameRef.current = verifiedName || null;
        if (verifiedName) {
          setAccountName(verifiedName);
          setProfile((prev) => {
            if (prev.name === verifiedName) return prev;
            const synced = { ...prev, name: verifiedName };
            engineRef.current?.updateProfile(synced, false);
            saveProfileLocal(synced);
            return synced;
          });
        }

        // Connect WebSocket with real verified Firebase ID token
        mpRef.current?.connect((forceRefresh) => u.getIdToken(forceRefresh), {
          initialRoomCode: pendingRoomRef.current,
          profile: {
            species: profileRef.current.species,
            level: profileRef.current.level,
            appearance: profileRef.current.appearance as unknown as Record<string, unknown>,
          },
        });

        try {
          const cloud = await loadCharacterFromCloud(u.uid);
          if (cloud) {
            setProfile((prev) => {
              const merged: CharacterProfile = {
                ...prev,
                ...cloud,
                name: verifiedName || cloud.name || prev.name,
                powerLevel: computePowerLevel({ ...prev, ...cloud } as CharacterProfile),
              };
              engineRef.current?.updateProfile(merged, true);
              saveProfileLocal(merged);
              mpRef.current?.sendProfile({
                species: merged.species,
                level: merged.level,
                appearance: merged.appearance as unknown as Record<string, unknown>,
              });
              return merged;
            });
          }
          const fList = await listFriends(u.uid);
          setFriends(fList);
        } catch {
          // Safe fallback if Firestore rules/network delay
        }
      } else {
        verifiedNameRef.current = null;
        setFriends([]);
        setAccountName(null);
        setMyPlayerId(null);
        setCurrentRoom(null);
        setRooms([]);
        setRemotePlayers([]);
        setOnlineCount(0);
        setMessages([]);
        engineRef.current?.clearRemotePlayers();
        mpRef.current?.disconnect();
      }
    });
    return () => unsub();
  }, [saveProfileLocal]);

  // Sync engine phase & input blocking
  useEffect(() => {
    engineRef.current?.setPhase(phase);
  }, [phase]);

  useEffect(() => {
    engineRef.current?.setInputBlocked(Boolean(activePanel));
  }, [activePanel]);

  // Keyboard shortcuts for panels
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== 'playing') return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.code === 'Escape') {
        setActivePanel(null);
        return;
      }
      if (activePanel || isTyping) return;

      if (e.code === 'Tab') {
        e.preventDefault();
        setActivePanel('character');
      } else if (e.code === 'KeyM') {
        setActivePanel('map');
      } else if (e.code === 'Enter' || e.key === '/') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        setActivePanel('chat');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, activePanel]);

  const handleUpdateProfile = (next: CharacterProfile, rebuildMesh = false) => {
    const lockedName = verifiedNameRef.current || accountName;
    const finalProfile: CharacterProfile = lockedName ? { ...next, name: lockedName } : next;
    setProfile(finalProfile);
    saveProfileLocal(finalProfile);
    engineRef.current?.updateProfile(finalProfile, rebuildMesh);
    mpRef.current?.sendProfile({
      species: finalProfile.species,
      level: finalProfile.level,
      appearance: finalProfile.appearance as unknown as Record<string, unknown>,
    });
  };

  const handleSaveCloud = async () => {
    saveProfileLocal(profile);
    if (user) {
      try {
        await saveCharacterToCloud(user.uid, profile);
        engineRef.current?.showBanner('Saved to Cloud', 'Character progress synced with Firestore');
      } catch {
        engineRef.current?.showBanner('Saved Locally', 'Cloud sync unavailable right now');
      }
    } else {
      engineRef.current?.showBanner('Saved Locally', 'Sign in with Google for cloud backup');
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch {
      engineRef.current?.showBanner('Sign-In Cancelled', 'Playing in local warrior mode');
    }
  };

  const handleBuyItem = (itemId: string) => {
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item || profile.currency < item.price) return;
    const next = structuredClone(profile);
    next.currency -= item.price;
    if (item.category === 'consumable') {
      next.inventory[item.id] = (next.inventory[item.id] || 0) + 1;
    } else {
      if (item.effect.strBonus) next.stats.strength += item.effect.strBonus;
      if (item.effect.defBonus) next.stats.defense += item.effect.defBonus;
      if (item.effect.aetherBonus) next.stats.aetherPower += item.effect.aetherBonus;
      next.powerLevel = computePowerLevel(next);
      engineRef.current?.showBanner(`Equipped ${item.name}`, 'Permanent stat boost applied');
    }
    handleUpdateProfile(next);
  };

  const handleUseItem = (itemId: string) => {
    if ((profile.inventory[itemId] || 0) <= 0) return;
    const next = structuredClone(profile);
    next.inventory[itemId] -= 1;
    engineRef.current?.applyItem(itemId);
    handleUpdateProfile(next);
  };

  const handleClaimQuest = (questId: string) => {
    const q = QUESTS.find((x) => x.id === questId);
    if (!q) return;
    const next = structuredClone(profile);
    next.questStates[questId] = { status: 'completed', progress: q.targetCount };
    next.xp += q.rewardXp;
    next.currency += q.rewardCurrency;
    if (q.rewardItem) next.inventory[q.rewardItem] = (next.inventory[q.rewardItem] || 0) + 1;
    next.powerLevel = computePowerLevel(next);
    handleUpdateProfile(next);
    engineRef.current?.showBanner(`Quest Complete: ${q.title}`, `+${q.rewardXp} XP · +${q.rewardCurrency} Zeni`);
    sound.playChime();
  };

  const handleAcceptQuest = (questId: string) => {
    const next = structuredClone(profile);
    if (next.questStates[questId]?.status !== 'completed') {
      next.questStates[questId] = { status: 'active', progress: next.questStates[questId]?.progress || 0 };
      handleUpdateProfile(next);
      const q = QUESTS.find((x) => x.id === questId);
      engineRef.current?.showBanner('Quest Tracked', q?.title);
      setActivePanel(null);
    }
  };

  return (
    <ErrorBoundary>
      <div className="relative w-screen h-screen overflow-hidden bg-[#090d16]">
        {/* Isolated 3D WebGL Canvas Mount */}
        <div ref={mountRef} className="fixed inset-0 w-full h-full z-0" />

        {(engineError || contextLost) && (
          <div className="fixed inset-0 z-50 bg-[#090d16]/90 flex items-center justify-center p-6">
            <div className="dv-panel dv-chamfer max-w-md w-full p-6 text-center space-y-4">
              <h2 className="font-display text-2xl font-bold text-amber-400">
                {engineError ? 'Display Recovery' : 'Graphics Context Restoring'}
              </h2>
              <p className="text-sm text-slate-300">
                {engineError ||
                  'Your browser paused the 3D display (common when opening multiple game tabs). Click Reload if it does not resume.'}
              </p>
              <button
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm dv-chamfer-sm transition-colors cursor-pointer"
              >
                Reload World
              </button>
            </div>
          </div>
        )}

        {phase === 'title' && (
          <TitleScreen
            profile={profile}
            user={user}
            onlineCount={onlineCount}
            mpConnected={mpConnected}
            mpStatus={mpStatus}
            onContinue={() => setPhase('playing')}
            onNewGame={() => {
              const fresh = createDefaultProfile('earthborn', 'Kairo');
              handleUpdateProfile(fresh, true);
              setPhase('creator');
            }}
            onOpenCreator={() => setPhase('creator')}
            onOpenMultiplayer={() => {
              setPhase('playing');
              setActivePanel('multiplayer');
            }}
            onOpenSettings={() => {
              setPhase('playing');
              setActivePanel('settings');
            }}
            onSignIn={handleSignIn}
            onSignOut={() => signOutUser()}
          />
        )}

        {phase === 'creator' && (
          <CharacterCreator
            profile={profile}
            onPreviewUpdate={(draft) => engineRef.current?.updateProfile(draft, true)}
            onSetZoom={(mode) => engineRef.current?.setCreatorZoom(mode)}
            onSetPreviewAnim={(anim) => engineRef.current?.setCreatorPreviewAnim(anim)}
            onConfirm={(finalProf) => {
              handleUpdateProfile(finalProf, true);
              setPhase('playing');
            }}
            onBack={() => setPhase('title')}
          />
        )}

        {phase === 'playing' && hud && (
          <>
            <GameHUD
              hud={hud}
              profile={profile}
              muted={muted}
              showCrosshair={graphics.showCrosshair}
              showPerfMonitor={graphics.showPerfMonitor}
              roomCode={currentRoom?.code || null}
              roomPlayerCount={currentRoom?.playerCount ?? (mpConnected ? remotePlayers.length + 1 : 0)}
              mpStatus={mpStatus}
              instinctKeyLabel={sensitivitySettings.instinctKey.replace('Key', '')}
              onToggleMute={() => {
                const next = !muted;
                setMuted(next);
                sound.setMuted(next);
              }}
              onToggleCamera={() => engineRef.current?.toggleCameraMode()}
              onOpenPanel={(p) => setActivePanel(p)}
              onUseAbility={(slot) => engineRef.current?.useAbilitySlot(slot)}
              onUseAbilityById={(id) => engineRef.current?.triggerAbility(id)}
              onBeamHold={(active) => engineRef.current?.setBeamHold(active)}
              onGroundRush={() => engineRef.current?.triggerGroundRush()}
              onInstinct={() => engineRef.current?.triggerInstinctVision()}
              onTransform={() => engineRef.current?.cycleTransformation()}
              onSummonShenron={() => engineRef.current?.summonShenron()}
            />

            {!activePanel && (
              <MobileControls
                flying={hud.flying}
                aether={hud.aether}
                cooldowns={hud.cooldowns}
                groundRushCooldown={hud.groundRushCooldown}
                instinctCooldown={hud.instinctCooldown}
                instinctActive={hud.instinctActive}
                onMove={(x, y) => engineRef.current?.setMobileMove(x, y)}
                onCameraDelta={(dx, dy) => engineRef.current?.addCameraDelta(dx, dy)}
                onLight={() => engineRef.current?.performLightAttack()}
                onHeavy={() => engineRef.current?.performHeavyAttack()}
                onToggleFlight={() => engineRef.current?.toggleFlight()}
                onDodge={() => engineRef.current?.triggerDodge()}
                onLockOn={() => engineRef.current?.toggleLockOn()}
                onTransform={() => engineRef.current?.cycleTransformation()}
                onGroundRush={() => engineRef.current?.triggerGroundRush()}
                onInstinct={() => engineRef.current?.triggerInstinctVision()}
                onHold={(a, active) => engineRef.current?.setMobileHold(a, active)}
                onUseAbility={(slot) => engineRef.current?.useAbilitySlot(slot)}
                onUseAbilityById={(id) => engineRef.current?.triggerAbility(id)}
              />
            )}
          </>
        )}

        <MenuPanels
          panel={activePanel}
          profile={profile}
          npc={activeNpc}
          rooms={rooms}
          currentRoom={currentRoom}
          remotePlayers={remotePlayers}
          myPlayerId={myPlayerId}
          accountName={accountName}
          mpStatus={mpStatus}
          mpError={mpError}
          onlineCount={onlineCount}
          messages={messages}
          friends={friends}
          mutedIds={mutedIds}
          blockedIds={blockedIds}
          isSignedIn={Boolean(user)}
          quality={quality}
          graphics={graphics}
          gpuCaps={gpuCaps}
          sensitivity={sensitivity}
          sensitivitySettings={sensitivitySettings}
          timeOfDay={timeOfDay}
          weatherOverride={weatherOverride}
          sfxVolume={sfxVolume}
          ambientVolume={ambientVolume}
          muted={muted}
          onClose={() => setActivePanel(null)}
          onUpdateProfile={(p) => handleUpdateProfile(p, false)}
          onUseItem={handleUseItem}
          onBuyItem={handleBuyItem}
          onAcceptQuest={handleAcceptQuest}
          onClaimQuest={handleClaimQuest}
          onHealNpc={() => {
            engineRef.current?.healFull();
            engineRef.current?.showBanner('Fully Restored', 'HP, Aether & Stamina refilled');
            sound.playChime();
          }}
          onTeleport={(id: BiomeId) => engineRef.current?.teleportToBiome(id)}
          onCreateRoom={(name, isPublic) => {
            if (!user) {
              engineRef.current?.showBanner('Sign In Required', 'Sign in with Google to create online rooms.');
              return;
            }
            mpRef.current?.createRoom(name, isPublic, profile.currentArea);
          }}
          onJoinRoom={(code) => {
            if (!user) {
              engineRef.current?.showBanner('Sign In Required', 'Sign in with Google to join online rooms.');
              return;
            }
            mpRef.current?.joinRoom(code);
          }}
          onRefreshRooms={() => mpRef.current?.refreshRooms()}
          onReconnectMp={() => {
            if (user) {
              mpRef.current?.connect((forceRefresh) => user.getIdToken(forceRefresh), {
                initialRoomCode: pendingRoomRef.current,
                profile: {
                  species: profileRef.current.species,
                  level: profileRef.current.level,
                  appearance: profileRef.current.appearance as unknown as Record<string, unknown>,
                },
              });
            }
          }}
          onSendChat={(channel, text, targetId) =>
            mpRef.current?.sendChat(channel, text, profile.appearance.auraColor || '#38bdf8', targetId)
          }
          onToggleMuteUser={(id) =>
            setMutedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
          }
          onToggleBlockUser={(id) =>
            setBlockedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
          }
          onReportUser={(targetId, snippet) => {
            if (user) {
              submitReport(user.uid, targetId, 'Chat moderation report', snippet).catch(() => {});
              engineRef.current?.showBanner('Report Sent', 'Thank you for keeping DRAGONVERSE safe');
            }
          }}
          onAddFriend={async (f) => {
            if (!user) return;
            await addFriend(user.uid, f);
            setFriends(await listFriends(user.uid));
            engineRef.current?.showBanner('Friend Added', f.friendName);
          }}
          onRemoveFriend={async (friendUid) => {
            if (!user) return;
            await removeFriend(user.uid, friendUid);
            setFriends(await listFriends(user.uid));
          }}
          onSetQuality={(q) => {
            setQuality(q);
            setGraphics((prev) => ({ ...prev, preset: q }));
            engineRef.current?.setQuality(q);
          }}
          onUpdateGraphics={(g) => {
            setGraphics(g);
            setQuality(g.preset);
            engineRef.current?.setGraphicsSettings(g);
          }}
          onSetSensitivity={(s) => {
            setSensitivity(s);
            engineRef.current?.setSensitivity(s);
          }}
          onUpdateSensitivity={(next) => {
            setSensitivitySettings(next);
            try {
              localStorage.setItem(SENSITIVITY_KEY, JSON.stringify(next));
            } catch {
              // ignore storage errors
            }
            engineRef.current?.setSensitivitySettings(next);
            setSfxVolume(next.sfxVolume);
            setAmbientVolume(next.ambientVolume);
          }}
          onSetTimeOfDay={(t) => {
            setTimeOfDay(t);
            engineRef.current?.setTimeOfDay(t);
          }}
          onSetWeather={(w) => {
            setWeatherOverride(w);
            engineRef.current?.setWeatherOverride(w);
          }}
          onSetVolumes={(sfx, amb) => {
            setSfxVolume(sfx);
            setAmbientVolume(amb);
            setSensitivitySettings((prev) => {
              const updated = { ...prev, sfxVolume: sfx, ambientVolume: amb };
              try {
                localStorage.setItem(SENSITIVITY_KEY, JSON.stringify(updated));
              } catch {
                // ignore
              }
              sound.setVolumes(sfx * updated.masterVolume, amb * updated.masterVolume);
              return updated;
            });
          }}
          onToggleMute={() => {
            const next = !muted;
            setMuted(next);
            sound.setMuted(next);
          }}
          onSaveCloud={handleSaveCloud}
          onSignIn={handleSignIn}
          onReturnTitle={() => {
            setActivePanel(null);
            setPhase('title');
          }}
        />
      </div>
    </ErrorBoundary>
  );
}
