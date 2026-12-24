export type SpeciesId = 'earthborn' | 'astral' | 'celestial' | 'bioandroid';
export type BiomeId = 'verdant' | 'desert' | 'metropolis' | 'frostfall' | 'skyrealm';
export type FormId = 'base' | 'awakened' | 'radiant' | 'ascendant' | 'celestial';
export type WeatherId = 'clear' | 'sandstorm' | 'snow' | 'storm';
export type GraphicsQuality = 'veryLow' | 'low' | 'medium' | 'high' | 'ultra';
export type CameraMode = 'third' | 'first';
export type SurfaceType = 'grass' | 'mud' | 'dirt' | 'sand' | 'rock' | 'water';
export type MaterialKind = 'rock' | 'soil' | 'mud' | 'grass' | 'wood' | 'water' | 'metal';
export type DestructibleKind = 'boulder' | 'tree' | 'mountain_section' | 'ruin_prop' | 'crate' | 'metal_prop';

export interface DestructibleNetState {
  hp: number;
  maxHp: number;
  stage: number; // 0 undamaged, 1 slightly damaged, 2 heavily damaged, 3 destroyed
  alive: boolean;
  fallDir?: number;
  collapsed?: boolean;
  material?: MaterialKind;
  lastImpactDir?: [number, number, number];
}

export interface SensitivitySettings {
  mouseSensitivity: number; // 0.3 - 2.5
  verticalSensitivity: number; // 0.3 - 2.5
  cameraSmoothing: number; // 0.05 - 1.0
  cameraDistance: number; // 4.2 - 12.0
  invertY: boolean;
  lockOnStrength: number; // 0.0 - 1.0
  mobileJoystickSensitivity: number; // 0.4 - 2.0
  mobileTouchSensitivity: number; // 0.4 - 2.0
  cameraShake: boolean;
  showNameplates: boolean;
  instinctKey: string; // e.g. 'KeyI'
  instinctRange: number; // 40 - 300m
  instinctDuration: number; // 3 - 12s
  masterVolume: number; // 0 - 1
  sfxVolume: number; // 0 - 1
  ambientVolume: number; // 0 - 1
  muted: boolean;
}

export interface InstinctConfig {
  durationSec: number;
  cooldownSec: number;
  rangeMeters: number;
}

export interface RemoteNameplate {
  id: string;
  name: string;
  level: number;
  distance: number;
  sx: number; // screen % 0-100
  sy: number; // screen % 0-100
  color: string;
  highlighted: boolean;
  beamActive: boolean;
  hpPct: number;
}

export interface GraphicsSettings {
  preset: GraphicsQuality;
  renderScale: number; // 0.6 - 1.25
  shadowQuality: 'off' | 'low' | 'medium' | 'high' | 'ultra';
  vegetationDensity: number; // 0.3 - 1.0
  grassDensity?: number; // 0.2 - 1.0
  particleDensity?: number; // 0.25 - 1.0
  drawDistance: number; // 600 - 3600
  textureQuality: 'low' | 'medium' | 'high';
  antiAliasing: boolean;
  ambientOcclusion: boolean;
  effectsQuality: 'low' | 'medium' | 'high';
  showCrosshair: boolean;
  outlineStrength: number; // 0.0 - 1.6 (crisp anime black ink border)
  autoAdjust: boolean; // automatic gradual FPS scaling
  showPerfMonitor: boolean; // optional real-time GPU/perf panel (F3)
}

export interface PerfStats {
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  visibleObjects: number;
  loadedAssets: number;
  renderWidth: number;
  renderHeight: number;
  activePreset: GraphicsQuality;
  gpuLabel: string;
  webglVersion: 1 | 2 | 0;
  autoScalePct: number;
  activeRigidBodies?: number;
  settledDebris?: number;
  waterRipples?: number;
  crackDecals?: number;
}
export type GenderPresentation = 'masculine' | 'feminine' | 'androgynous';
export type FightingStyleId = 'brawler' | 'striker' | 'mystic' | 'aerial';
export type HairStyleId =
  | 'spiky'
  | 'longspiky'
  | 'layered'
  | 'medium'
  | 'messy'
  | 'straight'
  | 'curly'
  | 'wild'
  | 'flowing'
  | 'twin'
  | 'crest'
  | 'short';
export type EyeShapeId = 'sharp' | 'determined' | 'calm' | 'fierce';
export type BrowStyleId = 'sharp' | 'thick' | 'arched' | 'stern';
export type GloveStyleId = 'wristwraps' | 'fingerless' | 'gauntlets' | 'bare';
export type BootStyleId = 'martial' | 'armored' | 'cyber' | 'wraps';
export type BeltStyleId = 'sash' | 'tactical' | 'plated' | 'cord';
export type OutfitStyleId = 'gi' | 'armor' | 'trench' | 'robe' | 'cyber';
export type AccessoryId = 'none' | 'cape' | 'halo' | 'wings' | 'visor' | 'scarf';

export interface CharacterAppearance {
  gender: GenderPresentation;
  faceIndex: number;
  skinTone: string;
  hairStyle: HairStyleId;
  hairColor: string;
  eyeColor: string;
  outfit: OutfitStyleId;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  accessory: AccessoryId;
  auraColor: string;
  // Enhanced customization (all optional so existing saves stay 100% compatible)
  eyeShape?: EyeShapeId;
  browStyle?: BrowStyleId;
  hairLength?: number; // 0.75 - 1.35
  gloveStyle?: GloveStyleId;
  bootStyle?: BootStyleId;
  beltStyle?: BeltStyleId;
  shoulderArmor?: boolean;
  heightScale?: number; // 0.92 - 1.08
  buildScale?: number; // 0.88 - 1.14
}

export interface CharacterStats {
  strength: number;
  defense: number;
  aetherPower: number;
  flightSpeed: number;
  maxHp: number;
  maxAether: number;
  maxStamina: number;
}

export interface CharacterProfile {
  name: string;
  species: SpeciesId;
  fightingStyle: FightingStyleId;
  appearance: CharacterAppearance;
  level: number;
  xp: number;
  xpToNext: number;
  currency: number;
  skillPoints: number;
  stats: CharacterStats;
  unlockedForms: FormId[];
  equippedAbilityIds: [string, string, string, string];
  equippedWeapon: string;
  inventory: Record<string, number>;
  questStates: Record<string, { status: 'available' | 'active' | 'completed'; progress: number }>;
  currentArea: BiomeId;
  powerLevel: number;
}

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  tagline: string;
  description: string;
  bonuses: Partial<CharacterStats>;
  signatureColor: string;
  defaultAura: string;
  defaultHair: string;
  defaultPrimary: string;
  defaultSecondary: string;
  defaultSkin: string;
  defaultAccessory: AccessoryId;
  passives: string[];
}

export interface FormDef {
  id: FormId;
  name: string;
  unlockLevel: number;
  drainPerSec: number;
  auraColor: string;
  hairColorOverride: string | null;
  eyeColorOverride: string | null;
  statMult: number;
  speedMult: number;
  scale: number;
  powerScale: number;
  emissiveBoost: number;
  lightning: boolean;
  description: string;
}

export interface AbilityDef {
  id: string;
  name: string;
  type: 'beam' | 'sphere' | 'rapid' | 'shockwave' | 'teleport' | 'shield' | 'aerial' | 'ultimate';
  cost: number;
  cooldown: number;
  damageMult: number;
  range: number;
  color: string;
  description: string;
  unlockLevel: number;
  iconUrl?: string;
}

export interface BiomeDef {
  id: BiomeId;
  name: string;
  subtitle: string;
  center: [number, number];
  radius: number;
  spawn: [number, number, number];
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
  defaultWeather: WeatherId;
  accentColor: string;
  description: string;
}

export interface QuestDef {
  id: string;
  title: string;
  giverNpcId: string;
  area: BiomeId;
  description: string;
  objectiveType: 'defeat_enemy' | 'defeat_boss' | 'visit_area' | 'transform' | 'combo';
  targetId?: string;
  targetCount: number;
  rewardXp: number;
  rewardCurrency: number;
  rewardItem?: string;
}

export interface NpcDef {
  id: string;
  name: string;
  role: string;
  area: BiomeId;
  x: number;
  z: number;
  yOffset?: number;
  color: string;
  secondaryColor: string;
  hairColor: string;
  hairStyle: HairStyleId;
  outfit: OutfitStyleId;
  accessory: AccessoryId;
  greeting: string;
  dialogue: string[];
  questId?: string;
  hasShop?: boolean;
  isTrainer?: boolean;
}

export interface ShopItem {
  id: string;
  name: string;
  category: 'consumable' | 'gear' | 'artifact';
  price: number;
  description: string;
  effect: { hpRestore?: number; aetherRestore?: number; strBonus?: number; defBonus?: number; aetherBonus?: number };
}

export interface BossDef {
  id: string;
  name: string;
  title: string;
  area: BiomeId;
  x: number;
  z: number;
  yOffset?: number;
  level: number;
  maxHp: number;
  scale: number;
  color: string;
  accentColor: string;
  auraColor: string;
  rewardXp: number;
  rewardCurrency: number;
}

export interface NetPlayerState {
  id: string;
  uid?: string;
  name: string;
  species: string;
  area: string;
  level: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  vx: number;
  vy: number;
  vz: number;
  flying: boolean;
  boosting: boolean;
  grounded?: boolean;
  jumping?: boolean;
  anim: string;
  form: string;
  hp: number;
  maxHp: number;
  aether: number;
  maxAether: number;
  appearance: Partial<CharacterAppearance>;
}

export interface RoomSummary {
  code: string;
  name: string;
  hostId?: string;
  area: string;
  playerCount: number;
  maxPlayers: number;
  isPublic: boolean;
}

export interface ChatMessage {
  id: string;
  channel: 'global' | 'room' | 'private';
  roomCode?: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  targetId?: string;
  text: string;
  timestamp: number;
}

export interface FloatingDamage {
  id: number;
  x: number;
  y: number;
  value: string;
  color: string;
  isCrit: boolean;
}

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  aether: number;
  maxAether: number;
  stamina: number;
  maxStamina: number;
  level: number;
  xp: number;
  xpToNext: number;
  powerLevel: number;
  flying: boolean;
  grounded: boolean;
  boosting: boolean;
  charging: boolean;
  blocking: boolean;
  speedKmh: number;
  verticalSpeed: number;
  altitude: number;
  area: BiomeId;
  areaName: string;
  weather: WeatherId;
  timeOfDay: number;
  form: FormId;
  combo: number;
  comboTimer: number;
  comboStage?: number;
  comboRating?: 'D' | 'C' | 'B' | 'A' | 'S' | 'Z';
  beamActive?: boolean;
  beamHeat?: number; // 0-100
  beamOverheated?: boolean;
  groundRushActive?: boolean;
  groundRushCooldown?: number;
  instinctActive?: boolean;
  instinctRemaining?: number;
  instinctCooldown?: number;
  surfaceType?: SurfaceType;
  cooldowns: Record<string, number>;
  playerId?: string | null;
  mpConnected?: boolean;
  netLatencyMs?: number;
  playerPos: { x: number; y: number; z: number; yaw: number };
  lockedTarget: { name: string; hp: number; maxHp: number; dist: number; isBoss: boolean; sx?: number; sy?: number; onScreen?: boolean } | null;
  aimTarget?: {
    kind: 'enemy' | 'destructible' | 'world' | 'ground' | 'sky';
    name: string | null;
    distance: number;
    canHit: boolean;
    inMeleeRange: boolean;
  } | null;
  activeBoss: {
    id: string;
    name: string;
    title: string;
    hp: number;
    maxHp: number;
    combatPhase?: 1 | 2 | 3;
    abilityName?: string | null;
  } | null;
  nearbyNpc: NpcDef | null;
  nearbyPrompt: string | null;
  remoteMarkers: Array<{ id: string; name: string; x: number; z: number; color: string }>;
  remoteNameplates?: RemoteNameplate[];
  enemyMarkers: Array<{ id: string; x: number; z: number; isBoss: boolean }>;
  npcMarkers: Array<{ id: string; name: string; x: number; z: number }>;
  damages: FloatingDamage[];
  bannerText: string | null;
  bannerSub: string | null;
  cameraMode: CameraMode;
  pointerLocked: boolean;
  fps: number;
  perf: PerfStats;
  dragonBalls?: Array<{ id: number; label: string; collected: boolean; x: number; z: number }>;
  canSummonShenron?: boolean;
  shenronActive?: boolean;
  shenronIntro?: { active: boolean; progress: number; subtitle: string } | null;
}

export type GamePhase = 'title' | 'creator' | 'playing';
export type ActivePanel = null | 'character' | 'map' | 'multiplayer' | 'chat' | 'npc' | 'settings';
