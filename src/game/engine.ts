import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ABILITIES,
  BIOMES,
  BOSSES,
  FORM_LIST,
  SPECIES_LIST,
  computePowerLevel,
  getBiomeDef,
} from './data';
import {
  BiomeId,
  CameraMode,
  CharacterProfile,
  DestructibleNetState,
  FloatingDamage,
  FormId,
  GamePhase,
  GraphicsQuality,
  GraphicsSettings,
  HudSnapshot,
  NetPlayerState,
  NpcDef,
  RemoteNameplate,
  SensitivitySettings,
  SurfaceType,
  WeatherId,
} from './types';
import { GRAPHICS_PRESETS, getDefaultGraphicsSettings } from './data';
import {
  WATER_LEVEL,
  clearTerrainCraters,
  getBiomeAt,
  getMaterialAt,
  getNormalAt,
  getSurfaceTypeAt,
  groundHeightAt,
} from './terrain';
import { createProceduralTextures, ProceduralTextures } from './textures';
import { CharacterRig, animateCharacterRig, applyFormToRig, createCharacterModel, setCharacterEnergyTextures } from './characterModel';
import {
  WorldRefs,
  applyDestructibleVisualStage,
  buildOpenWorld,
  deformDestructibleMesh,
  deformTerrainCrater,
  restoreAllDestructibles,
  restoreTerrainChunks,
} from './worldBuilder';
import {
  PROJECTILE_UPPER_ALTITUDE_BOUNDARY,
  VfxSystem,
  segmentBoxHitT,
  segmentCylinderHitT,
  segmentSphereHitT,
  sweepTerrainHitT,
} from './vfx';
import { DestructionPhysicsSystem, MATERIAL_PROPS, PhysicalImpact } from './destructionPhysics';
import { ShenronAttackPayload, ShenronNetSync, ShenronSystem } from './shenron';
import { EnvCraterEvent, RemoteBeamEvent } from './multiplayer';
import { sound } from './audio';
import { AdaptiveQualityController, detectGpuCapabilitiesFromContext, GpuCapabilities } from './gpuProfiler';
import { setGlobalOutlineStrength } from './outlineShader';
import { assetManager } from './assetManager';

interface CombatActor {
  id: string;
  name: string;
  title?: string;
  isBoss: boolean;
  area: BiomeId;
  rig: CharacterRig;
  pos: THREE.Vector3;
  homePos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  level: number;
  alive: boolean;
  respawnTimer: number;
  attackCooldown: number;
  windupTimer: number;
  hitFlash: number;
  rewardXp: number;
  rewardCurrency: number;
}

interface RemoteActor {
  id: string;
  state: NetPlayerState;
  rig: CharacterRig;
  targetPos: THREE.Vector3;
  targetYaw: number;
  currentPos: THREE.Vector3;
  currentYaw: number;
  appearanceKey: string;
  lastNetTime: number;
  remoteAnim?: string;
  remoteAnimTimer?: number;
  beamActive?: boolean;
  instinctRing?: THREE.Mesh;
  instinctRingMat?: THREE.MeshBasicMaterial;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onProfileChange: (profile: CharacterProfile) => void;
  onNpcInteract: (npc: NpcDef) => void;
  onSendNetState: (state: Record<string, unknown>) => void;
  onSendCombat: (ev: Record<string, unknown>) => void;
  onSendBossHit: (bossId: string, damage: number) => void;
  onSendShenronSummon?: (arenaX: number, arenaY: number, arenaZ: number) => void;
  onSendShenronAttack?: (payload: ShenronAttackPayload) => void;
  onSendDestructibleHit?: (
    id: string,
    damage: number,
    maxHp: number,
    impactDir?: [number, number, number],
    strength?: number,
    material?: string
  ) => void;
  onSendCrater?: (x: number, z: number, radius: number, depth: number, color: string, stage?: number, material?: string) => void;
  onSendBeamStart?: (origin: [number, number, number], direction: [number, number, number], color: string, power: number) => void;
  onSendBeamUpdate?: (origin: [number, number, number], direction: [number, number, number], hitPoint: [number, number, number] | null, power: number) => void;
  onSendBeamStop?: () => void;
  onSendInstinctActivate?: (rangeMeters: number) => void;
  onSendComboEvent?: (stage: number, rating: string) => void;
  onQuestEvent: (type: 'defeat_enemy' | 'defeat_boss' | 'transform', targetId?: string) => void;
  onBanner: (title: string, sub?: string) => void;
  onGpuDetected?: (gpu: GpuCapabilities) => void;
  onPerfToggle?: (enabled: boolean) => void;
  onContextLost?: (lost: boolean) => void;
}

const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _originVec = new THREE.Vector3();
const _dirVec = new THREE.Vector3();
const _hitPtVec = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _lockedOffset = new THREE.Vector3();
const _pivotVec = new THREE.Vector3();
const _desiredPosVec = new THREE.Vector3();
const _samplePtVec = new THREE.Vector3();
const _eyeVec = new THREE.Vector3();
const _lookVec = new THREE.Vector3();
const _topCol = new THREE.Color();
const _horCol = new THREE.Color();
const _fogCol = new THREE.Color();
const _nightTop = new THREE.Color('#090f24');
const _nightHor = new THREE.Color('#1e294a');
const _nightFog = new THREE.Color('#131d36');
const _weatherSnow = new THREE.Color('#e0f2fe');
const _weatherSand = new THREE.Color('#e6b270');
const _weatherStorm = new THREE.Color('#93c5fd');
const _shenronTop = new THREE.Color('#07120e');
const _shenronHor = new THREE.Color('#193329');
const _shenronFog = new THREE.Color('#10211a');
const _centerNdc = new THREE.Vector2(0, 0);
const _aimHitPt = new THREE.Vector3();
const _aimBoxHitPt = new THREE.Vector3();
const _aimSphere = new THREE.Sphere();
const _aimSphereHit = new THREE.Vector3();
const _aimRayPt = new THREE.Vector3();
const _aimOrig = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _camForward = new THREE.Vector3();

interface AimResult {
  point: THREE.Vector3;
  directionFromPlayer: THREE.Vector3;
  distance: number;
  kind: 'enemy' | 'destructible' | 'world' | 'ground' | 'sky';
  enemyId: string | null;
  targetName: string | null;
  canHit: boolean;
  inMeleeRange: boolean;
}

export class DragonverseEngine {
  private container: HTMLElement;
  private cb: EngineCallbacks;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private tex!: ProceduralTextures;
  private world!: WorldRefs;
  private vfx!: VfxSystem;
  private destruction!: DestructionPhysicsSystem;
  private isSoftwareGl = false;
  private contextLost = false;
  private gpuCaps!: GpuCapabilities;
  private adaptiveQuality = new AdaptiveQualityController();
  private drawBufSize = new THREE.Vector2();
  private visibleObjectsCount = 0;
  private visibleScanTimer = 0;
  private frameTimeMs = 16.7;
  private queuedAttack: 'light' | 'heavy' | null = null;
  private beamSlotTimeoutId = 0;
  private rapidTimeouts: number[] = [];
  private breathTimeouts: number[] = [];

  private profile: CharacterProfile;
  private playerRig!: CharacterRig;
  private playerShadow!: THREE.Mesh;
  private playerPos = new THREE.Vector3(-8, 34, 72);
  private playerVel = new THREE.Vector3();
  private playerYaw = Math.PI; // Facing north toward valley forest & mountain range!
  private flying = true;
  private boosting = false;
  private grounded = false;
  private landTimer = 0;
  private charging = false;
  private blocking = false;
  private dodging = false;
  private dodgeTimer = 0;
  private attackTimer = 0;
  private attackAnim = 'idle';
  private comboStep = 0;
  private comboWindow = 0;
  private comboCount = 0;
  private comboTimer = 0;
  private transformTimer = 0;
  private shieldTimer = 0;
  private hitTimer = 0;
  private hitstopTimer = 0;
  private shakeAmp = 0;
  private stepSoundTimer = 0;

  private hp = 1100;
  private aether = 120;
  private stamina = 100;
  private activeForm: FormId = 'base';
  private cooldowns: Record<string, number> = {};
  private lockedTargetId: string | null = null;

  // Extended Combat / Ground Rush / Continuous Beam / Instinct Vision state
  private myPlayerId: string | null = null;
  private mpConnected = false;
  private netLatencyMs = 0;
  private netSyncDirty = false;
  private currentSurface: SurfaceType = 'grass';
  private comboStage = 0;
  private beamHeld = false;
  private beamActive = false;
  private beamHeat = 0; // 0-100
  private beamOverheated = false;
  private beamTickTimer = 0;
  private beamNetTimer = 0;
  private beamColor = '#38bdf8';
  private groundRushActive = false;
  private groundRushTimer = 0;
  private groundRushCooldown = 0;
  private groundRushVfxTimer = 0;
  private groundRushMarkTimer = 0;
  private instinctActive = false;
  private instinctRemaining = 0;
  private instinctCooldown = 0;
  private lowFlightVfxTimer = 0;
  private beamCraterTimer = 0;
  private projectileUpperAltitude = PROJECTILE_UPPER_ALTITUDE_BOUNDARY;
  private sens: SensitivitySettings = {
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
  private instinctRingGeo = new THREE.TorusGeometry(1.18, 0.06, 6, 20);

  private camYaw = 0; // Behind player facing -Z valley vista
  private camPitch = 0.22;
  private camDist = 8.4;
  private camMode: CameraMode = 'third';
  private sensitivity = 0.0038;
  private pointerLocked = false;
  private ctrlKeyHeld = false;
  private draggingCam = false;
  private lastPtrX = 0;
  private lastPtrY = 0;
  private creatorZoom: 'body' | 'face' = 'body';
  private creatorPreviewAnim: 'idle' | 'attack1' | 'fly' | 'transform' = 'idle';
  private animFrame = 0;
  private touchIdCreator: number | null = null;

  private phase: GamePhase = 'title';
  private inputBlocked = false;
  private timeOfDay = 0.36; // Crisp natural daylight
  private weatherOverride: WeatherId | null = null;
  private currentArea: BiomeId = 'verdant';
  private graphics: GraphicsSettings = getDefaultGraphicsSettings();
  private quality: GraphicsQuality = this.graphics.preset;

  private keys = new Set<string>();
  private mobileMove = { x: 0, y: 0 };
  private mobileHold: Record<string, boolean> = {};

  private enemies: CombatActor[] = [];
  private shenron!: ShenronSystem;
  private shenronLight!: THREE.PointLight;
  private shenronIntroTimer = 0;
  private shenronWindPushTimer = 0;
  private npcs: Array<{ def: NpcDef; rig: CharacterRig }> = [];
  private remotes = new Map<string, RemoteActor>();
  private chargeVfxTimer = 0;
  private boostVfxTimer = 0;
  private wasBoostFlying = false;
  private descendingToGround = false;
  private lastFloorY = 0;
  private lastFloorX = NaN;
  private lastFloorZ = NaN;
  private lastShadowX = NaN;
  private lastShadowY = NaN;
  private lastShadowZ = NaN;
  private shadowFrameCounter = 0;
  private cachedNpcMarkers: Array<{ id: string; name: string; x: number; z: number }> = [];
  private raycaster = new THREE.Raycaster();
  private chunkCullTimer = 0;
  private aimRefreshTimer = 0;
  private lastSlopeX = NaN;
  private lastSlopeZ = NaN;
  private cachedSlopeX = 0;
  private cachedSlopeZ = 0;
  private cachedSlopeMag = 0;
  private lastAimState: AimResult = {
    point: new THREE.Vector3(),
    directionFromPlayer: new THREE.Vector3(0, 0, -1),
    distance: 120,
    kind: 'sky',
    enemyId: null,
    targetName: null,
    canHit: false,
    inMeleeRange: false,
  };

  private damages: Array<FloatingDamage & { ttl: number }> = [];
  private dmgId = 1;
  private bannerText: string | null = null;
  private bannerSub: string | null = null;
  private bannerTimer = 0;

  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private hudTimer = 0;
  private netSyncTimer = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsDisplay = 60;
  private disposed = false;

  private keyLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;

  constructor(container: HTMLElement, initialProfile: CharacterProfile, callbacks: EngineCallbacks) {
    this.container = container;
    this.profile = structuredClone(initialProfile);
    this.upgradeEnergyPool();
    this.hp = this.profile.stats.maxHp;
    this.aether = this.profile.stats.maxAether;
    this.stamina = this.profile.stats.maxStamina;
    this.cb = callbacks;

    this.initScene();
    this.bindEvents();
    this.lastTime = performance.now();
    this.tick();
  }

  private initScene() {
    const w = this.container.clientWidth || window.innerWidth || 1280;
    const h = this.container.clientHeight || window.innerHeight || 720;

    // Create a SINGLE WebGL context directly (no throwaway probe context that can exhaust tabs/GT 610)
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: this.graphics.antiAliasing,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      });
    } catch {
      this.renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
        precision: 'mediump',
      });
    }

    this.gpuCaps = detectGpuCapabilitiesFromContext(this.renderer.getContext());
    this.isSoftwareGl = this.gpuCaps.isSoftwareGl;
    this.cb.onGpuDetected?.(this.gpuCaps);

    // Recommend a safe preset automatically on legacy GPUs (e.g. NVIDIA GT 610)
    if (this.gpuCaps.isLegacyGpu && !this.isSoftwareGl && this.graphics.preset !== 'low') {
      this.graphics = { ...GRAPHICS_PRESETS[this.gpuCaps.recommendedPreset] };
      this.quality = this.graphics.preset;
    }

    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2) * this.graphics.renderScale
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.graphics.shadowQuality !== 'off';
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = this.gpuCaps.isLegacyGpu ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    setGlobalOutlineStrength(this.graphics.outlineStrength);

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.renderer.setClearColor('#bfe8ff', 1);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#bfe8ff');
    this.scene.fog = new THREE.FogExp2('#bfe8ff', 0.00028);

    // Subtle IBL only on modern WebGL2 hardware (RoomEnvironment is a neutral grey box that
    // washes out terrain and glitches HalfFloat cubemaps on legacy GPUs like GT 610 / WebGL1).
    if (!this.isSoftwareGl && !this.gpuCaps.isLegacyGpu && this.gpuCaps.webglVersion === 2) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        this.scene.environmentIntensity = 0.22;
        pmrem.dispose();
      } catch (err) {
        this.scene.environment = null;
        console.warn('DRAGONVERSE PMREM fallback:', err);
      }
    } else {
      this.scene.environment = null;
    }

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.25, this.graphics.drawDistance);

    // Vibrant sunlit anime daylight rig (balanced to avoid grey ACES highlight washout)
    this.hemiLight = new THREE.HemisphereLight('#a6dbff', '#528c2f', 0.88);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff6dc', 2.45);
    this.keyLight.position.set(-140, 220, -190);
    this.keyLight.castShadow = !this.isSoftwareGl && this.graphics.shadowQuality !== 'off';
    const smSize = this.graphics.shadowQuality === 'ultra' ? 4096 : this.graphics.shadowQuality === 'high' ? 2048 : 1024;
    this.keyLight.shadow.mapSize.width = smSize;
    this.keyLight.shadow.mapSize.height = smSize;
    const sd = 92;
    this.keyLight.shadow.camera.left = -sd;
    this.keyLight.shadow.camera.right = sd;
    this.keyLight.shadow.camera.top = sd;
    this.keyLight.shadow.camera.bottom = -sd;
    this.keyLight.shadow.camera.near = 15;
    this.keyLight.shadow.camera.far = 420;
    this.keyLight.shadow.bias = -0.00045;
    this.keyLight.shadow.normalBias = 0.04;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.ambientLight = new THREE.AmbientLight('#cde7ff', this.graphics.ambientOcclusion ? 0.2 : 0.3);
    this.scene.add(this.ambientLight);

    const maxAniso = Math.min(this.renderer.capabilities.getMaxAnisotropy(), this.gpuCaps.maxAnisotropy || 1);
    this.tex = createProceduralTextures(maxAniso);
    setCharacterEnergyTextures(this.tex.energyVeinMap, this.tex.auraCurlMap);
    this.world = buildOpenWorld(this.scene, this.tex, this.graphics.vegetationDensity);
    this.world.forest.setGrassDensity(this.graphics.grassDensity ?? this.graphics.vegetationDensity);
    this.applyPerformanceToggles(this.graphics);
    this.freezeStaticWorldMatrices();
    this.vfx = new VfxSystem(this.scene);
    this.vfx.setEnergyTextures(this.tex.energyVeinMap, this.tex.auraCurlMap);
    this.vfx.setEffectsQuality(this.graphics.effectsQuality, this.graphics.particleDensity);
    this.destruction = new DestructionPhysicsSystem(this.scene, (pos, mass, mat) => {
      // Secondary physics reaction when heavy falling rock slabs hit ground or water
      const gy = groundHeightAt(pos.x, pos.z);
      if (mat === 'water') {
        this.destruction.spawnWaterRipple(new THREE.Vector3(pos.x, gy, pos.z), Math.min(8, mass * 0.55), undefined, Math.min(1.6, mass * 0.14));
        this.vfx.spawnBurst(pos, '#bae6fd', 8, 11, 0.72);
        sound.playMaterialImpact('water', Math.min(1.0, mass * 0.1));
      } else {
        this.vfx.spawnGroundDust(pos, MATERIAL_PROPS[mat].dustColor, Math.min(14, Math.round(mass * 1.1)), 10, 0.9);
        this.destruction.spawnDebrisBurst(
          { point: pos, direction: new THREE.Vector3(0, 0.4, 0), strength: 0.6, radius: 3.2, material: mat, attackKind: 'secondary' },
          3,
          this.playerPos
        );
        // Flatten nearby wind-reactive grass softly on heavy rock impact
        this.world.forest.windUniforms.uAirPower.value = Math.max(this.world.forest.windUniforms.uAirPower.value, Math.min(1.6, mass * 0.12));
        if (this.sens.cameraShake && pos.distanceToSquared(this.playerPos) < 2800) {
          this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.28, mass * 0.02));
        }
        // Limited secondary damage to adjacent destructibles
        if (mass >= 8.5) {
          this.damageDestructiblesNear(pos, 4.2, mass * 2.2, new THREE.Vector3(0, -1, 0), 0.45);
        }
      }
    });
    this.shenronLight = new THREE.PointLight('#4ade80', 0, 420, 1.2);
    this.shenronLight.position.set(0, 120, -40);
    this.scene.add(this.shenronLight);

    this.shenron = new ShenronSystem(this.scene, {
      onBallCollected: (id, total, label) => {
        this.vfx.spawnExplosion(this.playerPos.clone().add(new THREE.Vector3(0, 1.5, 0)), '#fbbf24', 1.15);
        this.vfx.spawnShockwave(this.playerPos, 16, '#fde047', 0.52);
        sound.playChime();
        sound.playTransform();
        this.showBanner(`${id}★ Dragon Ball Found! (${total}/7)`, `Recovered at ${label}`);
      },
      onAllBallsCollected: () => {
        this.vfx.spawnExplosion(this.playerPos.clone().add(new THREE.Vector3(0, 2, 0)), '#fde047', 2.0);
        sound.playTransform();
        this.showBanner('ALL 7 DRAGON BALLS GATHERED!', 'Press [H] or click SUMMON SHENRON to awaken the dragon!');
      },
      onSummonStart: (arenaCenter) => {
        sound.playThunder(1.0);
        sound.playDragonRoar(0.95);
        this.shenronIntroTimer = 8.4;
        this.shakeAmp = Math.max(this.shakeAmp, 0.72);
        this.cb.onSendShenronSummon?.(arenaCenter.x, arenaCenter.y, arenaCenter.z);
        this.showBanner('THE SKY RENDS OPEN...', 'SHENRON emerges from the storm clouds!');
      },
      onSummonComplete: () => {
        sound.playThunder(1.0);
        sound.playDragonRoar(1.2);
        sound.playExplosion(1.6);
        this.shakeAmp = Math.max(this.shakeAmp, 1.05);
        this.shenronIntroTimer = Math.max(this.shenronIntroTimer, 2.4);
        this.showBanner('SHENRON', 'Eternal Dragon of the Seven Orbs — Fight for survival!');
      },
      onPhaseShift: (newPhase, headPos) => {
        sound.playDragonRoar(1.2);
        sound.playThunder(1.0);
        this.vfx.spawnExplosion(headPos, newPhase === 3 ? '#ef4444' : '#4ade80', 4.2);
        this.vfx.spawnShockwave(headPos, 180, newPhase === 3 ? '#fde047' : '#22c55e', 1.15);
        this.shakeAmp = Math.max(this.shakeAmp, 0.95);
        this.showBanner(
          newPhase === 3 ? 'SHENRON — PHASE III' : 'SHENRON — PHASE II',
          newPhase === 3 ? 'CATACLYSMIC WRATH UNLEASHED!' : 'TEMPEST FURY AWAKENS!'
        );
      },
      onAbilityTelegraph: (_id, label) => {
        sound.playPowerAuraBurst(0.95);
        if (_id === 'ancient_roar' || _id === 'divine_explosion') {
          sound.playDragonRoar(0.85);
        }
        this.showBanner('SHENRON', label);
      },
      onAmbientLightning: (pt, intensity) => {
        const skyTop = pt.clone().add(new THREE.Vector3(0, 140, 0));
        this.vfx.spawnLightningArc(skyTop, '#4ade80', 3, 28);
        this.vfx.spawnShockwave(pt, 16, '#86efac', 0.4);
        sound.playThunder(intensity * 0.6);
      },
      onMouthBeam: (origin, dir, phase, duration) => {
        this.executeShenronBreath(origin, dir, phase, duration);
      },
      onMeteorVolley: (origin, targets, phase) => {
        this.executeShenronMeteor(origin, targets, phase);
      },
      onSkyLightning: (pts, phase) => {
        this.executeShenronThunder(pts, phase);
      },
      onSerpentStorm: (origin, radius, phase) => {
        this.executeShenronSerpentStorm(origin, radius, phase);
      },
      onRoarShockwave: (origin, radius, phase) => {
        this.executeShenronRoar(origin, radius, phase);
      },
      onDivineExplosion: (origin, radius, phase) => {
        this.executeShenronDivineExplosion(origin, radius, phase);
      },
      onAttackBroadcast: (payload) => {
        this.cb.onSendShenronAttack?.(payload);
      },
      onDefeated: (xp, zeni) => {
        const hpPos = this.shenron.getStatus().headPos;
        const boom = new THREE.Vector3(hpPos[0], hpPos[1], hpPos[2]);
        this.vfx.spawnExplosion(boom, '#fde047', 4.4);
        this.vfx.spawnShockwave(boom, 180, '#22c55e', 1.35);
        sound.playExplosion(1.9);
        sound.playDragonRoar(1.1);
        this.shenronIntroTimer = 0;
        this.healFull();
        this.awardProgression(xp, zeni, 'SHENRON');
        this.showBanner('SHENRON VANQUISHED!', `+${xp} XP · +${zeni} Zeni · The 7 Dragon Balls have scattered!`);
      },
    });
    this.shenron.setLowDetailMode(this.graphics.preset === 'veryLow' || this.graphics.preset === 'low');
    assetManager.registerProceduralAssets(
      this.world.terrainChunks.length +
      Object.keys(this.world.forest.speciesCounts).length +
      this.npcs.length +
      12
    );

    // Build player rig + soft radial contact shadow
    this.playerRig = createCharacterModel(this.profile.appearance, this.tex.toonGradient, 1.0);
    this.playerRig.root.position.copy(this.playerPos);
    this.scene.add(this.playerRig.root);

    this.playerShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 2.1),
      new THREE.MeshBasicMaterial({
        map: this.tex.contactShadow,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    this.playerShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.playerShadow);

    this.spawnEnemiesAndBosses();
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.cb.onContextLost?.(true);
  };

  private onContextRestored = () => {
    this.contextLost = false;
    if (this.world?.terrainMat) this.world.terrainMat.needsUpdate = true;
    if (this.renderer?.shadowMap?.enabled) this.renderer.shadowMap.needsUpdate = true;
    this.lastTime = performance.now();
    this.cb.onContextLost?.(false);
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.keys.clear();
      this.ctrlKeyHeld = false;
      this.setBeamHold(false);
      this.draggingCam = false;
    } else {
      this.lastTime = performance.now();
      if (this.renderer?.shadowMap?.enabled) this.renderer.shadowMap.needsUpdate = true;
      this.emitHud();
    }
  };

  private freezeStaticWorldMatrices() {
    const dynamicObjs = new Set<THREE.Object3D>([
      this.keyLight,
      this.keyLight.target,
      this.hemiLight,
      this.ambientLight,
      this.world.windmillBlades,
      this.world.weatherParticles,
      ...this.world.cloudSprites,
      ...this.world.floatingIslands,
      ...this.world.hoverCars.map((c) => c.mesh),
      ...this.world.destructibles.map((d) => d.mesh),
    ]);
    this.scene.traverse((obj) => {
      if (obj === this.scene || dynamicObjs.has(obj)) return;
      let p: THREE.Object3D | null = obj.parent;
      while (p) {
        if (dynamicObjs.has(p)) return;
        p = p.parent;
      }
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
  }

  private spawnEnemiesAndBosses() {
    // 5 World Bosses
    for (const b of BOSSES) {
      const rig = createCharacterModel(
        {
          gender: b.id === 'boss_chrome_valkyrie' ? 'feminine' : 'masculine',
          faceIndex: 1,
          skinTone: '#94a3b8',
          hairStyle: b.id === 'boss_sky_archon' ? 'wild' : 'spiky',
          hairColor: b.accentColor,
          eyeColor: '#ef4444',
          outfit: b.id === 'boss_chrome_valkyrie' ? 'cyber' : 'armor',
          primaryColor: b.color,
          secondaryColor: '#0f172a',
          accentColor: b.accentColor,
          accessory: b.id === 'boss_sky_archon' ? 'wings' : 'cape',
          auraColor: b.auraColor,
        },
        this.tex.toonGradient,
        b.scale
      );
      const y = b.yOffset ?? groundHeightAt(b.x, b.z);
      rig.root.position.set(b.x, y, b.z);
      this.scene.add(rig.root);
      this.enemies.push({
        id: b.id,
        name: b.name,
        title: b.title,
        isBoss: true,
        area: b.area,
        rig,
        pos: new THREE.Vector3(b.x, y, b.z),
        homePos: new THREE.Vector3(b.x, y, b.z),
        vel: new THREE.Vector3(),
        yaw: 0,
        hp: b.maxHp,
        maxHp: b.maxHp,
        level: b.level,
        alive: true,
        respawnTimer: 0,
        attackCooldown: 1.8,
        windupTimer: 0,
        hitFlash: 0,
        rewardXp: b.rewardXp,
        rewardCurrency: b.rewardCurrency,
      });
    }

    // Roaming fighters distributed across the unified 3200m grassland & forest world
    const mobs: Array<{ id: string; name: string; area: BiomeId; x: number; z: number; yOff?: number; hp: number; lvl: number; col: string }> = [
      { id: 'mob_v1', name: 'Valley Raider', area: 'verdant', x: -28, z: -48, hp: 320, lvl: 1, col: '#4d7c0f' },
      { id: 'mob_v2', name: 'Stone Vanguard', area: 'verdant', x: -94, z: -26, hp: 380, lvl: 2, col: '#3f6212' },
      { id: 'mob_v3', name: 'Aether Rogue', area: 'verdant', x: 26, z: -86, hp: 360, lvl: 2, col: '#7c2d12' },
      { id: 'mob_d1', name: 'Ruin Marauder', area: 'verdant', x: -425, z: -45, hp: 520, lvl: 4, col: '#b45309' },
      { id: 'mob_d2', name: 'Glade Striker', area: 'verdant', x: -495, z: -18, hp: 580, lvl: 5, col: '#9a3412' },
      { id: 'mob_m1', name: 'Deepwood Scout', area: 'verdant', x: 405, z: -55, hp: 700, lvl: 6, col: '#1e3a8a' },
      { id: 'mob_m2', name: 'Oakridge Duelist', area: 'verdant', x: 472, z: 22, hp: 740, lvl: 7, col: '#0f766e' },
      { id: 'mob_f1', name: 'Cascade Stalker', area: 'verdant', x: -42, z: -452, hp: 880, lvl: 9, col: '#0284c7' },
      { id: 'mob_f2', name: 'Falls Guardian', area: 'verdant', x: 52, z: -468, hp: 960, lvl: 10, col: '#1d4ed8' },
      { id: 'mob_s1', name: 'Highland Sentinel', area: 'verdant', x: -28, z: 425, hp: 1180, lvl: 12, col: '#d97706' },
    ];

    for (const m of mobs) {
      const rig = createCharacterModel(
        {
          gender: 'masculine',
          faceIndex: 1,
          skinTone: '#d49a6a',
          hairStyle: 'short',
          hairColor: '#1e293b',
          eyeColor: '#f43f5e',
          outfit: m.lvl >= 9 ? 'armor' : m.lvl >= 6 ? 'cyber' : 'gi',
          primaryColor: m.col,
          secondaryColor: '#0f172a',
          accentColor: '#facc15',
          accessory: m.lvl >= 6 && m.lvl <= 8 ? 'visor' : 'none',
          auraColor: '#f97316',
        },
        this.tex.toonGradient,
        1.0
      );
      const y = m.yOff ?? groundHeightAt(m.x, m.z);
      rig.root.position.set(m.x, y, m.z);
      this.scene.add(rig.root);
      this.enemies.push({
        id: m.id,
        name: m.name,
        isBoss: false,
        area: m.area,
        rig,
        pos: new THREE.Vector3(m.x, y, m.z),
        homePos: new THREE.Vector3(m.x, y, m.z),
        vel: new THREE.Vector3(),
        yaw: 0,
        hp: m.hp,
        maxHp: m.hp,
        level: m.lvl,
        alive: true,
        respawnTimer: 0,
        attackCooldown: 1.5 + Math.random(),
        windupTimer: 0,
        hitFlash: 0,
        rewardXp: 110 + m.lvl * 32,
        rewardCurrency: 75 + m.lvl * 22,
      });
    }
  }

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    if (!this.pointerLocked) {
      this.draggingCam = false;
    }
  };

  private requestPointerLockSafe() {
    try {
      const el = this.renderer.domElement;
      if (el.requestPointerLock && document.pointerLockElement !== el) {
        const res = el.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch {
      // Fallback drag-look stays active in sandboxed iframes
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.code;
    this.ctrlKeyHeld = e.ctrlKey || k === 'ControlLeft' || k === 'ControlRight';
    if (this.inputBlocked || this.phase !== 'playing') return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.key === '/') return;
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ControlLeft', 'ControlRight'].includes(k) ||
      (e.ctrlKey && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(k))
    ) {
      e.preventDefault();
    }
    this.keys.add(k);
    sound.unlock();

    if (k === 'F3') {
      e.preventDefault();
      this.graphics.showPerfMonitor = !this.graphics.showPerfMonitor;
      this.cb.onPerfToggle?.(this.graphics.showPerfMonitor);
      return;
    }
    if (k === 'KeyF') this.toggleFlight();
    else if (k === 'KeyT') this.cycleTransformation();
    else if (k === 'KeyV') this.toggleCameraMode();
    else if (k === 'KeyL') this.toggleLockOn();
    else if (k === 'KeyE') this.tryInteract();
    else if (k === 'KeyX') this.triggerDodge();
    else if (k === 'KeyG') this.triggerGroundRush();
    else if (k === 'KeyH') this.summonShenron();
    else if (k === this.sens.instinctKey) this.triggerInstinctVision();
    else if (k === 'KeyJ') this.performLightAttack();
    else if (k === 'KeyK') this.performHeavyAttack();
    else if (k === 'Digit1') this.triggerAbility('energy_sphere');
    else if (k === 'Digit2') this.setBeamHold(true);
    else if (k === 'Digit3') this.triggerAbility('power_strike');
    else if (k === 'Digit4') this.triggerAbility('rapid_blasts');
    else if (k === 'Digit5') this.triggerAbility('teleport_dash');
    else if (k === 'Digit6') this.triggerAbility('energy_shield');
    else if (k === 'Digit7') this.triggerAbility('ultimate');
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === 'Digit2') this.setBeamHold(false);
    this.ctrlKeyHeld = e.ctrlKey && e.code !== 'ControlLeft' && e.code !== 'ControlRight';
  };

  private onBlur = () => {
    this.keys.clear();
    this.setBeamHold(false);
    this.ctrlKeyHeld = false;
    this.mobileMove = { x: 0, y: 0 };
    this.mobileHold = {};
    this.draggingCam = false;
  };

  private onMouseDown = (e: MouseEvent) => {
    if (e.target !== this.renderer.domElement) return;
    sound.unlock();
    if (this.phase === 'creator') {
      this.draggingCam = true;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      return;
    }
    if (this.phase !== 'playing' || this.inputBlocked) return;

    if (e.button === 1) {
      e.preventDefault();
      this.toggleLockOn();
      return;
    }

    if (e.button === 0) {
      if (this.pointerLocked) {
        this.performLightAttack();
      } else {
        // Capture pointer lock on click AND enable seamless drag-look fallback
        this.requestPointerLockSafe();
        this.draggingCam = true;
        this.lastPtrX = e.clientX;
        this.lastPtrY = e.clientY;
      }
    } else if (e.button === 2) {
      this.draggingCam = true;
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      this.performHeavyAttack();
    }
  };

  private onMouseMove = (e: MouseEvent) => {
    this.ctrlKeyHeld = e.ctrlKey || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    if (this.phase === 'creator' && this.draggingCam) {
      const dx = e.clientX - this.lastPtrX;
      this.lastPtrX = e.clientX;
      this.camYaw -= dx * 0.01;
      return;
    }
    if (this.phase !== 'playing' || this.inputBlocked) return;
    if (this.pointerLocked || document.pointerLockElement === this.renderer.domElement) {
      // Guard against browser pointer-lock spike events that cause sudden camera spin
      if (Math.abs(e.movementX) > 140 || Math.abs(e.movementY) > 140) return;
      const sx = this.sensitivity * this.sens.mouseSensitivity;
      const sy = this.sensitivity * this.sens.verticalSensitivity * (this.sens.invertY ? -1 : 1);
      this.camYaw -= e.movementX * sx;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * sy, -0.82, 1.15);
    } else if (this.draggingCam) {
      const dx = THREE.MathUtils.clamp(e.clientX - this.lastPtrX, -140, 140);
      const dy = THREE.MathUtils.clamp(e.clientY - this.lastPtrY, -140, 140);
      this.lastPtrX = e.clientX;
      this.lastPtrY = e.clientY;
      const sx = this.sensitivity * this.sens.mouseSensitivity;
      const sy = this.sensitivity * this.sens.verticalSensitivity * (this.sens.invertY ? -1 : 1);
      this.camYaw -= dx * sx;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * sy, -0.82, 1.15);
    }
  };

  private onMouseUp = () => {
    this.draggingCam = false;
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase === 'playing') {
      this.camDist = THREE.MathUtils.clamp(this.camDist + e.deltaY * 0.009, 3.8, 28);
    }
  };

  private onContextMenu = (e: MouseEvent) => {
    if (e.target === this.renderer.domElement) e.preventDefault();
  };

  private onResize = () => {
    if (!this.container || this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onTouchStartCreator = (e: TouchEvent) => {
    if (this.phase !== 'creator' || e.target !== this.renderer.domElement) return;
    if (this.touchIdCreator !== null) return;
    const t = e.changedTouches[0];
    this.touchIdCreator = t.identifier;
    this.lastPtrX = t.clientX;
    this.lastPtrY = t.clientY;
  };

  private onTouchMoveCreator = (e: TouchEvent) => {
    if (this.phase !== 'creator' || this.touchIdCreator === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.touchIdCreator) {
        const dx = t.clientX - this.lastPtrX;
        this.lastPtrX = t.clientX;
        this.camYaw -= dx * 0.011;
      }
    }
  };

  private onTouchEndCreator = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.touchIdCreator) {
        this.touchIdCreator = null;
      }
    }
  };

  private bindEvents() {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown);
    this.renderer.domElement.addEventListener('touchstart', this.onTouchStartCreator, { passive: true });
    window.addEventListener('touchmove', this.onTouchMoveCreator, { passive: true });
    window.addEventListener('touchend', this.onTouchEndCreator, { passive: true });
    this.renderer.domElement.addEventListener('wheel', this.onWheel, { passive: true });
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public setCreatorZoom(mode: 'body' | 'face') {
    this.creatorZoom = mode;
    this.camDist = mode === 'face' ? 1.15 : 3.45;
  }

  public setCreatorPreviewAnim(anim: 'idle' | 'attack1' | 'fly' | 'transform') {
    this.creatorPreviewAnim = anim;
    if (anim === 'transform') {
      applyFormToRig(this.playerRig, this.activeForm === 'base' ? 'awakened' : this.activeForm);
    } else if (this.activeForm === 'base') {
      applyFormToRig(this.playerRig, 'base');
    }
  }

  public setPhase(phase: GamePhase) {
    this.phase = phase;
    if (phase === 'title') {
      document.exitPointerLock?.();
      this.flying = true;
      this.playerPos.set(-8, 34, 72);
      this.playerYaw = Math.PI;
      this.camYaw = 0;
      this.camPitch = 0.2;
      this.camDist = 9.2;
    } else if (phase === 'creator') {
      document.exitPointerLock?.();
      this.creatorZoom = 'body';
      this.creatorPreviewAnim = 'idle';
      this.camYaw = 0.25;
      this.camPitch = 0.06;
      this.camDist = 3.45;
    } else if (phase === 'playing') {
      sound.unlock();
      this.showBanner('Verdant Valley', 'Click to lock camera · F Fly · Space Up · Ctrl/C Down · LMB/J Attack');
      this.emitHud();
    }
  }

  public setInputBlocked(blocked: boolean) {
    this.inputBlocked = blocked;
    if (blocked) {
      document.exitPointerLock?.();
      this.keys.clear();
      this.ctrlKeyHeld = false;
      this.mobileMove = { x: 0, y: 0 };
      this.mobileHold = {};
    }
  }

  public updateProfile(profile: CharacterProfile, rebuildMesh = false) {
    this.profile = structuredClone(profile);
    this.upgradeEnergyPool();
    this.hp = Math.min(this.hp, this.profile.stats.maxHp);
    this.aether = Math.min(this.aether, this.profile.stats.maxAether);
    if (rebuildMesh) {
      const oldPos = this.playerRig.root.position.clone();
      const oldRot = this.playerRig.root.rotation.y;
      this.scene.remove(this.playerRig.root);
      this.playerRig = createCharacterModel(this.profile.appearance, this.tex.toonGradient, 1.0);
      this.playerRig.root.position.copy(oldPos);
      this.playerRig.root.rotation.y = oldRot;
      applyFormToRig(this.playerRig, this.activeForm);
      this.scene.add(this.playerRig.root);
    }
  }

  public healFull() {
    this.hp = this.profile.stats.maxHp;
    this.aether = this.profile.stats.maxAether;
    this.stamina = this.profile.stats.maxStamina;
  }

  public applyItem(id: string) {
    if (id === 'sun_potion') {
      this.hp = Math.min(this.profile.stats.maxHp, this.hp + this.profile.stats.maxHp * 0.5);
      this.vfx.spawnBurst(this.playerPos.clone().add(new THREE.Vector3(0, 1.2, 0)), '#4ade80', 14, 7);
    } else if (id === 'aether_elixir') {
      this.aether = this.profile.stats.maxAether;
      this.vfx.spawnBurst(this.playerPos.clone().add(new THREE.Vector3(0, 1.2, 0)), '#38bdf8', 16, 8);
    }
  }

  public getGpuCapabilities(): GpuCapabilities {
    return this.gpuCaps;
  }

  public teleportToBiome(biomeId: BiomeId) {
    const b = getBiomeDef(biomeId);
    this.playerPos.set(b.spawn[0], Math.max(b.spawn[1], groundHeightAt(b.spawn[0], b.spawn[2]) + 2.5), b.spawn[2]);
    this.playerVel.set(0, 0, 0);
    this.currentArea = 'verdant';
    this.profile.currentArea = 'verdant';
    this.cb.onProfileChange(this.profile);
    this.vfx.spawnShockwave(this.playerPos.clone(), 12, b.accentColor, 0.5);
    this.showBanner(b.name, b.subtitle);
    sound.playDash();
  }

  public setQuality(q: GraphicsQuality) {
    this.setGraphicsSettings(GRAPHICS_PRESETS[q]);
  }

  public setGraphicsSettings(settings: GraphicsSettings) {
    const presetChanged = settings.preset !== this.graphics.preset;
    this.graphics = { ...settings };
    this.quality = settings.preset;
    if (presetChanged) {
      this.adaptiveQuality.reset();
    }
    setGlobalOutlineStrength(settings.outlineStrength);
    this.vfx.setEffectsQuality(settings.effectsQuality, settings.particleDensity);
    this.world.forest.setDensity(settings.vegetationDensity * this.adaptiveQuality.currentVegMult);
    this.world.forest.setGrassDensity((settings.grassDensity ?? settings.vegetationDensity) * this.adaptiveQuality.currentVegMult);
    this.world.forest.setDrawDistance(settings.drawDistance);
    this.applyPerformanceToggles(settings);
    this.updateTerrainChunkVisibility(true);
    this.camera.far = settings.drawDistance;
    this.camera.updateProjectionMatrix();
    this.ambientLight.intensity = settings.ambientOcclusion ? 0.2 : 0.3;

    if (this.isSoftwareGl) return;
    const dpr = Math.min(window.devicePixelRatio, 2) * settings.renderScale * this.adaptiveQuality.currentScaleMult;
    this.renderer.setPixelRatio(dpr);
    const shadowsOn = settings.shadowQuality !== 'off';
    this.renderer.shadowMap.enabled = shadowsOn;
    this.keyLight.castShadow = shadowsOn;
    if (shadowsOn) {
      const baseSd = 92;
      const sd = baseSd * this.adaptiveQuality.currentShadowMult;
      this.keyLight.shadow.camera.left = -sd;
      this.keyLight.shadow.camera.right = sd;
      this.keyLight.shadow.camera.top = sd;
      this.keyLight.shadow.camera.bottom = -sd;
      this.keyLight.shadow.camera.updateProjectionMatrix();
      const sz =
        settings.shadowQuality === 'ultra' ? 4096 :
        settings.shadowQuality === 'high' ? 2048 :
        settings.shadowQuality === 'medium' ? 1024 : 512;
      if (this.keyLight.shadow.mapSize.width !== sz) {
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
        this.keyLight.shadow.mapSize.set(sz, sz);
      }
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private applyPerformanceToggles(settings: GraphicsSettings) {
    const isPerf = settings.preset === 'veryLow' || settings.preset === 'low';
    const isBal = settings.preset === 'medium';
    // Reduce full-screen transparent cloud overdraw on GT 610 / Performance Mode
    for (let i = 0; i < this.world.cloudSprites.length; i++) {
      this.world.cloudSprites[i].visible = isPerf ? i % 2 === 0 : isBal ? i % 3 !== 2 : true;
    }
    const waterShadows = settings.shadowQuality !== 'off' && !isPerf;
    for (let i = 0; i < this.world.waterMeshes.length; i++) {
      this.world.waterMeshes[i].receiveShadow = waterShadows;
    }
    this.shenron?.setLowDetailMode(isPerf);
    // Skip per-pixel normal-map sampling on the 3.2km terrain in Performance Mode for big GT 610 FPS gain
    const wantTerrainNormal = isPerf ? null : this.tex.grassNormal;
    if (this.world.terrainMat.normalMap !== wantTerrainNormal) {
      this.world.terrainMat.normalMap = wantTerrainNormal;
      this.world.terrainMat.needsUpdate = true;
    }
    // Keep neutral studio IBL subtle so grass, sky, and character stay vibrant (never grey-washed)
    this.scene.environmentIntensity = this.scene.environment ? (isPerf ? 0.14 : isBal ? 0.2 : 0.26) : 0;
  }

  private updateTerrainChunkVisibility(force = false) {
    if (!force && this.chunkCullTimer > 0) return;
    this.chunkCullTimer = 0.25;
    // Chunk radius ~566m for 800x800m chunks — keep every chunk overlapping drawDistance visible
    const maxDist = this.graphics.drawDistance + 600;
    const maxDist2 = maxDist * maxDist;
    const px = this.playerPos.x;
    const pz = this.playerPos.z;
    for (let i = 0; i < this.world.terrainChunks.length; i++) {
      const ch = this.world.terrainChunks[i];
      const dx = ch.position.x - px;
      const dz = ch.position.z - pz;
      ch.visible = dx * dx + dz * dz <= maxDist2;
    }
  }

  public setSensitivity(s: number) {
    this.sensitivity = s;
  }

  public setWeatherOverride(w: WeatherId | null) {
    this.weatherOverride = w;
  }

  public setTimeOfDay(t: number) {
    this.timeOfDay = THREE.MathUtils.clamp(t, 0, 1);
  }

  public toggleCameraMode() {
    this.camMode = this.camMode === 'third' ? 'first' : 'third';
    this.playerRig.root.visible = this.camMode === 'third';
    sound.playUiClick();
  }

  public toggleFlight() {
    if (this.flying) {
      if (this.descendingToGround) {
        // Pressing F again mid-descent cancels auto-land and resumes hover
        this.descendingToGround = false;
        this.playerVel.y = Math.max(this.playerVel.y, 0);
        return;
      }
      // If already hovering close to ground, land immediately with polish
      const floorY = Math.max(WATER_LEVEL - 0.15, groundHeightAt(this.playerPos.x, this.playerPos.z));
      if (this.playerPos.y - floorY < 2.2) {
        this.flying = false;
        this.descendingToGround = false;
        this.playerPos.y = floorY;
        this.grounded = true;
        this.playerVel.y = 0;
        this.landTimer = 0.26;
        this.vfx.spawnGroundDust(this.playerPos, '#cbd5e1', 8, 7, 0.75);
        sound.playLand(0.65);
        return;
      }
      // Smoothly descend naturally toward the terrain and switch to ground mode on contact
      this.descendingToGround = true;
      this.playerVel.y = Math.min(this.playerVel.y, -18);
      sound.playDash();
    } else {
      // Smooth takeoff from ground into flight
      this.flying = true;
      this.descendingToGround = false;
      this.grounded = false;
      this.playerVel.y = Math.max(this.playerVel.y, 13.5);
      const aura = this.getFormAuraColor();
      this.vfx.spawnShockwave(this.playerPos, 8.5, aura, 0.36);
      this.vfx.spawnGroundDust(this.playerPos, '#cbd5e1', 10, 9, 0.85);
      sound.playPowerAuraBurst(0.75);
    }
    this.netSyncDirty = true;
  }

  public toggleLockOn() {
    if (this.lockedTargetId) {
      this.lockedTargetId = null;
      sound.playUiClick();
      return;
    }
    const nearest = this.findNearestEnemy(95);
    if (nearest) {
      this.lockedTargetId = nearest.id;
      sound.playLockOn();
    }
  }

  public cycleTransformation() {
    const unlocked = FORM_LIST.filter((f) => this.profile.level >= f.unlockLevel || this.profile.unlockedForms.includes(f.id));
    if (unlocked.length <= 1) return;
    const curIdx = unlocked.findIndex((f) => f.id === this.activeForm);
    const next = unlocked[(curIdx + 1) % unlocked.length];
    if (next.id !== 'base' && this.aether < 20) {
      this.showBanner('Low Aether', 'Hold R to charge energy before transforming');
      return;
    }
    this.activeForm = next.id;
    applyFormToRig(this.playerRig, next.id);
    this.transformTimer = 0.85;
    const fScale = next.powerScale;
    this.shakeAmp = next.id === 'base' ? 0.16 : Math.min(1.1, 0.42 + fScale * 0.24);
    _originVec.set(this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z);
    if (next.id !== 'base') {
      this.vfx.spawnExplosion(_originVec, next.auraColor, 1.35 * fScale);
      this.vfx.spawnShockwave(this.playerPos, 16 * fScale, '#ffffff', 0.6);
      this.vfx.spawnShockwave(this.playerPos, 24 * fScale, next.auraColor, 0.78);
      this.vfx.spawnLightningArc(_originVec, next.auraColor, Math.min(10, Math.round(4 + fScale * 2)), Math.min(26, 4.6 * fScale));
      this.vfx.spawnGroundDust(this.playerPos, '#cbd5e1', Math.min(34, Math.round(18 + fScale * 6)), 15 * Math.sqrt(fScale), 1.15 * Math.min(2.2, fScale));
      this.detonateEnvironmentBlast(
        this.playerPos,
        Math.min(28, 7.5 * fScale),
        Math.min(5.0, 1.2 * fScale),
        next.auraColor,
        0,
        Math.min(2.0, 0.75 * fScale),
        false
      );
      sound.playTransform();
      this.cb.onQuestEvent('transform');
    } else {
      this.vfx.spawnShockwave(this.playerPos, 12, next.auraColor, 0.35);
      sound.playPowerAuraBurst(0.45);
    }
    this.showBanner(
      next.name,
      next.id === 'base' ? 'Aura suppressed' : `Power ×${next.statMult.toFixed(2)} · Size ×${fScale.toFixed(2)}`
    );
    this.cb.onSendCombat({ kind: 'transform', color: next.auraColor, origin: [this.playerPos.x, this.playerPos.y, this.playerPos.z] });
    this.netSyncDirty = true;
  }

  public triggerDodge() {
    if (this.stamina < 15 || this.dodgeTimer > 0) return;
    this.stamina -= 15;
    this.dodging = true;
    this.dodgeTimer = 0.28;
    _dirVec.set(Math.sin(this.playerYaw), 0, Math.cos(this.playerYaw));
    _originVec.set(this.playerPos.x, this.playerPos.y + 1.1, this.playerPos.z);
    this.vfx.spawnDashLines(_originVec, _dirVec, this.getFormAuraColor(), 10);
    this.vfx.spawnLightningArc(_originVec, '#e0f2fe', 2, 2.2);
    this.playerVel.addScaledVector(_dirVec, 34);
    sound.playTeleport();
  }

  public setSensitivitySettings(next: SensitivitySettings) {
    this.sens = { ...next };
    this.camDist = THREE.MathUtils.clamp(next.cameraDistance, 3.8, 22);
    sound.setMuted(next.muted);
    sound.setVolumes(next.sfxVolume * next.masterVolume, next.ambientVolume * next.masterVolume);
  }

  public setNetworkMeta(meta: { playerId?: string | null; connected?: boolean; latencyMs?: number }) {
    if (meta.playerId !== undefined) this.myPlayerId = meta.playerId;
    if (meta.connected !== undefined) this.mpConnected = meta.connected;
    if (meta.latencyMs !== undefined) this.netLatencyMs = meta.latencyMs;
  }

  public setBeamHold(held: boolean) {
    if (held && this.phase !== 'playing') return;
    if (held === this.beamHeld) return;
    this.beamHeld = held;
    if (!held && this.beamActive) {
      this.stopContinuousBeamLocal();
    } else if (held && !this.beamActive && !this.beamOverheated && this.aether >= 6) {
      this.startContinuousBeamLocal();
    }
  }

  private startContinuousBeamLocal() {
    this.beamActive = true;
    this.beamTickTimer = 0;
    this.beamNetTimer = 0;
    const ab = ABILITIES.find((a) => a.id === 'aether_beam');
    const fScale = this.getFormPowerScale();
    this.beamColor = this.activeForm === 'base' ? (ab?.color || this.getFormAuraColor()) : this.getFormAuraColor();
    const beamRange = Math.min(280, 160 + (fScale - 1) * 58);
    const beamRad = 2.6 * fScale;
    const aim = this.resolveAimTarget(beamRange + 30);
    this.faceHorizontalPoint(aim.point);
    _originVec.set(this.playerPos.x, this.playerPos.y + 1.38, this.playerPos.z).addScaledVector(aim.directionFromPlayer, 1.6);
    this.vfx.updateContinuousBeam('local', _originVec, aim.directionFromPlayer, Math.min(beamRange, aim.distance), beamRad, this.beamColor, 1.0);
    this.vfx.spawnShockwave(_originVec, 9.0 * fScale, '#ffffff', 0.34, aim.directionFromPlayer);
    this.vfx.spawnShockwave(_originVec, 12.5 * fScale, this.beamColor, 0.42, aim.directionFromPlayer);
    this.vfx.spawnLightningArc(_originVec, this.beamColor, Math.min(8, Math.round(3 + fScale)), Math.min(24, 4.5 * fScale));
    sound.playBeam(false);
    sound.setContinuousBeam(true, 1.0);
    this.cb.onSendBeamStart?.(
      [_originVec.x, _originVec.y, _originVec.z],
      [aim.directionFromPlayer.x, aim.directionFromPlayer.y, aim.directionFromPlayer.z],
      this.beamColor,
      1.0
    );
  }

  private stopContinuousBeamLocal() {
    this.beamActive = false;
    this.vfx.stopContinuousBeam('local');
    sound.setContinuousBeam(false, 0);
    this.cb.onSendBeamStop?.();
  }

  public triggerGroundRush() {
    if (this.phase !== 'playing' || this.groundRushCooldown > 0 || this.stamina < 16) return;
    if (this.flying) {
      // Drop smoothly onto the terrain into a ground rush!
      this.flying = false;
      this.descendingToGround = false;
      const gy = Math.max(WATER_LEVEL - 0.1, groundHeightAt(this.playerPos.x, this.playerPos.z));
      if (this.playerPos.y - gy < 12) this.playerPos.y = gy;
    }
    this.stamina -= 16;
    this.groundRushActive = true;
    this.groundRushTimer = 0.62;
    this.groundRushCooldown = 2.0;
    this.groundRushVfxTimer = 0;
    this.groundRushMarkTimer = 0;

    // Surge along facing / camera-relative forward direction
    _dirVec.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
    this.playerYaw = Math.atan2(_dirVec.x, _dirVec.z);
    this.playerVel.x = _dirVec.x * 46;
    this.playerVel.z = _dirVec.z * 46;
    const surface = getSurfaceTypeAt(this.playerPos.x, this.playerPos.z, this.playerPos.y);
    this.currentSurface = surface;
    this.vfx.spawnSurfaceSplash(this.playerPos, _dirVec, surface, 1.35);
    this.vfx.spawnDashLines(this.playerPos, _dirVec, '#e0f2fe', 10);
    this.shakeAmp = Math.max(this.shakeAmp, 0.16);
    sound.playGroundRush(surface);
  }

  public triggerInstinctVision() {
    if (this.phase !== 'playing') return;
    if (this.instinctCooldown > 0 || this.instinctActive) return;
    if (this.mpConnected && this.cb.onSendInstinctActivate) {
      this.cb.onSendInstinctActivate(this.sens.instinctRange);
    }
    // Activate locally immediately with responsive feedback; server callback corrects cooldown/approval
    this.applyInstinctState({
      approved: true,
      durationMs: this.sens.instinctDuration * 1000,
      cooldownMs: 14000,
      rangeMeters: this.sens.instinctRange,
    });
  }

  public applyInstinctState(ev: { approved: boolean; durationMs: number; cooldownMs: number; rangeMeters: number; remainingMs?: number; cooldownRemainingMs?: number }) {
    if (ev.approved) {
      this.instinctActive = true;
      this.instinctRemaining = (ev.remainingMs ?? ev.durationMs) / 1000;
      this.instinctCooldown = (ev.cooldownRemainingMs ?? ev.cooldownMs) / 1000;
      sound.playInstinctVision();
      this.showBanner('Instinct Vision', `Detecting warriors within ${Math.round(ev.rangeMeters)}m`);
    } else if (typeof ev.cooldownRemainingMs === 'number' && ev.cooldownRemainingMs > 0) {
      this.instinctActive = false;
      this.instinctRemaining = 0;
      this.instinctCooldown = ev.cooldownRemainingMs / 1000;
    }
  }

  public handleRemoteBeam(ev: RemoteBeamEvent) {
    const r = this.remotes.get(ev.id);
    if (r) r.beamActive = ev.active;
    if (!ev.active) {
      this.vfx.stopContinuousBeam(`remote_${ev.id}`);
      return;
    }
    if (!ev.origin || !ev.direction) return;
    _originVec.set(ev.origin[0], ev.origin[1], ev.origin[2]);
    _dirVec.set(ev.direction[0], ev.direction[1], ev.direction[2]).normalize();
    let len = 95;
    if (ev.hitPoint) {
      len = Math.max(4, Math.hypot(ev.hitPoint[0] - ev.origin[0], ev.hitPoint[1] - ev.origin[1], ev.hitPoint[2] - ev.origin[2]));
    }
    this.vfx.updateContinuousBeam(`remote_${ev.id}`, _originVec, _dirVec, len, 1.25, ev.color || '#38bdf8', ev.power ?? 1.0);
  }

  public applyDestructibleState(id: string, state: DestructibleNetState, fromServer = true) {
    const d = this.world.destructibles.find((x) => x.id === id);
    if (!d) return;
    const prevStage = d.stage;
    d.hp = state.hp;
    d.maxHp = state.maxHp;
    if (typeof state.fallDir === 'number' && Number.isFinite(state.fallDir)) {
      d.fallDir = state.fallDir;
    }
    if (state.lastImpactDir) {
      d.lastImpactDir = state.lastImpactDir;
    }
    applyDestructibleVisualStage(d, state.stage);
    const col = this.world.solidCylinders[d.colliderIndex];
    if (col) col.enabled = state.stage < 3;
    if (fromServer && state.stage > prevStage) {
      const impactDir = state.lastImpactDir
        ? new THREE.Vector3(state.lastImpactDir[0], state.lastImpactDir[1], state.lastImpactDir[2])
        : new THREE.Vector3(Math.sin(d.fallDir), 0.15, Math.cos(d.fallDir));
      const mat = state.material || d.material || 'rock';
      this.destruction.spawnDebrisBurst(
        {
          point: d.pos.clone(),
          direction: impactDir,
          strength: state.stage === 3 ? 1.35 : 0.8,
          radius: d.radius * 1.4,
          material: mat,
          attackKind: state.stage === 3 ? 'collapse' : 'blast',
        },
        state.stage === 3 ? 8 : 4,
        this.playerPos
      );
      if (state.stage === 3) {
        sound.playDestructibleBreak(d.kind);
        if (d.kind === 'mountain_section') {
          this.destruction.spawnMountainCollapse(d.pos, impactDir, 1.35, this.playerPos);
          this.detonateEnvironmentBlast(d.pos, 15, 3.6, '#fbbf24', 0, 1.35, true, impactDir);
        } else if (d.kind === 'tree') {
          this.vfx.spawnLeafScatter(d.pos, new THREE.Vector3(0, 1, 0), 18);
          this.vfx.spawnGroundDust(d.pos, MATERIAL_PROPS.wood.dustColor, 10, 9, 0.9);
        } else {
          this.detonateEnvironmentBlast(d.pos, 7.2, 1.4, '#fb923c', 0, 0.72, true, impactDir);
        }
      }
    }
  }

  public applyEnvCrater(ev: EnvCraterEvent) {
    const mat = (ev.material as PhysicalImpact['material'] | undefined) || getMaterialAt(ev.x, ev.z);
    if (mat === 'water') {
      const gy = Math.max(WATER_LEVEL, groundHeightAt(ev.x, ev.z));
      this.destruction.spawnWaterRipple(new THREE.Vector3(ev.x, gy, ev.z), ev.radius, undefined, Math.max(0.8, ev.depth * 0.4));
      return;
    }
    deformTerrainCrater(this.world, ev.x, ev.z, ev.radius, ev.depth, true);
    const gy = Math.max(WATER_LEVEL - 0.1, groundHeightAt(ev.x, ev.z));
    _hitPtVec.set(ev.x, gy, ev.z);
    this.vfx.spawnCraterShell(_hitPtVec, ev.radius * 0.85, ev.color || '#fb923c');
    const [nx, ny, nz] = getNormalAt(ev.x, ev.z);
    this.destruction.spawnCrackDecal(_hitPtVec, new THREE.Vector3(nx, ny, nz), ev.radius * 1.15, mat);
  }

  public restoreEnvironment() {
    clearTerrainCraters();
    restoreTerrainChunks(this.world);
    restoreAllDestructibles(this.world);
    this.destruction.reset();
  }

  /**
   * Unified collision-based physical impact dispatcher.
   * Produces genuinely distinct reactions for rock, soil, mud, grass, wood, water, and metal.
   */
  public applyPhysicalImpact(impact: PhysicalImpact, color = '#fb923c', damage = 0, fromServer = false) {
    const mat = impact.material;
    const matDef = MATERIAL_PROPS[mat];
    const gy = Math.max(WATER_LEVEL - 0.15, groundHeightAt(impact.point.x, impact.point.z));
    const groundPos = new THREE.Vector3(impact.point.x, gy + 0.08, impact.point.z);
    const dir = impact.direction.clone();
    if (dir.lengthSq() < 0.001) dir.set(0, -1, 0);
    else dir.normalize();

    if (mat === 'water') {
      // Water: expanding concentric ripples + splash spray (no scorch crater!)
      this.destruction.spawnWaterRipple(new THREE.Vector3(impact.point.x, Math.max(WATER_LEVEL, gy), impact.point.z), impact.radius, dir, impact.strength);
      this.vfx.spawnBurst(groundPos, '#bae6fd', Math.min(22, Math.round(10 + impact.strength * 8)), 13 + impact.strength * 5, 0.9);
      this.vfx.spawnGroundDust(groundPos, '#e0f2fe', Math.min(12, Math.round(6 + impact.strength * 4)), 10, 0.72);
      if (!fromServer) sound.playMaterialImpact('water', impact.strength);
    } else if (mat === 'mud') {
      // Mud: heavy wet splashes, displaced shallow rim, dark mud clods (no bright magma sphere)
      const depth = Math.max(0.45, Math.min(4.2, impact.radius * 0.18 * impact.strength));
      deformTerrainCrater(this.world, impact.point.x, impact.point.z, impact.radius * 0.85, depth, true);
      this.destruction.spawnDebrisBurst(impact, Math.min(10, Math.round(4 + impact.strength * 4)), this.playerPos);
      this.vfx.spawnGroundDust(groundPos, matDef.dustColor, Math.min(14, Math.round(6 + impact.strength * 5)), 9, 0.85);
      if (!fromServer) {
        sound.playMaterialImpact('mud', impact.strength);
        this.cb.onSendCrater?.(impact.point.x, impact.point.z, impact.radius * 0.85, depth, '#5c4b3a', impact.strength > 1.2 ? 3 : 1, 'mud');
      }
    } else if (mat === 'grass') {
      // Grass: push wind field outward, scatter blades + expose soil crack/pit
      this.world.forest.windUniforms.uAirPower.value = Math.max(this.world.forest.windUniforms.uAirPower.value, Math.min(2.2, impact.strength * 1.4));
      this.vfx.spawnLeafScatter(groundPos, new THREE.Vector3(0, 1, 0), Math.min(18, Math.round(6 + impact.strength * 7)));
      this.destruction.spawnDebrisBurst(impact, Math.min(8, Math.round(3 + impact.strength * 3)), this.playerPos);
      const [nx, ny, nz] = getNormalAt(impact.point.x, impact.point.z);
      this.destruction.spawnCrackDecal(groundPos, new THREE.Vector3(nx, ny, nz), impact.radius * 0.9, 'soil', dir);
      if (impact.strength >= 0.6) {
        const depth = Math.max(0.6, Math.min(7.5, impact.radius * 0.24 * impact.strength));
        deformTerrainCrater(this.world, impact.point.x, impact.point.z, impact.radius, depth, true);
        this.vfx.spawnCraterShell(groundPos, Math.max(2.4, impact.radius * 0.78), color);
        if (!fromServer) {
          this.cb.onSendCrater?.(impact.point.x, impact.point.z, impact.radius, depth, color, impact.strength > 1.3 ? 3 : impact.strength > 0.8 ? 2 : 1, 'grass');
        }
      }
      if (!fromServer) sound.playMaterialImpact('grass', impact.strength);
    } else if (mat === 'metal') {
      // Metal: sharp metallic sparks + bent plate debris + crack decal (no dirt crater)
      const [nx, ny, nz] = getNormalAt(impact.point.x, impact.point.z);
      this.destruction.spawnCrackDecal(impact.point, new THREE.Vector3(nx, ny, nz), Math.max(1.8, impact.radius * 0.55), 'metal', dir);
      this.destruction.spawnDebrisBurst(impact, Math.min(10, Math.round(4 + impact.strength * 4)), this.playerPos);
      this.vfx.spawnBurst(impact.point, matDef.sparkColor, Math.min(24, Math.round(10 + impact.strength * 9)), 18, 0.8);
      if (!fromServer) sound.playMaterialImpact('metal', impact.strength);
    } else if (mat === 'wood') {
      // Wood: directional splinters + bark dust + fracture mark
      this.destruction.spawnDebrisBurst(impact, Math.min(10, Math.round(4 + impact.strength * 4)), this.playerPos);
      this.vfx.spawnGroundDust(impact.point, matDef.dustColor, Math.min(12, Math.round(5 + impact.strength * 4)), 9, 0.8);
      this.vfx.spawnLeafScatter(impact.point, new THREE.Vector3(0, 1, 0), Math.min(12, Math.round(4 + impact.strength * 5)));
      if (!fromServer) sound.playMaterialImpact('wood', impact.strength);
    } else {
      // Rock & Soil: directional fracture cracks, heavy angular chips, dust plume & real crater deformation
      const [nx, ny, nz] = getNormalAt(impact.point.x, impact.point.z);
      this.destruction.spawnCrackDecal(groundPos, new THREE.Vector3(nx, ny, nz), Math.max(2.2, impact.radius * 1.05), mat, dir);
      this.destruction.spawnDebrisBurst(impact, Math.min(12, Math.round(4 + impact.strength * 5)), this.playerPos);
      const depth = Math.max(0.6, Math.min(9.0, impact.radius * 0.28 * impact.strength));
      deformTerrainCrater(this.world, impact.point.x, impact.point.z, impact.radius, depth, true);
      const postGy = Math.max(WATER_LEVEL - 0.15, groundHeightAt(impact.point.x, impact.point.z));
      const shellPos = new THREE.Vector3(impact.point.x, postGy + 0.08, impact.point.z);
      this.vfx.spawnCraterShell(shellPos, Math.max(2.6, impact.radius * 0.82), color);
      this.vfx.spawnGroundDust(shellPos, matDef.dustColor, Math.min(24, Math.round(8 + impact.strength * 9)), 11 + impact.strength * 5, 0.85 + impact.strength * 0.35);
      if (impact.strength >= 0.9) {
        this.vfx.spawnShockwave(shellPos, impact.radius * 1.35, color, Math.min(0.58, 0.25 + impact.strength * 0.15));
      }
      if (!fromServer) {
        sound.playMaterialImpact(mat, impact.strength);
        const stage = impact.strength >= 1.3 ? 3 : impact.strength >= 0.8 ? 2 : 1;
        this.cb.onSendCrater?.(impact.point.x, impact.point.z, impact.radius, depth, color, stage, mat);
      }
    }

    if (this.sens.cameraShake && impact.strength >= 0.65) {
      const dist = this.playerPos.distanceTo(impact.point);
      if (dist < impact.radius * 6 + 35) {
        const falloff = Math.max(0.15, 1 - dist / (impact.radius * 6 + 35));
        this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.75, 0.2 + impact.strength * 0.22) * falloff);
      }
    }

    if (!fromServer && damage > 0) {
      this.damageDestructiblesNear(impact.point, impact.radius * 1.2, damage, dir, impact.strength);
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!e.alive) continue;
        const d2 = e.pos.distanceToSquared(impact.point);
        const splashR = impact.radius * 1.05 + (e.isBoss ? 2.6 : 1.0);
        if (d2 < splashR * splashR) {
          const push = e.pos.clone().sub(impact.point);
          if (push.lengthSq() < 0.01) push.set(0, 0, -1);
          push.normalize();
          this.damageEnemy(e, damage * 0.72, impact.strength >= 0.9, push, 14 + impact.strength * 12, impact.strength >= 1.1 ? 14 : 6);
        }
      }
    }
  }

  /**
   * Backward-compatible wrapper routing environment blasts through the unified PhysicalImpact engine.
   */
  private detonateEnvironmentBlast(
    pos: THREE.Vector3,
    radius: number,
    depth: number,
    color: string,
    damage: number,
    intensity = 1.0,
    fromServer = false,
    impactDir?: THREE.Vector3
  ) {
    const mat = getMaterialAt(pos.x, pos.z);
    const dir = impactDir ? impactDir.clone() : new THREE.Vector3(0, -1, 0);
    if (intensity >= 0.85 && mat !== 'water') {
      this.vfx.spawnExplosion(pos, color, Math.min(2.0, 0.7 + intensity * 0.45));
    }
    this.applyPhysicalImpact(
      {
        point: pos.clone(),
        direction: dir,
        strength: Math.max(0.4, Math.min(2.2, Math.max(intensity, depth / 3.2))),
        radius,
        material: mat,
        attackKind: intensity >= 1.5 ? 'ultimate' : 'blast',
      },
      color,
      damage,
      fromServer
    );
  }

  private getComboRating(combo: number): 'D' | 'C' | 'B' | 'A' | 'S' | 'Z' {
    if (combo >= 24) return 'Z';
    if (combo >= 16) return 'S';
    if (combo >= 10) return 'A';
    if (combo >= 6) return 'B';
    if (combo >= 3) return 'C';
    return 'D';
  }

  public performLightAttack() {
    if (this.phase !== 'playing') return;
    if (this.attackTimer > 0.13) {
      this.queuedAttack = 'light';
      return;
    }
    this.queuedAttack = null;
    // 6-stage cinematic combo chain:
    // 1: Light Jab -> 2: Cross Follow-up -> 3: Spinning Kick -> 4: Sky-Launch Uppercut -> 5: Aerial Pursuit -> 6: Sky-to-Ground Finisher!
    this.comboStep = this.comboWindow > 0 ? (this.comboStep % 6) + 1 : 1;
    this.comboStage = this.comboStep;
    this.comboWindow = 0.92;
    this.attackTimer = this.comboStep === 6 ? 0.56 : this.comboStep === 4 ? 0.44 : 0.31;
    this.attackAnim = this.comboStep === 4 || this.comboStep === 6 ? 'heavy' : `attack${((this.comboStep - 1) % 3) + 1}`;
    sound.playSwing(this.comboStep >= 4);

    const f = this.getAimDirection();
    const mult = [1.0, 1.15, 1.45, 1.9, 1.6, 2.85][this.comboStep - 1];
    const kb = [6, 8, 14, 18, 10, 32][this.comboStep - 1];
    const reach = this.comboStep === 6 ? 7.6 : 5.6;

    if (this.comboStep === 4) {
      // Sky-Launch Uppercut: launch target AND give player upward impulse
      this.playerVel.addScaledVector(f, 10);
      this.playerVel.y = Math.max(this.playerVel.y, 13.5);
      this.grounded = false;
      this.checkMeleeHits(mult, kb, reach, 22);
      _originVec.set(this.playerPos.x + f.x * 1.6, this.playerPos.y + 1.4, this.playerPos.z + f.z * 1.6);
      this.vfx.spawnShockwave(_originVec, 5.4, '#facc15', 0.28);
      this.vfx.spawnBurst(_originVec, '#fef08a', 14, 16, 0.95);
    } else if (this.comboStep === 5) {
      // Aerial Pursuit: dash smoothly up toward nearest airborne/locked enemy
      const target = this.getLockedOrNearest(24);
      if (target) {
        const dx = target.pos.x - this.playerPos.x;
        const dy = target.pos.y - this.playerPos.y;
        const dz = target.pos.z - this.playerPos.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d > 2.8 && d < 22) {
          this.playerPos.set(
            target.pos.x - (dx / d) * 2.6,
            Math.max(groundHeightAt(target.pos.x, target.pos.z) + 0.5, target.pos.y + 0.2),
            target.pos.z - (dz / d) * 2.6
          );
          this.vfx.spawnDashLines(this.playerPos, f, '#38bdf8', 12);
        }
      } else {
        this.playerVel.addScaledVector(f, 16);
      }
      this.checkMeleeHits(mult, kb, reach, 6);
    } else if (this.comboStep === 6) {
      // Sky-to-Ground Finisher: smash target downward into terrain with real blast crater + shockwave + destructible splash!
      this.playerVel.addScaledVector(f, 14);
      this.playerVel.y = -24;
      this.checkMeleeHits(mult, kb, reach, -34);
      const tx = this.playerPos.x + f.x * 2.8;
      const tz = this.playerPos.z + f.z * 2.8;
      const gy = Math.max(WATER_LEVEL, groundHeightAt(tx, tz));
      _originVec.set(tx, gy + 0.3, tz);
      this.detonateEnvironmentBlast(_originVec, 13.5, 3.6, '#fb923c', this.profile.stats.strength * 4.8, 1.35);
      sound.playExplosion(1.15);
    } else {
      this.playerVel.addScaledVector(f, this.flying ? 12 : 9);
      this.checkMeleeHits(mult, kb, reach, 0);
    }
    this.cb.onSendComboEvent?.(this.comboStage, this.getComboRating(this.comboCount));
    this.cb.onSendCombat({
      kind: this.comboStep === 6 || this.comboStep === 4 ? 'heavy' : 'light',
      color: this.getFormAuraColor(),
      origin: [this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z],
      direction: [f.x, f.y, f.z],
    });
    this.netSyncDirty = true;
  }

  public performHeavyAttack() {
    if (this.phase !== 'playing') return;
    if (this.attackTimer > 0.16) {
      this.queuedAttack = 'heavy';
      return;
    }
    this.queuedAttack = null;
    this.attackTimer = 0.52;
    this.attackAnim = 'heavy';
    sound.playSwing(true);
    const f = this.getAimDirection();
    this.playerVel.addScaledVector(f, 16);
    this.checkMeleeHits(2.15, 28, 6.2, 16);
    this.cb.onSendCombat({
      kind: 'heavy',
      color: this.getFormAuraColor(),
      origin: [this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z],
      direction: [f.x, f.y, f.z],
    });
    this.netSyncDirty = true;
  }

  public useAbilitySlot(slotIndex: number) {
    if (this.phase !== 'playing') return;
    const id = this.profile.equippedAbilityIds[slotIndex];
    if (!id) return;
    if (id === 'aether_beam') {
      if (this.beamSlotTimeoutId) window.clearTimeout(this.beamSlotTimeoutId);
      this.setBeamHold(true);
      this.beamSlotTimeoutId = window.setTimeout(() => {
        this.beamSlotTimeoutId = 0;
        if (!this.disposed && !this.keys.has('Digit2') && !this.mobileHold.beam) {
          this.setBeamHold(false);
        }
      }, 650);
      return;
    }
    this.triggerAbility(id);
  }

  public triggerAbility(id: string) {
    const ab = ABILITIES.find((a) => a.id === id);
    if (!ab) return;
    if (this.aether < ab.cost) {
      this.showBanner('Insufficient Aether', 'Hold R to charge Aether');
      return;
    }

    this.aether -= ab.cost;
    this.cooldowns[id] = 0;
    const form = FORM_LIST.find((f) => f.id === this.activeForm) || FORM_LIST[0];
    const fScale = form.powerScale;
    const powerColor = this.activeForm === 'base' ? ab.color : form.auraColor;
    const baseDmg = this.profile.stats.aetherPower * 5.2 * ab.damageMult * form.statMult;
    const origin = _originVec.set(this.playerPos.x, this.playerPos.y + 1.35, this.playerPos.z);
    const scaledRange = Math.min(280, ab.range * (1 + (fScale - 1) * 0.45));
    const aim = this.resolveAimTarget(Math.max(150, scaledRange + 45));
    const dir = aim.directionFromPlayer.clone();

    // Rotate character horizontally to face the exact targeted point when attacking
    if (ab.type !== 'shield' && ab.type !== 'shockwave') {
      this.faceHorizontalPoint(aim.point);
    }

    if (ab.type === 'beam' || ab.type === 'ultimate') {
      const isUlt = ab.type === 'ultimate';
      this.attackAnim = 'beam';
      this.attackTimer = isUlt ? 1.1 : 0.85;
      const rad = (isUlt ? 6.8 : 2.75) * fScale;
      const len = scaledRange;
      const muzzle = origin.clone().addScaledVector(dir, 1.6);
      this.vfx.spawnBeam(muzzle, dir, len, rad, powerColor, isUlt ? 1.65 : 1.05);
      // Ground pressure ring & dust beneath caster
      this.vfx.spawnGroundDust(
        this.playerPos,
        isUlt ? '#fde047' : '#cbd5e1',
        Math.min(34, Math.round((isUlt ? 24 : 14) * fScale)),
        (isUlt ? 22 : 14) * Math.sqrt(fScale),
        Math.min(3.0, (isUlt ? 1.5 : 1.1) * fScale)
      );
      this.vfx.spawnShockwave(muzzle, (isUlt ? 16 : 9.5) * fScale, '#ffffff', isUlt ? 0.56 : 0.38, dir);
      this.vfx.spawnShockwave(muzzle, (isUlt ? 24 : 14) * fScale, powerColor, isUlt ? 0.72 : 0.48, dir);
      if (isUlt) {
        this.vfx.spawnExplosion(muzzle, powerColor, Math.min(3.4, 1.65 * fScale));
      }
      this.shakeAmp = Math.min(1.25, (isUlt ? 0.82 : 0.44) * Math.sqrt(fScale));
      sound.playBeam(isUlt);

      // Immediate beam cylinder hit detection matching exact visual beam radius
      for (const e of this.enemies) {
        if (!e.alive) continue;
        _tmpVec.set(e.pos.x, e.pos.y + 1.2, e.pos.z).sub(muzzle);
        const proj = _tmpVec.dot(dir);
        if (proj > 0 && proj < len) {
          const perp = _tmpVec2.copy(_tmpVec).addScaledVector(dir, -proj).length();
          if (perp < rad + (e.isBoss ? 3.8 : 2.2)) {
            this.damageEnemy(e, baseDmg, true, dir, 22 + 10 * fScale);
          }
        }
      }
      const shBeamHit = this.shenron.checkBeamHit(muzzle, dir, len, rad);
      if (shBeamHit) {
        this.damageShenron(baseDmg, shBeamHit);
      }
      _tmpVec.copy(muzzle).addScaledVector(dir, Math.min(len, aim.distance));
      // Colossal blast crater & deformation at target / beam impact point
      this.detonateEnvironmentBlast(
        _tmpVec,
        Math.min(34, (isUlt ? 24 : 15) * fScale),
        Math.min(9.0, (isUlt ? 6.5 : 3.8) * fScale),
        powerColor,
        baseDmg,
        Math.min(2.6, (isUlt ? 2.0 : 1.35) * fScale),
        false,
        dir
      );
      if (isUlt) {
        this.vfx.spawnExplosion(_tmpVec, powerColor, Math.min(3.8, 2.1 * fScale));
      }
      sound.playExplosion(isUlt ? 1.6 : 1.15);
    } else if (ab.type === 'sphere') {
      this.attackAnim = 'beam';
      this.attackTimer = 0.52;
      const orbRad = 3.8 * fScale;
      _tmpVec.copy(origin).addScaledVector(dir, 1.8 + orbRad * 0.45);
      this.vfx.spawnProjectile(_tmpVec, dir, 56 + (fScale - 1) * 14, orbRad, powerColor, baseDmg, true);
      this.vfx.spawnShockwave(_tmpVec, 9.0 * fScale, powerColor, 0.36, dir);
      this.vfx.spawnShockwave(_tmpVec, 6.2 * fScale, '#ffffff', 0.26, dir);
      this.vfx.spawnLightningArc(_tmpVec, powerColor, Math.min(8, Math.round(3 + fScale)), Math.min(22, 3.8 * fScale));
      this.shakeAmp = Math.min(0.85, 0.26 * Math.sqrt(fScale));
      sound.playKiBlast();
      sound.playPowerAuraBurst(0.85);
    } else if (ab.type === 'rapid') {
      this.attackAnim = 'attack1';
      this.attackTimer = 0.65;
      const shots = 10;
      for (let i = 0; i < shots; i++) {
        const tid = window.setTimeout(() => {
          if (this.disposed) return;
          const liveAim = this.resolveAimTarget(180);
          const d = liveAim.directionFromPlayer.clone();
          d.x += (Math.random() - 0.5) * 0.05;
          d.y += (Math.random() - 0.5) * 0.04;
          d.normalize();
          this.faceHorizontalPoint(liveAim.point);
          const isFinisher = i === shots - 1;
          const shotColor = isFinisher ? '#ffffff' : i % 2 === 0 ? powerColor : '#fef08a';
          const shotRad = (isFinisher ? 2.85 : 1.28) * fScale;
          _originVec.set(this.playerPos.x, this.playerPos.y + 1.4, this.playerPos.z).addScaledVector(d, 1.3 + shotRad * 0.2);
          this.vfx.spawnProjectile(_originVec, d, isFinisher ? 74 : 92, shotRad, shotColor, isFinisher ? baseDmg * 2.2 : baseDmg, true);
          this.vfx.spawnBurst(_originVec, shotColor, isFinisher ? 18 : 8, 12, Math.min(2.2, shotRad * 0.65));
          this.vfx.spawnShockwave(_originVec, shotRad * 3.8, shotColor, 0.22, d);
          sound.playKiBlast();
        }, i * 48);
        this.rapidTimeouts.push(tid);
      }
    } else if (ab.type === 'shockwave') {
      this.attackAnim = 'transform';
      this.attackTimer = 0.62;
      const domeRange = Math.min(95, ab.range * fScale * 0.85);
      this.shakeAmp = Math.min(1.15, 0.68 * Math.sqrt(fScale));
      this.vfx.spawnExplosion(origin, powerColor, Math.min(3.5, 2.0 * fScale));
      this.vfx.spawnShockwave(this.playerPos, domeRange * 1.4, '#ffffff', 0.62);
      this.vfx.spawnShockwave(this.playerPos, domeRange * 1.85, powerColor, 0.82);
      this.vfx.spawnGroundDust(this.playerPos, '#e2e8f0', Math.min(34, Math.round(24 * fScale)), 20 * Math.sqrt(fScale), Math.min(3.0, 1.4 * fScale));
      this.vfx.spawnLightningArc(origin, '#ffffff', Math.min(10, Math.round(5 + fScale * 2)), Math.min(30, 7.2 * fScale));
      sound.playExplosion(1.45);
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const d2 = e.pos.distanceToSquared(this.playerPos);
        if (d2 < domeRange * domeRange) {
          const push = e.pos.clone().sub(this.playerPos).normalize();
          this.damageEnemy(e, baseDmg, true, push, 42 + 12 * fScale);
        }
      }
      if (this.shenron.checkSphereHit(this.playerPos, domeRange)) {
        this.damageShenron(baseDmg);
      }
      this.detonateEnvironmentBlast(
        this.playerPos,
        Math.min(34, Math.max(16, domeRange * 0.72)),
        Math.min(8.5, 4.4 * fScale),
        powerColor,
        baseDmg * 0.9,
        Math.min(2.5, 1.6 * fScale)
      );
    } else if (ab.type === 'teleport') {
      this.vfx.spawnDashLines(origin, dir, powerColor, Math.min(28, Math.round(18 + fScale * 4)));
      this.vfx.spawnShockwave(origin, 9.5 * fScale, '#ffffff', 0.34, dir);
      this.vfx.spawnShockwave(origin, 13 * fScale, powerColor, 0.42);
      this.vfx.spawnLightningArc(origin, powerColor, Math.min(8, Math.round(4 + fScale)), Math.min(22, 4.2 * fScale));
      const blinkRange = Math.min(95, ab.range * Math.min(1.8, 1 + (fScale - 1) * 0.5));
      const aimedEnemy =
        aim.enemyId ? this.enemies.find((e) => e.id === aim.enemyId && e.alive) || null : this.lockedTargetId ? this.getLockedOrNearest(65) : null;
      if (aimedEnemy && aimedEnemy.pos.distanceToSquared(this.playerPos) <= (blinkRange + 20) ** 2) {
        const destX = aimedEnemy.pos.x - Math.sin(aimedEnemy.yaw) * 3.4;
        const destZ = aimedEnemy.pos.z - Math.cos(aimedEnemy.yaw) * 3.4;
        const destY = Math.max(aimedEnemy.pos.y + 0.25, groundHeightAt(destX, destZ) + 0.25);
        this.playerPos.set(destX, destY, destZ);
        this.damageEnemy(aimedEnemy, baseDmg, true, dir, 22 * fScale);
      } else {
        const stepDist = Math.min(blinkRange, Math.max(4, aim.distance - 2.2));
        _tmpVec.copy(origin).addScaledVector(dir, stepDist);
        for (let bi = 0; bi < this.world.cameraColliders.length; bi++) {
          if (this.world.cameraColliders[bi].containsPoint(_tmpVec)) {
            _tmpVec.copy(origin).addScaledVector(dir, Math.max(2, stepDist * 0.55));
            break;
          }
        }
        const safeY = Math.max(groundHeightAt(_tmpVec.x, _tmpVec.z) + 0.4, WATER_LEVEL + 0.5);
        this.playerPos.set(_tmpVec.x, Math.max(_tmpVec.y - 1.1, safeY), _tmpVec.z);
      }
      _originVec.set(this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z);
      this.vfx.spawnDashLines(_originVec, dir, powerColor, 20);
      this.vfx.spawnShockwave(_originVec, 11 * fScale, powerColor, 0.38);
      this.vfx.spawnShockwave(_originVec, 7.5 * fScale, '#ffffff', 0.28, dir);
      this.vfx.spawnLightningArc(_originVec, powerColor, Math.min(8, Math.round(4 + fScale)), Math.min(22, 4.4 * fScale));
      for (const e of this.enemies) {
        if (!e.alive || e === aimedEnemy) continue;
        const r = 8 * fScale;
        if (e.pos.distanceToSquared(this.playerPos) < r * r) {
          this.damageEnemy(e, baseDmg * 0.75, true, dir, 18);
        }
      }
      sound.playTeleport();
    } else if (ab.type === 'shield') {
      this.shieldTimer = 10.0;
      this.playerRig.shieldMesh.visible = true;
      const blastR = 14 * fScale;
      this.vfx.spawnShockwave(origin, blastR, powerColor, 0.56);
      this.vfx.spawnShockwave(origin, blastR * 0.75, '#ffffff', 0.4);
      this.vfx.spawnShockwave(origin, blastR * 0.55, powerColor, 0.3, dir);
      this.vfx.spawnBurst(origin, powerColor, Math.min(34, Math.round(20 * fScale)), 15 * Math.sqrt(fScale), Math.min(2.2, 0.95 * fScale));
      this.vfx.spawnLightningArc(origin, powerColor, Math.min(8, Math.round(3 + fScale)), Math.min(20, 3.8 * fScale));
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (e.pos.distanceToSquared(this.playerPos) < blastR * blastR) {
          const push = e.pos.clone().sub(this.playerPos).normalize();
          this.damageEnemy(e, baseDmg * 0.5 + 80 * fScale, true, push, 34);
        }
      }
      sound.playChime();
    } else if (ab.type === 'aerial') {
      this.attackAnim = 'heavy';
      this.attackTimer = 0.52;
      this.shakeAmp = Math.min(0.95, 0.44 * Math.sqrt(fScale));
      const strikeRange = Math.min(72, ab.range * Math.min(1.8, 1 + (fScale - 1) * 0.45));
      const aimedEnemy =
        aim.enemyId && aim.distance <= strikeRange
          ? this.enemies.find((e) => e.id === aim.enemyId && e.alive) || null
          : this.lockedTargetId
            ? this.getLockedOrNearest(strikeRange)
            : null;
      if (aimedEnemy) {
        const destX = aimedEnemy.pos.x - dir.x * 2.2;
        const destZ = aimedEnemy.pos.z - dir.z * 2.2;
        this.playerPos.set(destX, Math.max(aimedEnemy.pos.y, groundHeightAt(destX, destZ)), destZ);
        this.damageEnemy(aimedEnemy, baseDmg, true, dir, 36 + 10 * fScale);
      } else {
        this.playerVel.addScaledVector(dir, 36 + 10 * fScale);
        this.checkMeleeHits(ab.damageMult * fScale, 32, 9.5 * Math.min(1.8, fScale));
      }
      _originVec.set(this.playerPos.x + dir.x * 1.8, this.playerPos.y + 1.25, this.playerPos.z + dir.z * 1.8);
      const gyStrike = groundHeightAt(_originVec.x, _originVec.z);
      if (_originVec.y - gyStrike < 12) {
        this.detonateEnvironmentBlast(
          new THREE.Vector3(_originVec.x, gyStrike + 0.15, _originVec.z),
          Math.min(30, 12.5 * fScale),
          Math.min(7.5, 3.2 * fScale),
          powerColor,
          baseDmg * 0.85,
          Math.min(2.2, 1.35 * fScale)
        );
      } else {
        this.vfx.spawnExplosion(_originVec, powerColor, Math.min(3.0, 1.55 * fScale));
      }
      this.vfx.spawnShockwave(_originVec, 12.5 * fScale, '#fde047', 0.42, dir);
      this.vfx.spawnShockwave(this.playerPos, 9.5 * fScale, '#ffffff', 0.34, dir);
      this.vfx.spawnDashLines(this.playerPos, dir, '#fde047', 18);
      this.vfx.spawnLightningArc(_originVec, powerColor, Math.min(8, Math.round(3 + fScale)), Math.min(22, 4.4 * fScale));
      sound.playExplosion(1.1);
      sound.playHit(true);
    }

    this.cb.onSendCombat({
      kind: ab.type,
      abilityId: ab.id,
      color: ab.color,
      origin: [origin.x, origin.y, origin.z],
      direction: [dir.x, dir.y, dir.z],
    });
  }

  private executeShenronBreath(origin: THREE.Vector3, dir: THREE.Vector3, phase: 1 | 2 | 3, duration: number) {
    const beamLen = 290;
    const beamRad = 7.5 + phase * 1.4;
    this.vfx.spawnBeam(origin, dir, beamLen, beamRad, phase === 3 ? '#ef4444' : '#22c55e', duration);
    sound.playBeam(true);
    this.shakeAmp = Math.max(this.shakeAmp, 0.8);
    // Multi-tick sustained breath beam damage check + ground blast crater
    const ticks = 4;
    for (let tk = 0; tk < ticks; tk++) {
      const tid = window.setTimeout(() => {
        if (this.disposed) return;
        _tmpVec.set(this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z).sub(origin);
        const proj = _tmpVec.dot(dir);
        if (proj > 0 && proj < beamLen + 20) {
          const perp = _tmpVec2.copy(_tmpVec).addScaledVector(dir, -proj).length();
          if (perp < beamRad + 2.8 && !this.dodging) {
            const dmg = Math.round((85 + phase * 18) * (this.shieldTimer > 0 ? 0.2 : 1) * (this.blocking ? 0.45 : 1));
            this.hp = Math.max(0, this.hp - dmg);
            this.hitTimer = 0.24;
            this.playerVel.addScaledVector(dir, 14);
            this.spawnFloatingDamage(this.playerPos.clone().add(new THREE.Vector3(0, 2.4, 0)), `-${dmg} BREATH`, '#4ade80', true);
          }
        }
      }, tk * Math.round((duration * 750) / ticks));
      this.breathTimeouts.push(tid);
    }
    _tmpVec.copy(origin).addScaledVector(dir, 130);
    const gy = groundHeightAt(_tmpVec.x, _tmpVec.z);
    this.detonateEnvironmentBlast(new THREE.Vector3(_tmpVec.x, gy + 0.2, _tmpVec.z), 22, 4.8, '#22c55e', 0, 1.8, false, dir);
  }

  private executeShenronMeteor(origin: THREE.Vector3, targets: THREE.Vector3[], phase: 1 | 2 | 3) {
    sound.playKiBlast();
    const dmg = 115 + phase * 22;
    const rad = 3.2 + phase * 0.45;
    for (const tgt of targets) {
      const dir = tgt.clone().sub(origin).normalize();
      this.vfx.spawnProjectile(origin, dir, 56 + phase * 6, rad, phase === 3 ? '#f59e0b' : '#22c55e', dmg, false);
    }
  }

  private executeShenronThunder(pts: THREE.Vector3[], phase: 1 | 2 | 3) {
    sound.playThunder(1.0);
    for (const pt of pts) {
      const skyTop = pt.clone().add(new THREE.Vector3(0, 115, 0));
      this.vfx.spawnLightningArc(skyTop, '#4ade80', 5, 30);
      this.vfx.spawnExplosion(pt, '#22c55e', 1.85);
      this.vfx.spawnShockwave(pt, 18, '#fde047', 0.52);
      if (pt.distanceTo(this.playerPos) < 12 && !this.dodging) {
        const dmg = Math.round((150 + phase * 28) * (this.shieldTimer > 0 ? 0.2 : 1));
        this.hp = Math.max(0, this.hp - dmg);
        this.hitTimer = 0.24;
        this.spawnFloatingDamage(this.playerPos.clone().add(new THREE.Vector3(0, 2.4, 0)), `-${dmg} THUNDER`, '#4ade80', true);
      }
    }
    if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, 0.72);
  }

  private executeShenronSerpentStorm(origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) {
    sound.playThunder(0.9);
    sound.playDragonRoar(0.85);
    this.vfx.spawnShockwave(origin, radius, '#86efac', 0.95);
    this.vfx.spawnGroundDust(this.playerPos, '#a3e635', 22, 24, 1.4);
    this.shenronWindPushTimer = 2.6;
    if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, 0.65);
    const dist = origin.distanceTo(this.playerPos);
    if (dist < radius && !this.dodging) {
      const push = this.playerPos.clone().sub(origin).normalize();
      this.playerVel.addScaledVector(push, 36 + phase * 8);
      this.playerVel.y = Math.max(this.playerVel.y, 14);
      const dmg = Math.round((100 + phase * 18) * (this.shieldTimer > 0 ? 0.2 : 1));
      this.hp = Math.max(0, this.hp - dmg);
      this.spawnFloatingDamage(this.playerPos.clone().add(new THREE.Vector3(0, 2.4, 0)), `-${dmg} STORM`, '#86efac', false);
    }
  }

  private executeShenronRoar(origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) {
    this.vfx.spawnShockwave(origin, radius, '#22c55e', 0.95);
    this.vfx.spawnShockwave(origin, radius * 0.72, '#fde047', 0.72);
    sound.playDragonRoar(1.2);
    sound.playThunder(1.0);
    sound.playExplosion(1.4);
    if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, 0.88);
    const dist = origin.distanceTo(this.playerPos);
    if (dist < radius && !this.dodging) {
      const push = this.playerPos.clone().sub(origin).normalize();
      this.playerVel.addScaledVector(push, 32 + phase * 6);
      this.playerVel.y = Math.max(this.playerVel.y, 14);
      const dmg = Math.round((135 + phase * 22) * (this.shieldTimer > 0 ? 0.2 : 1));
      this.hp = Math.max(0, this.hp - dmg);
      this.spawnFloatingDamage(this.playerPos.clone().add(new THREE.Vector3(0, 2.4, 0)), `-${dmg} ROAR`, '#fde047', true);
    }
  }

  private executeShenronDivineExplosion(origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) {
    sound.playExplosion(1.9);
    sound.playDragonRoar(1.15);
    sound.playThunder(1.0);
    this.vfx.spawnExplosion(origin, '#4ade80', 4.6);
    this.vfx.spawnShockwave(origin, radius, '#22c55e', 1.25);
    this.vfx.spawnShockwave(origin, radius * 0.65, '#fde047', 0.9);
    this.vfx.spawnLightningArc(origin, '#86efac', 7, 52);
    if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, 1.1);
    const gy = groundHeightAt(this.playerPos.x, this.playerPos.z);
    this.detonateEnvironmentBlast(new THREE.Vector3(this.playerPos.x, gy + 0.3, this.playerPos.z), 28, 3.8, '#22c55e', 0, 1.9, false);
    const dist = origin.distanceTo(this.playerPos);
    if (dist < radius && !this.dodging) {
      const push = this.playerPos.clone().sub(origin).normalize();
      this.playerVel.addScaledVector(push, 42);
      this.playerVel.y = Math.max(this.playerVel.y, 18);
      const dmg = Math.round((215 + phase * 35) * (this.shieldTimer > 0 ? 0.2 : 1) * (this.blocking ? 0.5 : 1));
      this.hp = Math.max(0, this.hp - dmg);
      this.spawnFloatingDamage(this.playerPos.clone().add(new THREE.Vector3(0, 2.6, 0)), `-${dmg} DIVINE`, '#4ade80', true);
    }
  }

  public syncShenronState(state: ShenronNetSync, summonedBy?: string) {
    this.shenron.setRemoteAuthority(Boolean(this.mpConnected && this.remotes.size > 0 && state.phase === 'active'));
    if (summonedBy && state.phase === 'summoning') {
      this.shenronIntroTimer = 8.4;
      this.showBanner('THE SKY RENDS OPEN...', `${summonedBy} summoned SHENRON!`);
    }
    this.shenron.applyNetworkState(state);
  }

  public handleRemoteShenronAttack(ev: ShenronAttackPayload) {
    const origin = ev.origin ? new THREE.Vector3(ev.origin[0], ev.origin[1], ev.origin[2]) : this.shenron.getArenaCenter();
    const dir = ev.direction ? new THREE.Vector3(ev.direction[0], ev.direction[1], ev.direction[2]).normalize() : new THREE.Vector3(0, -0.3, 1);
    const targets = ev.targets ? ev.targets.map((t) => new THREE.Vector3(t[0], t[1], t[2])) : [];
    const radius = ev.radius || 140;
    if (ev.kind === 'dragon_breath') this.executeShenronBreath(origin, dir, ev.phase, 2.2);
    else if (ev.kind === 'dragon_meteor') this.executeShenronMeteor(origin, targets, ev.phase);
    else if (ev.kind === 'dragon_thunder') this.executeShenronThunder(targets, ev.phase);
    else if (ev.kind === 'serpent_storm') this.executeShenronSerpentStorm(origin, radius, ev.phase);
    else if (ev.kind === 'ancient_roar') this.executeShenronRoar(origin, radius, ev.phase);
    else if (ev.kind === 'divine_explosion') this.executeShenronDivineExplosion(origin, radius, ev.phase);
  }

  public summonShenron() {
    if (this.phase !== 'playing') return;
    if (!this.shenron.triggerSummon(this.playerPos)) {
      if (this.shenron.isBossActive()) {
        this.showBanner('Shenron is already here!', 'Defeat the Eternal Dragon!');
      } else {
        this.showBanner('Dragon Balls Missing', `${this.shenron.getCollectedCount()}/7 collected — Follow the radar blips!`);
      }
    }
  }

  private damageShenron(amount: number, hitPos?: THREE.Vector3) {
    if (!this.shenron.isBossActive()) return;
    const res = this.shenron.damage(amount);
    const pos = hitPos || res.hitPos;
    this.spawnFloatingDamage(pos.clone().add(new THREE.Vector3(0, 5, 0)), `${Math.round(amount)}`, '#fde047', true);
    this.vfx.spawnBurst(pos, '#4ade80', 10, 14, 1.1);
    sound.playHit(true);
    this.comboCount++;
    this.comboTimer = 3.2;
    this.cb.onSendBossHit('shenron_boss', Math.round(amount));
  }

  public tryInteract() {
    if (this.shenron.tryCollectNear(this.playerPos, 7.5)) return;
    const npc = this.findNearestNpc(8.5);
    if (npc) {
      sound.playUiClick();
      this.cb.onNpcInteract(npc);
    }
  }

  public setMobileMove(x: number, y: number) {
    const js = this.sens.mobileJoystickSensitivity || 1.0;
    this.mobileMove.x = THREE.MathUtils.clamp(x * js, -1, 1);
    this.mobileMove.y = THREE.MathUtils.clamp(y * js, -1, 1);
  }

  public addCameraDelta(dx: number, dy: number) {
    const ts = (this.sens.mobileTouchSensitivity || 1.0) * 1.4;
    const inv = this.sens.invertY ? -1 : 1;
    this.camYaw -= dx * this.sensitivity * ts;
    this.camPitch = THREE.MathUtils.clamp(
      this.camPitch + dy * this.sensitivity * ts * (this.sens.verticalSensitivity || 1.0) * inv,
      -0.55,
      1.12
    );
  }

  public setMobileHold(action: string, active: boolean) {
    this.mobileHold[action] = active;
  }

  private getAppearanceKey(app?: Record<string, unknown>): string {
    if (!app) return 'default';
    return [
      app.gender ?? 'masculine',
      app.faceIndex ?? 0,
      app.skinTone ?? '#f1c29b',
      app.hairStyle ?? 'spiky',
      app.hairColor ?? '#18181b',
      app.eyeColor ?? '#0284c7',
      app.outfit ?? 'gi',
      app.primaryColor ?? '#2563eb',
      app.secondaryColor ?? '#0f172a',
      app.accentColor ?? '#38bdf8',
      app.accessory ?? 'none',
      app.auraColor ?? '#38bdf8',
    ].join('|');
  }

  private createRemoteRig(p: NetPlayerState): { rig: CharacterRig; instinctRing: THREE.Mesh; instinctRingMat: THREE.MeshBasicMaterial } {
    const rig = createCharacterModel(
      {
        gender: (p.appearance?.gender as CharacterProfile['appearance']['gender']) || 'masculine',
        faceIndex: Number(p.appearance?.faceIndex || 0),
        skinTone: String(p.appearance?.skinTone || '#f1c29b'),
        hairStyle: (p.appearance?.hairStyle as CharacterProfile['appearance']['hairStyle']) || 'spiky',
        hairColor: String(p.appearance?.hairColor || '#18181b'),
        eyeColor: String(p.appearance?.eyeColor || '#0284c7'),
        outfit: (p.appearance?.outfit as CharacterProfile['appearance']['outfit']) || 'gi',
        primaryColor: String(p.appearance?.primaryColor || '#2563eb'),
        secondaryColor: String(p.appearance?.secondaryColor || '#0f172a'),
        accentColor: String(p.appearance?.accentColor || '#38bdf8'),
        accessory: (p.appearance?.accessory as CharacterProfile['appearance']['accessory']) || 'none',
        auraColor: String(p.appearance?.auraColor || '#38bdf8'),
      },
      this.tex.toonGradient,
      1.0
    );
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#22d3ee',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const instinctRing = new THREE.Mesh(this.instinctRingGeo, ringMat);
    instinctRing.position.y = 1.05;
    instinctRing.rotation.x = Math.PI / 2;
    instinctRing.visible = false;
    rig.root.add(instinctRing);
    if (p.form) {
      applyFormToRig(rig, p.form as FormId);
    }
    return { rig, instinctRing, instinctRingMat: ringMat };
  }

  public setRemotePlayers(players: NetPlayerState[]) {
    const nextIds = new Set(players.map((p) => p.id));
    for (const id of Array.from(this.remotes.keys())) {
      if (!nextIds.has(id)) {
        this.removeRemotePlayer(id);
      }
    }
    for (const p of players) {
      this.upsertRemotePlayer(p);
    }
  }

  public clearRemotePlayers() {
    for (const id of Array.from(this.remotes.keys())) {
      this.removeRemotePlayer(id);
    }
  }

  public upsertRemotePlayer(p: NetPlayerState) {
    const appKey = this.getAppearanceKey(p.appearance);
    const now = performance.now();
    let existing = this.remotes.get(p.id);
    if (!existing) {
      const { rig, instinctRing, instinctRingMat } = this.createRemoteRig(p);
      rig.root.position.set(p.x, p.y, p.z);
      rig.root.rotation.y = p.ry;
      this.scene.add(rig.root);
      existing = {
        id: p.id,
        state: p,
        rig,
        targetPos: new THREE.Vector3(p.x, p.y, p.z),
        targetYaw: p.ry,
        currentPos: new THREE.Vector3(p.x, p.y, p.z),
        currentYaw: p.ry,
        appearanceKey: appKey,
        lastNetTime: now,
        beamActive: false,
        instinctRing,
        instinctRingMat,
      };
      this.remotes.set(p.id, existing);
    } else {
      const merged: NetPlayerState = { ...existing.state, ...p, name: p.name || existing.state.name };
      existing.state = merged;
      if (typeof p.x === 'number' && typeof p.y === 'number' && typeof p.z === 'number') {
        existing.targetPos.set(p.x, p.y, p.z);
      }
      if (typeof p.ry === 'number') existing.targetYaw = p.ry;
      existing.lastNetTime = now;

      if (appKey !== existing.appearanceKey && p.appearance) {
        if (existing.instinctRingMat) existing.instinctRingMat.dispose();
        this.scene.remove(existing.rig.root);
        const rebuilt = this.createRemoteRig(merged);
        rebuilt.rig.root.position.copy(existing.currentPos);
        rebuilt.rig.root.rotation.y = existing.currentYaw;
        this.scene.add(rebuilt.rig.root);
        existing.rig = rebuilt.rig;
        existing.instinctRing = rebuilt.instinctRing;
        existing.instinctRingMat = rebuilt.instinctRingMat;
        existing.appearanceKey = appKey;
      } else if (merged.form && merged.form !== existing.rig.currentForm) {
        applyFormToRig(existing.rig, merged.form as FormId);
      }
    }
  }

  public updateRemoteState(partial: Partial<NetPlayerState> & { id: string }) {
    const r = this.remotes.get(partial.id);
    if (!r) return;
    r.state = { ...r.state, ...partial };
    if (typeof partial.x === 'number' && typeof partial.y === 'number' && typeof partial.z === 'number') {
      r.targetPos.set(partial.x, partial.y, partial.z);
      // Snap only if teleported far away so players never slide across the whole map
      if (r.currentPos.distanceToSquared(r.targetPos) > 45 * 45) {
        r.currentPos.copy(r.targetPos);
      }
    }
    if (typeof partial.ry === 'number') r.targetYaw = partial.ry;
    if (partial.form && partial.form !== r.rig.currentForm) {
      applyFormToRig(r.rig, partial.form as FormId);
    }
    r.lastNetTime = performance.now();
  }

  public removeRemotePlayer(id: string) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.vfx.stopContinuousBeam(`remote_${id}`);
    if (r.instinctRingMat) r.instinctRingMat.dispose();
    this.scene.remove(r.rig.root);
    this.remotes.delete(id);
  }

  public syncBossState(bossId: string, state: { hp: number; maxHp: number; alive: boolean }) {
    const b = this.enemies.find((e) => e.id === bossId);
    if (!b) return;
    b.hp = state.hp;
    b.maxHp = state.maxHp;
    b.alive = state.alive;
    b.rig.root.visible = state.alive;
  }

  public handleRemoteCombat(ev: { id?: string; kind: string; color: string; origin?: number[]; direction?: number[] }) {
    const remote = ev.id ? this.remotes.get(ev.id) : undefined;
    if (remote) {
      if (ev.kind === 'heavy' || ev.kind === 'ultimate') {
        remote.remoteAnim = 'heavy';
        remote.remoteAnimTimer = 0.52;
      } else if (ev.kind === 'beam') {
        remote.remoteAnim = 'beam';
        remote.remoteAnimTimer = 0.65;
      } else if (ev.kind === 'transform') {
        remote.remoteAnim = 'transform';
        remote.remoteAnimTimer = 0.72;
      } else if (ev.kind === 'light' || ev.kind === 'sphere' || ev.kind === 'rapid' || ev.kind === 'aerial') {
        remote.remoteAnim = 'attack1';
        remote.remoteAnimTimer = 0.34;
      }
    }
    if (!ev.origin) return;
    const orig = new THREE.Vector3(ev.origin[0], ev.origin[1], ev.origin[2]);
    const dir = ev.direction ? new THREE.Vector3(ev.direction[0], ev.direction[1], ev.direction[2]).normalize() : new THREE.Vector3(0, 0, -1);
    if (ev.kind === 'beam' || ev.kind === 'ultimate') {
      this.vfx.spawnBeam(orig, dir, 60, ev.kind === 'ultimate' ? 2.2 : 1.0, ev.color, 0.55);
    } else if (ev.kind === 'sphere' || ev.kind === 'rapid') {
      this.vfx.spawnProjectile(orig, dir, 48, 1.1, ev.color, 0, false);
    } else if (ev.kind === 'shockwave' || ev.kind === 'transform') {
      this.vfx.spawnShockwave(orig, 14, ev.color, 0.5);
    } else if (ev.kind === 'teleport') {
      this.vfx.spawnDashLines(orig, dir, ev.color, 8);
    } else if (ev.kind === 'heavy') {
      this.vfx.spawnBurst(orig, ev.color, 8, 10, 0.75);
    }
  }

  public showBanner(text: string, sub?: string) {
    this.bannerText = text;
    this.bannerSub = sub || null;
    this.bannerTimer = 2.8;
    this.cb.onBanner(text, sub);
  }

  private getFormAuraColor(): string {
    const form = FORM_LIST.find((f) => f.id === this.activeForm);
    return form ? form.auraColor : this.profile.appearance.auraColor;
  }

  private getFormPowerScale(): number {
    const form = FORM_LIST.find((f) => f.id === this.activeForm);
    return form ? form.powerScale : 1.0;
  }

  /** Ensures existing saved profiles immediately receive the expanded legendary Energy meter */
  private upgradeEnergyPool() {
    const sp = SPECIES_LIST.find((s) => s.id === this.profile.species);
    const basePool = sp?.bonuses.maxAether ?? 420;
    const minForLevel = basePool + Math.max(0, this.profile.level - 1) * 45;
    if (this.profile.stats.maxAether < minForLevel) {
      this.profile.stats.maxAether = minForLevel;
    }
    if (this.profile.stats.maxStamina < 180) {
      this.profile.stats.maxStamina = 180;
    }
  }

  private faceHorizontalPoint(pt: THREE.Vector3) {
    const dx = pt.x - this.playerPos.x;
    const dz = pt.z - this.playerPos.z;
    if (dx * dx + dz * dz > 0.04) {
      this.playerYaw = Math.atan2(dx, dz);
    }
  }

  /**
   * Single central viewport-center raycast aiming system.
   * Uses active camera NDC (0, 0), excludes the player rig/VFX/clouds,
   * and returns the exact 3D world point (enemy, destructible, obstacle, terrain, or far sky).
   */
  public resolveAimTarget(maxRange = 180, into?: AimResult): AimResult {
    this.camera.updateMatrixWorld();
    _aimOrig.set(this.playerPos.x, this.playerPos.y + 1.35, this.playerPos.z);

    // Optional lock-on smoothly centers aim on locked enemy's torso
    if (this.lockedTargetId) {
      const locked = this.enemies.find((e) => e.id === this.lockedTargetId && e.alive);
      if (locked) {
        _aimHitPt.set(locked.pos.x, locked.pos.y + (locked.isBoss ? 2.1 : 1.15), locked.pos.z);
        _aimDir.copy(_aimHitPt).sub(_aimOrig);
        const dist = _aimDir.length();
        if (dist > 0.01) _aimDir.multiplyScalar(1 / dist);
        else _aimDir.set(0, 0, -1);
        const canHit = dist <= 90;
        const inMeleeRange = dist <= (locked.isBoss ? 8.5 : 6.2);
        if (into) {
          into.point.copy(_aimHitPt);
          into.directionFromPlayer.copy(_aimDir);
          into.distance = dist;
          into.kind = 'enemy';
          into.enemyId = locked.id;
          into.targetName = locked.name;
          into.canHit = canHit;
          into.inMeleeRange = inMeleeRange;
          return into;
        }
        return {
          point: _aimHitPt.clone(),
          directionFromPlayer: _aimDir.clone(),
          distance: dist,
          kind: 'enemy',
          enemyId: locked.id,
          targetName: locked.name,
          canHit,
          inMeleeRange,
        };
      }
      this.lockedTargetId = null;
    }

    // Center-screen viewport ray (NDC 0, 0) using active camera world matrix
    this.raycaster.setFromCamera(_centerNdc, this.camera);
    const ray = this.raycaster.ray;
    const minCamDist = this.camMode === 'third' ? Math.max(0.5, this.camera.position.distanceTo(_aimOrig) - 0.8) : 0.4;

    let bestCamDist = maxRange + minCamDist;
    let bestKind: AimResult['kind'] = 'sky';
    let bestEnemyId: string | null = null;
    let bestName: string | null = null;
    _aimHitPt.copy(ray.origin).addScaledVector(ray.direction, bestCamDist);

    // 1. Living Enemies & Bosses (fast accurate sphere intersection, excludes dead/player)
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const rad = e.isBoss ? 3.1 : 1.45;
      _aimSphere.center.set(e.pos.x, e.pos.y + (e.isBoss ? 2.1 : 1.15), e.pos.z);
      _aimSphere.radius = rad;
      if (ray.intersectSphere(_aimSphere, _aimSphereHit)) {
        const d = ray.origin.distanceTo(_aimSphereHit);
        if (d >= minCamDist && d < bestCamDist) {
          bestCamDist = d;
          bestKind = 'enemy';
          bestEnemyId = e.id;
          bestName = e.name;
          _aimHitPt.copy(_aimSphereHit);
        }
      }
    }

    // 1b. Colossal SHENRON boss head & body segments
    const shHit = this.shenron.raycastHit(ray, bestCamDist);
    if (shHit && shHit.dist >= minCamDist) {
      bestCamDist = shHit.dist;
      bestKind = 'enemy';
      bestEnemyId = null;
      bestName = 'SHENRON';
      _aimHitPt.copy(shHit.point);
    }

    // 2. Destructible World Props (trees, boulders, cliff sections, crates, ruin pillars)
    for (let i = 0; i < this.world.destructibles.length; i++) {
      const prop = this.world.destructibles[i];
      if (!prop.alive) continue;
      _aimSphere.center.copy(prop.pos);
      _aimSphere.radius = Math.max(1.8, prop.radius * 1.05);
      if (ray.intersectSphere(_aimSphere, _aimSphereHit)) {
        const d = ray.origin.distanceTo(_aimSphereHit);
        if (d >= minCamDist && d < bestCamDist) {
          bestCamDist = d;
          bestKind = 'destructible';
          bestEnemyId = null;
          bestName =
            prop.kind === 'tree'
              ? 'Ancient Tree'
              : prop.kind === 'mountain_section'
                ? 'Cliff Section'
                : prop.kind === 'crate'
                  ? 'Wooden Crate'
                  : prop.kind === 'ruin_prop'
                    ? 'Ruin Pillar'
                    : 'Mossy Boulder';
          _aimHitPt.copy(_aimSphereHit);
        }
      }
    }

    // 3. Solid World Colliders (stone arches, mesas, village buildings)
    for (let i = 0; i < this.world.cameraColliders.length; i++) {
      const hit = ray.intersectBox(this.world.cameraColliders[i], _aimBoxHitPt);
      if (hit) {
        const d = ray.origin.distanceTo(_aimBoxHitPt);
        if (d >= minCamDist && d < bestCamDist) {
          bestCamDist = d;
          bestKind = 'world';
          bestEnemyId = null;
          bestName = null;
          _aimHitPt.copy(_aimBoxHitPt);
        }
      }
    }

    // 4. Fast terrain surface raymarch + 4-step binary refinement (skips upward sky rays!)
    if (ray.direction.y <= 0.14) {
      const step = 8.0;
      let prevT = minCamDist;
      for (let t = minCamDist; t < bestCamDist; t += step) {
        _aimRayPt.copy(ray.origin).addScaledVector(ray.direction, t);
        const gy = Math.max(WATER_LEVEL - 0.1, groundHeightAt(_aimRayPt.x, _aimRayPt.z));
        if (_aimRayPt.y <= gy) {
          let lo = prevT;
          let hi = t;
          for (let b = 0; b < 4; b++) {
            const mid = (lo + hi) * 0.5;
            _aimRayPt.copy(ray.origin).addScaledVector(ray.direction, mid);
            const mgy = Math.max(WATER_LEVEL - 0.1, groundHeightAt(_aimRayPt.x, _aimRayPt.z));
            if (_aimRayPt.y <= mgy) hi = mid;
            else lo = mid;
          }
          _aimHitPt.copy(ray.origin).addScaledVector(ray.direction, hi);
          bestCamDist = hi;
          bestKind = 'ground';
          bestEnemyId = null;
          bestName = null;
          break;
        }
        prevT = t;
      }
    }

    _aimDir.copy(_aimHitPt).sub(_aimOrig);
    const playerDist = _aimDir.length();
    if (playerDist > 0.01) {
      _aimDir.multiplyScalar(1 / playerDist);
    } else {
      _aimDir.copy(ray.direction).normalize();
    }

    // Ensure third-person attacks never fire backward if aiming very close between camera and player
    this.camera.getWorldDirection(_camForward);
    if (_aimDir.dot(_camForward) < 0.05) {
      _aimDir.copy(_camForward).normalize();
      _aimHitPt.copy(_aimOrig).addScaledVector(_aimDir, maxRange);
    }

    const canHit = (bestKind === 'enemy' || bestKind === 'destructible') && playerDist <= 90;
    const inMeleeRange = (bestKind === 'enemy' || bestKind === 'destructible') && playerDist <= 7.2;

    if (into) {
      into.point.copy(_aimHitPt);
      into.directionFromPlayer.copy(_aimDir);
      into.distance = playerDist;
      into.kind = bestKind;
      into.enemyId = bestEnemyId;
      into.targetName = bestName;
      into.canHit = canHit;
      into.inMeleeRange = inMeleeRange;
      return into;
    }

    return {
      point: _aimHitPt.clone(),
      directionFromPlayer: _aimDir.clone(),
      distance: playerDist,
      kind: bestKind,
      enemyId: bestEnemyId,
      targetName: bestName,
      canHit,
      inMeleeRange,
    };
  }

  private getAimDirection(): THREE.Vector3 {
    const aim = this.resolveAimTarget(160);
    this.faceHorizontalPoint(aim.point);
    return aim.directionFromPlayer;
  }

  private findNearestEnemy(maxDist: number): CombatActor | null {
    let best: CombatActor | null = null;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const d2 = e.pos.distanceToSquared(this.playerPos);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = e;
      }
    }
    return best;
  }

  private getLockedOrNearest(maxDist: number): CombatActor | null {
    if (this.lockedTargetId) {
      const l = this.enemies.find((e) => e.id === this.lockedTargetId && e.alive);
      if (l) return l;
      this.lockedTargetId = null;
    }
    return this.findNearestEnemy(maxDist);
  }

  private findNearestNpc(maxDist: number): NpcDef | null {
    let best: NpcDef | null = null;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < this.npcs.length; i++) {
      const n = this.npcs[i];
      const d2 = n.rig.root.position.distanceToSquared(this.playerPos);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = n.def;
      }
    }
    return best;
  }

  private checkMeleeHits(mult: number, knockback: number, reach: number, verticalLaunch = 0) {
    const form = FORM_LIST.find((f) => f.id === this.activeForm) || FORM_LIST[0];
    const baseDmg = this.profile.stats.strength * 3.8 * mult * form.statMult;
    _hitPtVec.set(
      this.playerPos.x + Math.sin(this.playerYaw) * 2.1,
      this.playerPos.y + 1.1,
      this.playerPos.z + Math.cos(this.playerYaw) * 2.1
    );

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const dist = e.pos.distanceTo(_hitPtVec);
      if (dist < reach + (e.isBoss ? 1.8 : 0.6)) {
        _dirVec.copy(e.pos).sub(this.playerPos).normalize();
        this.damageEnemy(e, baseDmg, mult >= 1.85, _dirVec, knockback, verticalLaunch);
      }
    }
    this.damageDestructiblesNear(_hitPtVec, reach + 1.4, baseDmg);
  }

  private damageDestructiblesNear(
    center: THREE.Vector3,
    radius: number,
    damage: number,
    impactDir?: THREE.Vector3,
    strength = 1.0
  ) {
    for (let i = 0; i < this.world.destructibles.length; i++) {
      const d = this.world.destructibles[i];
      if (!d.alive) continue;
      const effR = radius + d.radius * 0.65;
      if (d.pos.distanceToSquared(center) < effR * effR) {
        const dmgInt = Math.max(8, Math.round(damage));
        const prevStage = d.stage;
        const dir = impactDir ? impactDir.clone().normalize() : d.pos.clone().sub(center).normalize();
        if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
        d.lastImpactDir = [dir.x, dir.y, dir.z];
        d.fallDir = Math.atan2(dir.x, dir.z);

        d.hp = Math.max(0, d.hp - dmgInt);
        // Physically dent, crunch, warp & lean the mesh right at the impact side!
        deformDestructibleMesh(d, center, Math.max(0.55, Math.min(1.5, damage / 75)));
        const pct = d.hp / Math.max(1, d.maxHp);
        const nextStage = d.hp <= 0 ? 3 : pct <= 0.38 ? 2 : pct < 0.85 ? 1 : 0;
        applyDestructibleVisualStage(d, nextStage);

        const col = this.world.solidCylinders[d.colliderIndex];
        if (col) col.enabled = nextStage < 3;

        const mat = d.material || (d.kind === 'tree' || d.kind === 'crate' ? 'wood' : d.kind === 'metal_prop' ? 'metal' : 'rock');
        this.destruction.spawnDebrisBurst(
          {
            point: d.pos.clone(),
            direction: dir,
            strength: Math.max(0.5, strength),
            radius: d.radius,
            material: mat,
            attackKind: nextStage === 3 ? 'collapse' : 'blast',
          },
          nextStage === 3 ? 8 : nextStage > prevStage ? 5 : 2,
          this.playerPos
        );
        if (mat !== 'wood') {
          this.destruction.spawnCrackDecal(d.pos, dir.clone().negate(), Math.max(1.8, d.radius * 0.72), mat, dir);
        }

        this.cb.onSendDestructibleHit?.(d.id, dmgInt, d.maxHp, [dir.x, dir.y, dir.z], strength, mat);

        if (nextStage === 3 && prevStage < 3) {
          // Persistent destruction: no mid-session auto-respawn!
          const gy = groundHeightAt(d.pos.x, d.pos.z);
          if (d.kind === 'mountain_section') {
            this.destruction.spawnMountainCollapse(d.pos, dir, Math.max(1.2, strength), this.playerPos);
            deformTerrainCrater(this.world, d.pos.x, d.pos.z, 16, 4.2, true);
            this.vfx.spawnCraterShell(new THREE.Vector3(d.pos.x, gy, d.pos.z), 13, '#fbbf24');
            this.vfx.spawnGroundDust(d.pos, MATERIAL_PROPS.rock.dustColor, 20, 14, 1.35);
            this.cb.onSendCrater?.(d.pos.x, d.pos.z, 16, 4.2, '#fbbf24', 3, 'rock');
            this.shakeAmp = Math.max(this.shakeAmp, 0.52);
          } else if (d.kind === 'tree') {
            this.vfx.spawnLeafScatter(d.pos, new THREE.Vector3(0, 1, 0), 18);
          } else if (d.kind === 'metal_prop') {
            this.vfx.spawnBurst(d.pos, MATERIAL_PROPS.metal.sparkColor, 22, 18, 0.9);
          } else {
            deformTerrainCrater(this.world, d.pos.x, d.pos.z, 6.2, 1.3, true);
            this.vfx.spawnCraterShell(new THREE.Vector3(d.pos.x, gy, d.pos.z), 4.8, '#fb923c');
            this.cb.onSendCrater?.(d.pos.x, d.pos.z, 6.2, 1.3, '#fb923c', 3, mat);
          }
          this.aether = Math.min(this.profile.stats.maxAether, this.aether + (d.kind === 'mountain_section' ? 40 : 18));
          this.profile.currency += d.kind === 'mountain_section' ? 60 : 25;
          this.cb.onProfileChange(this.profile);
          sound.playDestructibleBreak(d.kind);
        } else if (nextStage > prevStage) {
          sound.playMaterialImpact(mat, Math.min(1.0, strength));
        }
      }
    }
  }

  private damageEnemy(e: CombatActor, rawDamage: number, isHeavy: boolean, pushDir: THREE.Vector3, knockback: number, verticalLaunch = 0) {
    const isCrit = isHeavy || Math.random() < 0.22;
    const finalDmg = Math.max(12, Math.round(rawDamage * (isCrit ? 1.38 : 1.0) * (0.9 + Math.random() * 0.2)));
    e.hp = Math.max(0, e.hp - finalDmg);
    e.hitFlash = 0.2;
    e.vel.addScaledVector(pushDir, knockback * (e.isBoss ? 0.32 : 1.0));
    if (!e.isBoss) {
      if (verticalLaunch > 0) e.vel.y = Math.max(e.vel.y, verticalLaunch);
      else if (verticalLaunch < 0) e.vel.y = verticalLaunch;
      else if (isHeavy) e.vel.y = Math.max(e.vel.y, 10);
    }

    this.comboCount += 1;
    this.comboTimer = 3.6;
    this.hitstopTimer = isHeavy ? 0.05 : 0.022;
    if (this.sens.cameraShake) {
      this.shakeAmp = Math.max(this.shakeAmp, isHeavy ? 0.3 : 0.12);
    }

    _originVec.set(e.pos.x, e.pos.y + 1.5, e.pos.z);
    this.vfx.spawnBurst(_originVec, isCrit ? '#facc15' : '#38bdf8', isHeavy ? 20 : 10, isHeavy ? 18 : 12);
    if (isHeavy) {
      this.vfx.spawnShockwave(_originVec, 5.8, '#facc15', 0.28, pushDir);
      this.vfx.spawnLightningArc(_originVec, '#fef08a', 2, 2.5);
    }
    _tmpVec2.set(e.pos.x, e.pos.y + (e.isBoss ? 3.8 : 2.3), e.pos.z);
    this.spawnFloatingDamage(_tmpVec2, `${finalDmg}${isCrit ? '!' : ''}`, isCrit ? '#facc15' : '#f8fafc', isCrit);
    sound.playComboHit(this.comboStage || (isHeavy ? 4 : 1));

    if (e.isBoss) {
      this.cb.onSendBossHit(e.id, finalDmg);
    }

    if (e.hp <= 0 && e.alive) {
      e.alive = false;
      e.rig.root.visible = false;
      e.respawnTimer = e.isBoss ? 45 : 22;
      if (this.lockedTargetId === e.id) this.lockedTargetId = null;

      this.vfx.spawnExplosion(_originVec, e.isBoss ? '#facc15' : '#fb923c', e.isBoss ? 1.85 : 1.05);
      sound.playExplosion(e.isBoss ? 1.55 : 0.9);
      this.awardProgression(e.rewardXp, e.rewardCurrency, e.name);
      this.cb.onQuestEvent(e.isBoss ? 'defeat_boss' : 'defeat_enemy', e.id);
    }
  }

  private awardProgression(xp: number, currency: number, sourceName: string) {
    this.profile.xp += xp;
    this.profile.currency += currency;
    let leveled = false;
    while (this.profile.xp >= this.profile.xpToNext) {
      this.profile.xp -= this.profile.xpToNext;
      this.profile.level += 1;
      this.profile.skillPoints += 3;
      this.profile.xpToNext = Math.round(this.profile.xpToNext * 1.35);
      this.profile.stats.maxHp += 120;
      this.profile.stats.maxAether += 45;
      this.profile.stats.strength += 2;
      this.profile.stats.defense += 2;
      this.profile.stats.aetherPower += 2;
      this.hp = this.profile.stats.maxHp;
      this.aether = this.profile.stats.maxAether;
      leveled = true;
      for (const f of FORM_LIST) {
        if (this.profile.level >= f.unlockLevel && !this.profile.unlockedForms.includes(f.id)) {
          this.profile.unlockedForms.push(f.id);
        }
      }
    }
    this.profile.powerLevel = computePowerLevel(this.profile);
    this.cb.onProfileChange(this.profile);
    if (leveled) {
      sound.playTransform();
      this.showBanner(`LEVEL UP — Lv.${this.profile.level}!`, '+3 Skill Points · Stats Increased');
    } else {
      this.showBanner(`Defeated ${sourceName}`, `+${xp} XP · +${currency} Zeni`);
    }
  }

  private spawnFloatingDamage(worldPos: THREE.Vector3, value: string, color: string, isCrit: boolean) {
    _projVec.copy(worldPos).project(this.camera);
    if (_projVec.z > 1) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const sx = (_projVec.x * 0.5 + 0.5) * w;
    const sy = (-_projVec.y * 0.5 + 0.5) * h;
    this.damages.push({ id: this.dmgId++, x: sx, y: sy, value, color, isCrit, ttl: 0.85 });
    if (this.damages.length > 14) this.damages.shift();
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    try {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer -= rawDt;
      } else {
        this.elapsed += rawDt;
        this.updateSimulation(rawDt);
      }

      this.chunkCullTimer -= rawDt;
      this.updateTerrainChunkVisibility(false);
      this.updateAtmosphere(rawDt);
      this.updateCamera(rawDt);
      if (this.phase === 'playing') {
        this.aimRefreshTimer -= rawDt;
        if (this.aimRefreshTimer <= 0) {
          this.aimRefreshTimer = 0.06;
          this.resolveAimTarget(160, this.lastAimState);
        }
      }
      if (!this.contextLost) {
        if (this.renderer.shadowMap.enabled) {
          this.shadowFrameCounter = (this.shadowFrameCounter + 1) % 6;
          if (this.shadowFrameCounter === 0) {
            this.renderer.shadowMap.needsUpdate = true;
          }
        }
        this.renderer.render(this.scene, this.camera);
      }
    } catch (err) {
      console.error('DRAGONVERSE frame error:', err);
    }

    this.frameTimeMs = this.frameTimeMs * 0.85 + (rawDt * 1000) * 0.15;
    if (this.adaptiveQuality.sample(rawDt, this.graphics.autoAdjust, this.isSoftwareGl)) {
      this.setGraphicsSettings(this.graphics);
    }

    this.fpsAccum += rawDt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fpsDisplay = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.visibleScanTimer += rawDt;
    if (this.visibleScanTimer >= 0.5 && this.graphics.showPerfMonitor) {
      this.visibleScanTimer = 0;
      let vis = 0;
      this.scene.traverse((obj) => {
        if (obj.visible) vis++;
      });
      this.visibleObjectsCount = vis;
    }

    this.hudTimer += rawDt;
    if (this.hudTimer >= 0.065) {
      this.hudTimer = 0;
      this.emitHud();
    }

    this.frameId = requestAnimationFrame(this.tick);
  };

  private updateSimulation(dt: number) {
    const t = this.elapsed;

    // Cooldowns & timers (zero Object.keys allocation)
    for (const k in this.cooldowns) {
      if (this.cooldowns[k] > 0) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    }
    if (this.comboWindow > 0) this.comboWindow -= dt;
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.comboCount = 0;
        this.comboStage = 0;
      }
    }
    if (this.groundRushCooldown > 0) this.groundRushCooldown = Math.max(0, this.groundRushCooldown - dt);
    if (this.instinctCooldown > 0) this.instinctCooldown = Math.max(0, this.instinctCooldown - dt);
    if (this.instinctActive) {
      this.instinctRemaining -= dt;
      if (this.instinctRemaining <= 0) {
        this.instinctActive = false;
        this.instinctRemaining = 0;
      }
    }
    // Beam heat cooldown & continuous hold-to-emit update
    if (!this.beamActive) {
      this.beamHeat = Math.max(0, this.beamHeat - dt * (this.beamOverheated ? 42 : 52));
      if (this.beamOverheated && this.beamHeat <= 15) this.beamOverheated = false;
    }
    if (this.attackTimer > 0) this.attackTimer -= dt;
    if (this.queuedAttack && this.phase === 'playing') {
      if (this.queuedAttack === 'light' && this.attackTimer <= 0.13) {
        this.performLightAttack();
      } else if (this.queuedAttack === 'heavy' && this.attackTimer <= 0.16) {
        this.performHeavyAttack();
      }
    }
    if (this.transformTimer > 0) this.transformTimer -= dt;
    if (this.hitTimer > 0) this.hitTimer -= dt;
    if (this.dodgeTimer > 0) {
      this.dodgeTimer -= dt;
      if (this.dodgeTimer <= 0) this.dodging = false;
    }
    if (this.shieldTimer > 0) {
      this.shieldTimer -= dt;
      this.playerRig.shieldMesh.rotation.y += dt * 2.2;
      if (this.shieldTimer <= 0) this.playerRig.shieldMesh.visible = false;
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.bannerText = null;
        this.bannerSub = null;
      }
    }
    if (this.shakeAmp > 0) this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.45);
    for (let i = this.damages.length - 1; i >= 0; i--) {
      this.damages[i].ttl -= dt;
      if (this.damages[i].ttl <= 0) this.damages.splice(i, 1);
    }

    // Animate world props, GPU flight wind zone & progressive destructibles
    const shWind = this.shenron.getWindIntensity();
    this.world.windmillBlades.rotation.z -= dt * (0.65 + shWind * 2.8);
    if (this.world.riverMat.normalMap) this.world.riverMat.normalMap.offset.y += dt * (0.08 + shWind * 0.42);
    if (this.shenronIntroTimer > 0) this.shenronIntroTimer = Math.max(0, this.shenronIntroTimer - dt);
    if (this.shenronWindPushTimer > 0) {
      this.shenronWindPushTimer = Math.max(0, this.shenronWindPushTimer - dt);
      const ac = this.shenron.getArenaCenter();
      const pushDir = _tmpVec.copy(this.playerPos).sub(ac);
      pushDir.y = 0;
      if (pushDir.lengthSq() > 1) {
        pushDir.normalize();
        this.playerVel.addScaledVector(pushDir, dt * 16);
      }
    }
    const effWeather = this.getEffectiveWeather();
    const pSpeed = this.playerVel.length();
    this.world.forest.windUniforms.uTime.value = t;
    this.world.forest.windUniforms.uWindStrength.value =
      (effWeather === 'storm' ? 2.2 : effWeather === 'sandstorm' ? 1.8 : 1.0) + shWind * 2.9;
    this.world.forest.windUniforms.uPlayerPos.value.copy(this.playerPos);
    this.world.forest.windUniforms.uPlayerVel.value.copy(this.playerVel);
    const targetAir =
      (this.phase === 'playing' && (this.flying || this.groundRushActive || pSpeed > 14) ? Math.min(2.2, pSpeed / 18) : 0) +
      shWind * 1.5;
    this.world.forest.windUniforms.uAirPower.value = THREE.MathUtils.lerp(
      this.world.forest.windUniforms.uAirPower.value,
      Math.min(3.8, targetAir),
      1 - Math.exp(-8 * dt)
    );

    for (const d of this.world.destructibles) {
      if (d.hitFlash > 0) {
        d.hitFlash = Math.max(0, d.hitFlash - dt);
        if (d.kind === 'tree' && d.stage < 3) {
          d.mesh.rotation.z = d.baseRotZ + Math.sin(t * 42) * d.hitFlash * 0.28;
        }
      }
      if ((d.hitWarp || 0) > 0 && d.alive) {
        d.hitWarp = Math.max(0, (d.hitWarp || 0) - dt * 4.5);
        const w = d.hitWarp * Math.sin(t * 48) * 0.08;
        d.mesh.scale.set(1 + w, Math.max(0.75, 1 - w * 1.1), 1 + w);
        if (d.hitWarp === 0) d.mesh.scale.set(1, 1, 1);
      }
      if (!d.alive && d.kind === 'tree' && !d.hasLanded) {
        // Real pendulum gravity fall pivoted at trunk base (never sinks through ground!)
        const angle = Math.max(0.08, d.fallAngle ?? 0.08);
        let vel = d.fallVel ?? 0.55;
        vel += (9.8 / 5.5) * Math.sin(angle) * dt * 2.2;
        const nextAngle = Math.min(Math.PI * 0.48, angle + vel * dt);
        d.fallAngle = nextAngle;
        d.fallVel = vel;
        d.fallProgress = nextAngle / (Math.PI * 0.48);
        d.mesh.rotation.z = Math.sin(d.fallDir) * nextAngle;
        d.mesh.rotation.x = Math.cos(d.fallDir) * nextAngle;

        if (nextAngle >= Math.PI * 0.48) {
          d.hasLanded = true;
          const landDist = 7.5;
          const lx = d.pos.x + Math.sin(d.fallDir) * landDist;
          const lz = d.pos.z + Math.cos(d.fallDir) * landDist;
          const ly = groundHeightAt(lx, lz);
          const landPos = new THREE.Vector3(lx, ly + 0.3, lz);
          this.vfx.spawnGroundDust(landPos, MATERIAL_PROPS.wood.dustColor, 14, 10, 1.0);
          this.vfx.spawnLeafScatter(landPos, new THREE.Vector3(0, 1, 0), 20);
          sound.playLand(0.9);
          // Clamp resting tree height cleanly on terrain surface
          d.mesh.position.y = Math.max(d.baseY, groundHeightAt(d.pos.x, d.pos.z) - 0.15);
          if (this.sens.cameraShake && landPos.distanceToSquared(this.playerPos) < 2500) {
            this.shakeAmp = Math.max(this.shakeAmp, 0.22);
          }
        }
      }
    }

    this.animFrame++;

    // Player movement & physics
    if (this.phase === 'playing' && !this.inputBlocked) {
      this.updatePlayerController(dt);
    } else {
      // Heroic idle/preview pose on title/creator screen
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.rotation.y = this.phase === 'creator' ? 0 : this.playerYaw;
      animateCharacterRig(
        this.playerRig,
        this.phase === 'creator' ? this.creatorPreviewAnim : 'hover',
        t,
        {
          dt,
          form: this.phase === 'creator' && this.creatorPreviewAnim === 'transform' ? 'awakened' : this.activeForm,
          lookYaw: this.phase === 'creator' ? Math.sin(t * 0.6) * 0.14 : 0,
        }
      );
    }

    // Distance-LOD NPC idle animation (squared distance, skips off-range micro facial updates)
    for (let i = 0; i < this.npcs.length; i++) {
      const n = this.npcs[i];
      const d2 = n.rig.root.position.distanceToSquared(this.playerPos);
      if (d2 > 36100) continue; // 190^2
      if (d2 > 5625 && (this.animFrame + i) % 3 !== 0) continue; // 75^2
      animateCharacterRig(n.rig, 'idle', t + n.def.x * 0.1, {
        dt: d2 > 5625 ? dt * 3 : dt,
        simplified: d2 > 1764, // 42^2
      });
    }

    // Update Enemies & Boss AI
    this.updateEnemies(dt, t);

    // Update projectiles collision
    this.updateProjectiles(dt);

    // Scroll curling ki-flame & branching power-vein UV maps continuously (zero extra draw calls!)
    this.tex.auraCurlMap.offset.y -= dt * (this.charging || this.boosting ? 1.85 : 0.72);
    this.tex.auraCurlMap.offset.x += dt * 0.14;
    this.tex.energyVeinMap.offset.y -= dt * (this.charging || this.boosting ? 1.25 : 0.42);
    this.tex.energyVeinMap.offset.x += dt * 0.22;

    // Update VFX
    this.vfx.update(dt);
    this.destruction.update(dt, this.playerPos, groundHeightAt, getSurfaceTypeAt);
    this.shenron.update(dt, this.playerPos, this.phase === 'playing');

    // Interpolate remote multiplayer characters with bounded dead-reckoning & shortest-angle yaw
    let rIdx = 0;
    const nowMs = performance.now();
    for (const r of this.remotes.values()) {
      const blend = 1 - Math.exp(-12 * dt);
      const leadSec = Math.min(0.14, Math.max(0, (nowMs - r.lastNetTime) * 0.001));
      const vx = Number(r.state.vx || 0);
      const vy = Number(r.state.vy || 0);
      const vz = Number(r.state.vz || 0);
      _tmpVec.set(
        r.targetPos.x + THREE.MathUtils.clamp(vx * leadSec, -1.8, 1.8),
        r.targetPos.y + THREE.MathUtils.clamp(vy * leadSec, -1.8, 1.8),
        r.targetPos.z + THREE.MathUtils.clamp(vz * leadSec, -1.8, 1.8)
      );
      r.currentPos.lerp(_tmpVec, blend);
      let yawDelta = r.targetYaw - r.currentYaw;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      r.currentYaw += yawDelta * blend;
      r.rig.root.position.copy(r.currentPos);
      r.rig.root.rotation.y = r.currentYaw;

      if (r.remoteAnimTimer && r.remoteAnimTimer > 0) {
        r.remoteAnimTimer = Math.max(0, r.remoteAnimTimer - dt);
        if (r.remoteAnimTimer <= 0) r.remoteAnim = undefined;
      }

      const d2 = r.currentPos.distanceToSquared(this.playerPos);
      if (d2 <= 44100 && (d2 <= 6400 || (this.animFrame + rIdx) % 2 === 0)) {
        const animName = r.remoteAnim || (r.state.jumping ? 'hover' : r.state.anim) || 'idle';
        animateCharacterRig(r.rig, animName, t, {
          dt: d2 > 6400 ? dt * 2 : dt,
          boosting: r.state.boosting,
          form: (r.state.form as FormId) || 'base',
          simplified: d2 > 2304,
        });
      }
      // Instinct Vision subtle highlight ring on remote players inside range
      if (r.instinctRing && r.instinctRingMat) {
        const inRange = this.instinctActive && d2 <= this.sens.instinctRange * this.sens.instinctRange;
        r.instinctRing.visible = inRange;
        if (inRange) {
          const pulse = 1 + Math.sin(t * 6 + rIdx) * 0.14;
          r.instinctRing.scale.setScalar(pulse);
          r.instinctRingMat.opacity = Math.min(0.92, this.instinctRemaining * 0.85);
        }
      }
      rIdx++;
    }

    // Update contact shadow under player (reuse cached ground height when position unchanged)
    let gh = this.lastFloorY;
    if (
      Math.abs(this.playerPos.x - this.lastFloorX) > 0.05 ||
      Math.abs(this.playerPos.z - this.lastFloorZ) > 0.05 ||
      Number.isNaN(this.lastFloorX)
    ) {
      gh = groundHeightAt(this.playerPos.x, this.playerPos.z);
      this.lastFloorX = this.playerPos.x;
      this.lastFloorZ = this.playerPos.z;
      this.lastFloorY = gh;
    }
    const shadowY = Math.max(WATER_LEVEL, gh);
    this.playerShadow.position.set(this.playerPos.x, shadowY + 0.12, this.playerPos.z);
    const heightAbove = Math.max(0, this.playerPos.y - shadowY);
    const sc = THREE.MathUtils.clamp(1.25 - heightAbove * 0.04, 0.35, 1.25);
    this.playerShadow.scale.setScalar(sc);
    (this.playerShadow.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.58 - heightAbove * 0.025, 0.08, 0.58);

    // Network position broadcast @ ~15Hz (or immediately on discrete action)
    this.netSyncTimer += dt;
    if (this.phase === 'playing' && (this.netSyncDirty || this.netSyncTimer >= 0.068)) {
      this.netSyncTimer = 0;
      this.netSyncDirty = false;
      const jumping = !this.flying && !this.grounded && this.playerVel.y > 1.5;
      this.cb.onSendNetState({
        x: Number(this.playerPos.x.toFixed(2)),
        y: Number(this.playerPos.y.toFixed(2)),
        z: Number(this.playerPos.z.toFixed(2)),
        rx: 0,
        ry: Number(this.playerYaw.toFixed(2)),
        rz: 0,
        vx: Number(this.playerVel.x.toFixed(1)),
        vy: Number(this.playerVel.y.toFixed(1)),
        vz: Number(this.playerVel.z.toFixed(1)),
        flying: this.flying,
        grounded: this.grounded,
        jumping,
        boosting: this.boosting,
        anim:
          this.attackTimer > 0
            ? this.attackAnim
            : this.charging
            ? 'charge'
            : this.flying
            ? this.playerVel.length() > 4
              ? 'fly'
              : 'hover'
            : jumping
            ? 'hover'
            : this.playerVel.length() > 2
            ? 'run'
            : 'idle',
        form: this.activeForm,
        area: this.currentArea,
        hp: Math.round(this.hp),
        maxHp: Math.round(this.profile.stats.maxHp),
        aether: Math.round(this.aether),
        maxAether: Math.round(this.profile.stats.maxAether),
      });
    }
  }

  private updatePlayerController(dt: number) {
    const form = FORM_LIST.find((f) => f.id === this.activeForm) || FORM_LIST[0];
    if (this.landTimer > 0) this.landTimer = Math.max(0, this.landTimer - dt);

    // Held controls (multi-input safe: Space=Ascend, Ctrl/ControlLeft/ControlRight/C=Descend)
    let moveZ = 0;
    let moveX = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (Math.abs(this.mobileMove.x) > 0.05 || Math.abs(this.mobileMove.y) > 0.05) {
      moveX += this.mobileMove.x;
      moveZ += this.mobileMove.y;
    }

    this.charging = this.keys.has('KeyR') || Boolean(this.mobileHold.charge);
    this.blocking = this.keys.has('KeyQ') || Boolean(this.mobileHold.block);
    const jumpHeld = this.keys.has('Space') || Boolean(this.mobileHold.jump);
    const descHeld =
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.ctrlKeyHeld ||
      Boolean(this.mobileHold.descend);
    const boostHeld =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      Boolean(this.mobileHold.boost);

    // Transformation Aether drain & Bio-Android regen
    if (this.charging) {
      this.aether = Math.min(this.profile.stats.maxAether, this.aether + dt * (this.profile.species === 'earthborn' ? 105 : 85));
      this.stamina = Math.min(this.profile.stats.maxStamina, this.stamina + dt * 42);
    } else if (this.activeForm !== 'base') {
      this.aether -= form.drainPerSec * dt;
      if (this.aether <= 0) {
        this.aether = 0;
        this.activeForm = 'base';
        applyFormToRig(this.playerRig, 'base');
        this.showBanner('Aether Depleted', 'Returned to Base Form');
      }
    } else {
      const regen = this.profile.species === 'bioandroid' ? 30 : 20;
      this.aether = Math.min(this.profile.stats.maxAether, this.aether + dt * regen);
      this.stamina = Math.min(this.profile.stats.maxStamina, this.stamina + dt * 36);
    }

    // Camera-relative horizontal directions (supports simultaneous diagonal + vertical flight)
    _forward.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
    _right.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();
    _tmpVec.set(0, 0, 0).addScaledVector(_forward, -moveZ).addScaledVector(_right, moveX);
    const inputLen = _tmpVec.length();
    if (inputLen > 0.01) _tmpVec.normalize();

    const baseSpeed = (15 + this.profile.stats.flightSpeed * 0.65) * form.speedMult;
    this.boosting = boostHeld && (inputLen > 0.08 || (this.flying && (jumpHeld || descHeld))) && this.stamina > 3;
    if (this.boosting) this.stamina = Math.max(0, this.stamina - dt * 13);
    const maxSpeed = this.flying
      ? baseSpeed * (this.boosting ? 2.85 : 1.72)
      : baseSpeed * (this.boosting ? 1.48 : 0.86);

    // Horizontal acceleration & friction
    if (!this.charging && !this.blocking) {
      if (inputLen > 0.05) {
        const accelRate = this.flying ? 8.5 : this.grounded ? 13 : 5.5;
        const blend = 1 - Math.exp(-accelRate * dt);
        this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, _tmpVec.x * maxSpeed, blend);
        this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, _tmpVec.z * maxSpeed, blend);
        const targetYaw = Math.atan2(_tmpVec.x, _tmpVec.z);
        let diff = targetYaw - this.playerYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.playerYaw += diff * (1 - Math.exp(-13 * dt));
      } else {
        const damp = this.flying ? 6.0 : this.grounded ? 13.5 : 3.2;
        const blend = 1 - Math.exp(-damp * dt);
        this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, 0, blend);
        this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, 0, blend);
      }
    } else {
      const brake = 1 - Math.exp(-10 * dt);
      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, 0, brake);
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, 0, brake);
    }

    // === GROUND & FLIGHT MOVEMENT PHYSICS (WITH INTELLIGENT SLOPE & AUTO-LANDING) ===
    // Skip slope finite-difference probes while flying or when grounded position barely changed
    let slopeX = 0;
    let slopeZ = 0;
    let slopeMag = 0;
    if (!this.flying) {
      if (
        Number.isNaN(this.lastSlopeX) ||
        Math.abs(this.playerPos.x - this.lastSlopeX) > 0.15 ||
        Math.abs(this.playerPos.z - this.lastSlopeZ) > 0.15
      ) {
        const slopeProbe = 1.4;
        const hCenter = groundHeightAt(this.playerPos.x, this.playerPos.z);
        this.cachedSlopeX = (groundHeightAt(this.playerPos.x + slopeProbe, this.playerPos.z) - hCenter) / slopeProbe;
        this.cachedSlopeZ = (groundHeightAt(this.playerPos.x, this.playerPos.z + slopeProbe) - hCenter) / slopeProbe;
        this.cachedSlopeMag = Math.hypot(this.cachedSlopeX, this.cachedSlopeZ);
        this.lastSlopeX = this.playerPos.x;
        this.lastSlopeZ = this.playerPos.z;
      }
      slopeX = this.cachedSlopeX;
      slopeZ = this.cachedSlopeZ;
      slopeMag = this.cachedSlopeMag;
    }

    if (this.flying) {
      if (jumpHeld && this.descendingToGround) {
        this.descendingToGround = false; // Manual ascend cancels auto-land
      }
      if (this.descendingToGround) {
        // Natural gravity-assisted descent toward ground mode
        this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, -28, 1 - Math.exp(-5.5 * dt));
      } else {
        const verticalInput = (jumpHeld ? 1 : 0) - (descHeld ? 1 : 0);
        const maxVertSpeed = this.boosting ? 46 : 26;
        if (verticalInput !== 0) {
          const targetVy = verticalInput * maxVertSpeed;
          this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, targetVy, 1 - Math.exp(-11 * dt));
        } else {
          this.playerVel.y = THREE.MathUtils.lerp(this.playerVel.y, 0, 1 - Math.exp(-7.5 * dt));
          if (Math.abs(this.playerVel.y) < 0.08) this.playerVel.y = 0;
        }
      }
    } else {
      // Gentle slope resistance when walking up steeper hills (keeps hills natural & climbable)
      if (this.grounded && inputLen > 0.05) {
        const uphill = (this.playerVel.x * slopeX + this.playerVel.z * slopeZ) / (Math.hypot(this.playerVel.x, this.playerVel.z) || 1);
        if (uphill > 0.25 && slopeMag > 0.35) {
          const slow = THREE.MathUtils.clamp(1 - uphill * 0.28, 0.68, 1.0);
          this.playerVel.x *= 1 - (1 - slow) * Math.min(1, dt * 6);
          this.playerVel.z *= 1 - (1 - slow) * Math.min(1, dt * 6);
        }
      }
      this.playerVel.y -= 32 * dt; // Gravity
      if (this.playerVel.y < -65) this.playerVel.y = -65;
      if (jumpHeld && this.grounded) {
        this.playerVel.y = 15.8;
        this.grounded = false;
      }
    }

    // Continuous Beam hold-to-emit update
    if (this.mobileHold.beam && !this.beamHeld) this.setBeamHold(true);
    else if (!this.mobileHold.beam && this.beamHeld && !this.keys.has('Digit2')) this.setBeamHold(false);
    if (this.beamActive) {
      this.aether = Math.max(0, this.aether - dt * 9);
      this.beamHeat = Math.min(100, this.beamHeat + dt * 10);
      if (this.aether <= 0.5 || this.beamHeat >= 100) {
        if (this.beamHeat >= 100) {
          this.beamOverheated = true;
          this.showBanner('Beam Overheated', 'Cooling energy core...');
        }
        this.stopContinuousBeamLocal();
      } else {
        const fScale = this.getFormPowerScale();
        const beamRange = Math.min(280, 160 + (fScale - 1) * 58);
        const beamRad = 2.6 * fScale;
        this.beamColor = this.activeForm === 'base' ? this.beamColor : this.getFormAuraColor();
        const aim = this.resolveAimTarget(beamRange + 30);
        this.faceHorizontalPoint(aim.point);
        const dir = aim.directionFromPlayer;
        _originVec.set(this.playerPos.x, this.playerPos.y + 1.38, this.playerPos.z).addScaledVector(dir, 1.6);
        const beamLen = Math.min(beamRange, Math.max(8, aim.distance));
        const power = 0.95 + (this.beamHeat / 100) * 0.65;
        this.vfx.updateContinuousBeam('local', _originVec, dir, beamLen, beamRad, this.beamColor, power);
        sound.setContinuousBeam(true, power);
        if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.45, 0.12 * fScale * power));

        this.beamTickTimer -= dt;
        if (this.beamTickTimer <= 0) {
          this.beamTickTimer = 0.1;
          const form = FORM_LIST.find((f) => f.id === this.activeForm) || FORM_LIST[0];
          const tickDmg = this.profile.stats.aetherPower * 2.15 * form.statMult * power;
          for (const e of this.enemies) {
            if (!e.alive) continue;
            _tmpVec.set(e.pos.x, e.pos.y + 1.2, e.pos.z).sub(_originVec);
            const proj = _tmpVec.dot(dir);
            if (proj > 0 && proj < beamLen + 2) {
              const perp = _tmpVec2.copy(_tmpVec).addScaledVector(dir, -proj).length();
              if (perp < beamRad * power + (e.isBoss ? 3.2 : 1.6)) {
                this.damageEnemy(e, tickDmg, false, dir, 10);
              }
            }
          }
          const shTickHit = this.shenron.checkBeamHit(_originVec, dir, beamLen, beamRad * power);
          if (shTickHit) {
            this.damageShenron(tickDmg, shTickHit);
          }
          _tmpVec.copy(_originVec).addScaledVector(dir, beamLen);
          this.vfx.spawnBurst(_tmpVec, this.beamColor, Math.min(20, Math.round(8 * fScale)), 16, Math.min(2.4, 0.85 * fScale));
          if (aim.kind === 'ground' || aim.kind === 'world' || aim.kind === 'destructible') {
            this.vfx.spawnGroundDust(_tmpVec, '#cbd5e1', Math.min(18, Math.round(6 * fScale)), 12, Math.min(2.2, 0.9 * fScale));
            this.beamCraterTimer -= 0.1;
            if (this.beamCraterTimer <= 0) {
              this.beamCraterTimer = 0.24;
              this.detonateEnvironmentBlast(
                _tmpVec,
                Math.min(30, (8.5 + power * 3.0) * fScale),
                Math.min(6.5, (1.8 + power * 0.95) * fScale),
                this.beamColor,
                0,
                Math.min(2.0, 0.92 * power * fScale),
                false,
                dir
              );
            }
          }
          this.damageDestructiblesNear(_tmpVec, Math.min(28, 9.5 * fScale), tickDmg, dir, 0.9 * power * fScale);
        }

        this.beamNetTimer -= dt;
        if (this.beamNetTimer <= 0) {
          this.beamNetTimer = 0.1;
          _tmpVec.copy(_originVec).addScaledVector(dir, beamLen);
          this.cb.onSendBeamUpdate?.(
            [_originVec.x, _originVec.y, _originVec.z],
            [dir.x, dir.y, dir.z],
            [_tmpVec.x, _tmpVec.y, _tmpVec.z],
            power
          );
        }
      }
    }

    // Ground Rush active update (terrain-aware mud/grass/sand/dirt/rock VFX!)
    if (this.groundRushActive) {
      this.groundRushTimer -= dt;
      if (this.groundRushTimer <= 0) {
        this.groundRushActive = false;
      } else {
        _dirVec.set(Math.sin(this.playerYaw), 0, Math.cos(this.playerYaw));
        const rushSpd = 42 * (0.65 + (this.groundRushTimer / 0.62) * 0.45);
        this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, _dirVec.x * rushSpd, 1 - Math.exp(-10 * dt));
        this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, _dirVec.z * rushSpd, 1 - Math.exp(-10 * dt));
        const surface = getSurfaceTypeAt(this.playerPos.x, this.playerPos.z, this.playerPos.y);
        this.currentSurface = surface;
        this.groundRushVfxTimer -= dt;
        if (this.groundRushVfxTimer <= 0) {
          this.groundRushVfxTimer = 0.055;
          this.vfx.spawnSurfaceSplash(this.playerPos, _dirVec, surface, 1.0);
        }
        this.groundRushMarkTimer -= dt;
        if (this.groundRushMarkTimer <= 0) {
          this.groundRushMarkTimer = 0.14;
          const markCol = surface === 'mud' ? '#2c1e14' : surface === 'sand' ? '#9e8962' : surface === 'grass' ? '#254a1f' : '#4a4640';
          this.vfx.spawnGroundMark(this.playerPos, 1.25, markCol, 6.5);
        }
      }
    }

    // Integrate movement with sub-stepping so fast flight/Ground Rush NEVER tunnels through solid walls/trees
    const wasGrounded = this.grounded;
    const prevVy = this.playerVel.y;
    const speedMag = this.playerVel.length();
    const subSteps = speedMag * dt > 0.75 ? 2 : 1;
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this.playerPos.addScaledVector(this.playerVel, subDt);
      this.resolvePlayerCollisions();
    }

    const maxR = 960;
    const dist = Math.hypot(this.playerPos.x, this.playerPos.z);
    if (dist > maxR) {
      const f = maxR / dist;
      this.playerPos.x *= f;
      this.playerPos.z *= f;
    }
    this.playerPos.y = Math.min(480, this.playerPos.y);

    // Accurate terrain & floating sanctuary floor detection (cached for contact shadow reuse)
    const rawFloor = groundHeightAt(this.playerPos.x, this.playerPos.z);
    this.lastFloorX = this.playerPos.x;
    this.lastFloorZ = this.playerPos.z;
    this.lastFloorY = rawFloor;
    let floorY = Math.max(WATER_LEVEL - 0.15, rawFloor);
    for (let i = 0; i < this.world.floatingIslands.length; i++) {
      const isl = this.world.floatingIslands[i];
      const islRad = isl.position.z > 580 ? 68 : isl.position.z > 450 ? 54 : 26;
      const dx = this.playerPos.x - isl.position.x;
      const dz = this.playerPos.z - isl.position.z;
      if (Math.abs(dx) > islRad || Math.abs(dz) > islRad) continue;
      if (dx * dx + dz * dz < islRad * islRad && this.playerPos.y >= isl.position.y + 2.5 && this.playerPos.y < isl.position.y + 12) {
        floorY = Math.max(floorY, isl.position.y + 5.0);
      }
    }

    this.currentSurface = getSurfaceTypeAt(this.playerPos.x, this.playerPos.z, rawFloor);

    // Dynamic low-altitude flight dust & leaf scatter disturbance
    if (this.flying && this.playerPos.y - floorY < 11 && speedMag > 16) {
      this.lowFlightVfxTimer -= dt;
      if (this.lowFlightVfxTimer <= 0) {
        this.lowFlightVfxTimer = 0.095;
        _tmpVec2.set(this.playerPos.x, floorY + 0.15, this.playerPos.z);
        this.vfx.spawnSurfaceSplash(_tmpVec2, this.playerVel, this.currentSurface, 0.58);
        if (this.currentSurface === 'grass') {
          this.vfx.spawnLeafScatter(_tmpVec2, this.playerVel, 4);
        }
      }
    }

    // Stick cleanly to undulating terrain slopes when walking/sprinting on ground (prevents accidental floating!)
    const snapTolerance = this.grounded && !this.flying ? 0.95 : 0.05;
    if (this.playerPos.y <= floorY + snapTolerance) {
      this.playerPos.y = floorY;
      if (!wasGrounded && (prevVy < -7 || this.descendingToGround)) {
        const impact = Math.min(1.5, Math.max(0.45, Math.abs(prevVy) / 22));
        this.landTimer = 0.26;
        this.vfx.spawnSurfaceSplash(this.playerPos, this.playerVel, this.currentSurface, impact * 1.15);
        if (prevVy < -16) {
          this.vfx.spawnShockwave(this.playerPos, 6 + impact * 3, '#e2e8f0', 0.34);
          if (this.sens.cameraShake) this.shakeAmp = Math.max(this.shakeAmp, 0.14 * impact);
        }
        sound.playLand(impact);
      }
      this.playerVel.y = Math.max(0, this.playerVel.y);
      this.grounded = true;
      // Clean exit from flight on deliberate descend OR F auto-landing transition
      if (this.flying && (descHeld || this.descendingToGround)) {
        this.flying = false;
        this.descendingToGround = false;
      }
    } else {
      this.grounded = false;
    }

    // Track current biome
    const nextBiome = getBiomeAt(this.playerPos.x, this.playerPos.z);
    if (nextBiome !== this.currentArea) {
      this.currentArea = nextBiome;
      this.profile.currentArea = nextBiome;
      const bDef = getBiomeDef(nextBiome);
      this.showBanner(bDef.name, bDef.subtitle);
    }

    // Surface-aware footstep sound
    const horizSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (!this.flying && this.grounded && horizSpeed > 3) {
      this.stepSoundTimer -= dt;
      if (this.stepSoundTimer <= 0) {
        this.stepSoundTimer = this.boosting || this.groundRushActive ? 0.21 : 0.35;
        sound.playFootstepSurface(this.currentSurface);
      }
    }

    // Rich state-machine animation selection (smoothly blended by dt exponential damping!)
    const descHeldNow =
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.ctrlKeyHeld ||
      Boolean(this.mobileHold.descend);
    const jumpHeldNow = this.keys.has('Space') || Boolean(this.mobileHold.jump);

    let anim = 'idle';
    if (this.transformTimer > 0) anim = 'transform';
    else if (this.hitTimer > 0) anim = 'hit';
    else if (this.attackTimer > 0) anim = this.attackAnim;
    else if (this.dodging) anim = 'dodge';
    else if (this.blocking) anim = 'block';
    else if (this.charging) anim = 'charge';
    else if (this.landTimer > 0 && !this.flying) anim = 'land';
    else if (this.flying) {
      if (horizSpeed > 4) anim = 'fly';
      else if (jumpHeldNow) anim = 'flyUp';
      else if (descHeldNow) anim = 'flyDown';
      else anim = 'hover';
    } else if (!this.grounded) {
      anim = this.playerVel.y > -2 ? 'jump' : 'fall';
    } else if (descHeldNow) {
      anim = 'crouch';
    } else if (horizSpeed > 18 && this.boosting) {
      anim = 'sprint';
    } else if (horizSpeed > 7) {
      anim = 'run';
    } else if (horizSpeed > 1.2) {
      anim = 'walk';
    }

    // Subtle head look-at toward locked target
    let lookYaw = 0;
    let lookPitch = 0;
    if (this.lockedTargetId) {
      const target = this.enemies.find((e) => e.id === this.lockedTargetId && e.alive);
      if (target) {
        const dy = Math.atan2(target.pos.x - this.playerPos.x, target.pos.z - this.playerPos.z) - this.playerYaw;
        lookYaw = THREE.MathUtils.clamp(((dy + Math.PI * 3) % (Math.PI * 2)) - Math.PI, -0.65, 0.65);
        lookPitch = THREE.MathUtils.clamp((this.playerPos.y - target.pos.y) * 0.03, -0.3, 0.3);
      }
    }

    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;
    // Gentle terrain-slope pitch/roll alignment when grounded so character plants naturally on hills
    const targetSlopePitch = !this.flying && this.grounded ? THREE.MathUtils.clamp((slopeX * Math.sin(this.playerYaw) + slopeZ * Math.cos(this.playerYaw)) * -0.18, -0.16, 0.16) : 0;
    this.playerRig.root.rotation.x = THREE.MathUtils.lerp(this.playerRig.root.rotation.x, targetSlopePitch, 1 - Math.exp(-10 * dt));
    animateCharacterRig(this.playerRig, anim, this.elapsed, {
      dt,
      charging: this.charging,
      boosting: this.boosting,
      form: this.activeForm,
      velocity: this.playerVel,
      lookYaw,
      lookPitch,
    });

    // Continuous Ki charge aura sparks + ground dust ring + subtle screen rumble
    const auraColor = this.getFormAuraColor();
    if (this.charging) {
      this.chargeVfxTimer -= dt;
      if (this.chargeVfxTimer <= 0) {
        this.chargeVfxTimer = 0.085;
        this.vfx.spawnAuraSparks(this.playerPos, auraColor, 4);
        if (this.grounded) {
          this.vfx.spawnGroundDust(this.playerPos, '#cbd5e1', 3, 7, 0.72);
        }
        this.shakeAmp = Math.max(this.shakeAmp, 0.032);
      }
    } else if (this.flying && this.boosting) {
      // Supersonic vapor ring & slipstream streaks during boost flight
      this.boostVfxTimer -= dt;
      if (this.boostVfxTimer <= 0) {
        this.boostVfxTimer = 0.16;
        const spd = this.playerVel.length();
        if (spd > 12) {
          _dirVec.copy(this.playerVel).multiplyScalar(1 / spd);
          _originVec.set(this.playerPos.x, this.playerPos.y + 1.0, this.playerPos.z).addScaledVector(_dirVec, 0.8);
          this.vfx.spawnShockwave(_originVec, 3.8, auraColor, 0.22, _dirVec);
          this.vfx.spawnDashLines(_originVec, _dirVec, '#e0f2fe', 4);
        }
      }
    }

    const nowBoostFlying = this.flying && this.boosting;
    if (nowBoostFlying && !this.wasBoostFlying) {
      sound.playBoostStart();
    }
    this.wasBoostFlying = nowBoostFlying;

    // Continuous audio modulation (rich flying hum/wind/shear + subtle transformed aura hum!)
    sound.updateContinuous(
      Math.min(1, this.playerVel.length() / 60),
      this.flying,
      this.charging,
      this.getEffectiveWeather(),
      this.activeForm !== 'base',
      this.boosting
    );
  }

  private resolvePlayerCollisions() {
    const pRadius = 0.78;
    const pHeight = 2.05;
    const px = this.playerPos.x;
    const py = this.playerPos.y;
    const pz = this.playerPos.z;

    // 1. Solid world Box3 colliders (mesas, arches, windmill, ruins pillars, bridge)
    for (let i = 0; i < this.world.cameraColliders.length; i++) {
      const box = this.world.cameraColliders[i];
      if (py + pHeight < box.min.y || py > box.max.y) continue;
      const cx = Math.max(box.min.x, Math.min(this.playerPos.x, box.max.x));
      const cz = Math.max(box.min.z, Math.min(this.playerPos.z, box.max.z));
      const dx = this.playerPos.x - cx;
      const dz = this.playerPos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < pRadius * pRadius) {
        const d = Math.sqrt(d2);
        if (d > 0.001) {
          const push = pRadius - d;
          this.playerPos.x += (dx / d) * push;
          this.playerPos.z += (dz / d) * push;
        } else {
          // Inside box: push out along shortest axis
          const dl = Math.abs(this.playerPos.x - box.min.x);
          const dr = Math.abs(box.max.x - this.playerPos.x);
          const db = Math.abs(this.playerPos.z - box.min.z);
          const df = Math.abs(box.max.z - this.playerPos.z);
          const m = Math.min(dl, dr, db, df);
          if (m === dl) this.playerPos.x = box.min.x - pRadius;
          else if (m === dr) this.playerPos.x = box.max.x + pRadius;
          else if (m === db) this.playerPos.z = box.min.z - pRadius;
          else this.playerPos.z = box.max.z + pRadius;
        }
      }
    }

    // 2. Solid cylinder colliders (instanced boulders, destructible rocks, mountain sections, destructible trees, crates)
    const cylinders = this.world.solidCylinders;
    for (let i = 0; i < cylinders.length; i++) {
      const c = cylinders[i];
      if (!c.enabled) continue;
      if (py + pHeight < c.y || py > c.y + c.h) continue;
      const dx = this.playerPos.x - c.x;
      const dz = this.playerPos.z - c.z;
      const minD = c.r + pRadius;
      if (Math.abs(dx) > minD || Math.abs(dz) > minD) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = minD - d;
        this.playerPos.x += (dx / d) * push;
        this.playerPos.z += (dz / d) * push;
      }
    }

    // 3. Instanced forest tree trunks (fast bounding rejection)
    const trees = this.world.forest.treeColliders;
    for (let i = 0; i < trees.length; i++) {
      const tc = trees[i];
      if (Math.abs(px - tc.x) > tc.r + pRadius || Math.abs(pz - tc.z) > tc.r + pRadius) continue;
      if (py + pHeight < tc.y || py > tc.y + tc.h) continue;
      const dx = this.playerPos.x - tc.x;
      const dz = this.playerPos.z - tc.z;
      const minD = tc.r + pRadius;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = minD - d;
        this.playerPos.x += (dx / d) * push;
        this.playerPos.z += (dz / d) * push;
      }
    }
  }

  private updateEnemies(dt: number, t: number) {
    for (const e of this.enemies) {
      if (!e.alive) {
        e.respawnTimer -= dt;
        if (e.respawnTimer <= 0) {
          e.alive = true;
          e.hp = e.maxHp;
          e.pos.copy(e.homePos);
          e.rig.root.visible = true;
        }
        continue;
      }

      if (e.hitFlash > 0) {
        e.hitFlash -= dt;
        e.rig.primaryMat.emissive.set(e.hitFlash > 0 ? '#ffffff' : '#000000');
        e.rig.primaryMat.emissiveIntensity = e.hitFlash > 0 ? 0.8 : 0;
      }

      const d2 = e.pos.distanceToSquared(this.playerPos);
      const aggroRange = e.isBoss ? 52 : 34;

      if (this.phase === 'playing' && d2 < aggroRange * aggroRange) {
        const distToPlayer = Math.sqrt(d2);
        const toP = _tmpVec2.copy(this.playerPos).sub(e.pos);
        toP.y = 0;
        const hDist = toP.length();
        e.yaw = Math.atan2(toP.x, toP.z);

        e.attackCooldown -= dt;
        if (e.windupTimer > 0) {
          e.windupTimer -= dt;
          e.rig.auraGroup.visible = true;
          e.rig.auraMat.color.set('#ef4444');
          if (e.windupTimer <= 0) {
            if (distToPlayer < (e.isBoss ? 8.5 : 5.5)) {
              const dmg = Math.max(8, (e.isBoss ? 68 : 28) * (1 - Math.min(0.6, this.profile.stats.defense * 0.01)) * (this.blocking ? 0.35 : 1) * (this.shieldTimer > 0 ? 0.2 : 1) * (this.dodging ? 0 : 1));
              if (dmg > 0) {
                this.hp = Math.max(0, this.hp - dmg);
                this.hitTimer = 0.2;
                this.shakeAmp = Math.max(this.shakeAmp, this.blocking ? 0.1 : 0.22);
                if (this.blocking) {
                  _originVec.set(this.playerPos.x, this.playerPos.y + 1.3, this.playerPos.z);
                  this.vfx.spawnBurst(_originVec, '#e0f2fe', 10, 12, 0.85);
                  sound.playBlock();
                } else {
                  sound.playHit(e.isBoss);
                }
                _tmpVec2.set(this.playerPos.x, this.playerPos.y + 2.3, this.playerPos.z);
                this.spawnFloatingDamage(_tmpVec2, `-${Math.round(dmg)}`, this.blocking ? '#93c5fd' : '#fb7185', false);
                if (this.hp <= 0) {
                  this.hp = this.profile.stats.maxHp;
                  this.teleportToBiome('verdant');
                  this.showBanner('Defeated!', 'Revived at Verdant Valley');
                }
              }
            } else {
              // Ranged Aether shot from boss or enemy
              _originVec.set(e.pos.x, e.pos.y + 1.6, e.pos.z);
              _dirVec.set(this.playerPos.x - e.pos.x, this.playerPos.y + 1.0 - (e.pos.y + 1.5), this.playerPos.z - e.pos.z).normalize();
              this.vfx.spawnProjectile(_originVec, _dirVec, 32, e.isBoss ? 1.15 : 0.62, '#fb7185', e.isBoss ? 62 : 24, false);
              sound.playKiBlast();
            }
          }
        } else if (hDist > (e.isBoss ? 6.5 : 4.2)) {
          toP.normalize();
          const chaseSpd = e.isBoss ? 10.5 : 8.5;
          e.vel.x = THREE.MathUtils.lerp(e.vel.x, toP.x * chaseSpd, 4 * dt);
          e.vel.z = THREE.MathUtils.lerp(e.vel.z, toP.z * chaseSpd, 4 * dt);
        } else if (e.attackCooldown <= 0) {
          e.windupTimer = e.isBoss ? 0.65 : 0.55;
          e.attackCooldown = e.isBoss ? 2.6 : 2.3;
        }
      } else {
        e.vel.multiplyScalar(0.88);
      }

      // Real gravity for airborne launched enemies (no instant teleport to ground!)
      const minFloor = groundHeightAt(e.pos.x, e.pos.z);
      if (e.pos.y > minFloor + 0.05 || e.vel.y > 0) {
        e.vel.y -= 28 * dt;
      }
      e.pos.addScaledVector(e.vel, dt);
      e.vel.x *= 0.92;
      e.vel.z *= 0.92;
      if (e.pos.y <= minFloor) {
        if (e.vel.y < -18) {
          this.detonateEnvironmentBlast(e.pos, 7.6, 1.9, '#facc15', 0, 0.9);
          sound.playLand(1.2);
        }
        e.pos.y = minFloor;
        e.vel.y = 0;
      }

      e.rig.root.position.copy(e.pos);
      e.rig.root.rotation.y = e.yaw;
      if (d2 < 36100 && (d2 < 4900 || this.animFrame % 3 === 0)) {
        const eAnim = e.hitFlash > 0 ? 'hit' : e.windupTimer > 0 ? 'charge' : e.vel.lengthSq() > 2.25 ? 'run' : 'idle';
        animateCharacterRig(e.rig, eAnim, t + e.pos.x * 0.05, {
          dt: d2 < 4900 ? dt : dt * 3,
          simplified: d2 > 1936,
        });
      }
    }
  }

  public getProjectileUpperAltitude(): number {
    return this.projectileUpperAltitude;
  }

  public setProjectileUpperAltitude(altitude: number) {
    if (Number.isFinite(altitude) && altitude > 0) {
      this.projectileUpperAltitude = altitude;
    }
  }

  private updateProjectiles(dt: number) {
    for (let i = this.vfx.projectiles.length - 1; i >= 0; i--) {
      const p = this.vfx.projectiles[i];
      p.life += dt;
      p.prevPos.copy(p.mesh.position);
      const nextPos = _desiredPosVec.copy(p.mesh.position).addScaledVector(p.vel, dt);

      let bestT = Infinity;
      let hitKind: null | 'enemy' | 'player' | 'shenron' | 'destructible' | 'world' | 'altitude' = null;
      let hitEnemyIdx = -1;
      let hitDestIdx = -1;
      let hitWorldMat: 'rock' | 'soil' | 'wood' | 'grass' | 'sand' | 'snow' | 'metal' | 'water' = 'rock';
      let hitTerrain = false;

      if (p.fromPlayer) {
        for (let j = 0; j < this.enemies.length; j++) {
          const e = this.enemies[j];
          if (!e.alive) continue;
          _tmpVec.set(e.pos.x, e.pos.y + 1.4, e.pos.z);
          const hitRad = p.radius + (e.isBoss ? 2.8 : 1.7);
          const t = segmentSphereHitT(p.prevPos, nextPos, _tmpVec, hitRad);
          if (t !== null && t < bestT) {
            bestT = t;
            hitKind = 'enemy';
            hitEnemyIdx = j;
            _hitPtVec.copy(p.prevPos).lerp(nextPos, t);
          }
        }

        // Swept projectile collision against colossal Shenron boss
        const shT = this.shenron.checkSegmentHit(p.prevPos, nextPos, p.radius);
        if (shT !== null && shT < bestT) {
          bestT = shT;
          hitKind = 'shenron';
          _hitPtVec.copy(p.prevPos).lerp(nextPos, shT);
        }
      } else {
        // Swept collision against player torso
        _tmpVec.set(this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z);
        const hitRad = p.radius + 1.2;
        const pt = segmentSphereHitT(p.prevPos, nextPos, _tmpVec, hitRad);
        if (pt !== null && pt < bestT) {
          bestT = pt;
          hitKind = 'player';
          _hitPtVec.copy(p.prevPos).lerp(nextPos, pt);
        }
      }

      // Swept destructible object impacts (boulders, cliffs, trees, crates, ruin pillars)
      for (let dIdx = 0; dIdx < this.world.destructibles.length; dIdx++) {
        const d = this.world.destructibles[dIdx];
        if (!d.alive) continue;
        const col = this.world.solidCylinders[d.colliderIndex];
        let dtHit: number | null = null;
        if (col && col.enabled && (d.kind === 'tree' || d.kind === 'mountain_section' || d.kind === 'ruin_prop' || d.kind === 'metal_prop')) {
          dtHit = segmentCylinderHitT(p.prevPos, nextPos, col.x, col.y, col.z, col.r + p.radius, col.h);
        } else {
          dtHit = segmentSphereHitT(p.prevPos, nextPos, d.pos, p.radius + d.radius * 0.95);
        }
        if (dtHit !== null && dtHit < bestT) {
          bestT = dtHit;
          hitKind = 'destructible';
          hitDestIdx = dIdx;
          _hitPtVec.copy(p.prevPos).lerp(nextPos, dtHit);
        }
      }

      // Swept solid structure bounding boxes (buildings, windmill, arches, pillars)
      for (let bi = 0; bi < this.world.cameraColliders.length; bi++) {
        const bt = segmentBoxHitT(p.prevPos, nextPos, this.world.cameraColliders[bi], p.radius);
        if (bt !== null && bt < bestT) {
          bestT = bt;
          hitKind = 'world';
          hitTerrain = false;
          hitWorldMat = 'rock';
          _hitPtVec.copy(p.prevPos).lerp(nextPos, bt);
        }
      }

      // Swept solid world cylinders (static rocks, cliff faces, trees, pillars)
      for (let ci = 0; ci < this.world.solidCylinders.length; ci++) {
        const col = this.world.solidCylinders[ci];
        if (!col.enabled) continue;
        const ct = segmentCylinderHitT(p.prevPos, nextPos, col.x, col.y, col.z, col.r + p.radius, col.h);
        if (ct !== null && ct < bestT) {
          bestT = ct;
          hitKind = 'world';
          hitTerrain = false;
          hitWorldMat = col.tag?.startsWith('dtree_') ? 'wood' : col.tag?.startsWith('metal_') ? 'metal' : 'rock';
          _hitPtVec.copy(p.prevPos).lerp(nextPos, ct);
        }
      }

      // Swept terrain & mountain heightfield check (prevents tunneling through steep ridges)
      const terrainT = sweepTerrainHitT(p.prevPos, nextPos, p.radius, groundHeightAt, _samplePtVec);
      if (terrainT !== null && terrainT < bestT) {
        bestT = terrainT;
        hitKind = 'world';
        hitTerrain = true;
        _hitPtVec.copy(_samplePtVec);
      }

      // Upper-world altitude boundary termination (no horizontal distance or lifetime despawn)
      if (hitKind === null && nextPos.y >= this.projectileUpperAltitude) {
        const dy = nextPos.y - p.prevPos.y;
        const altT = dy > 1e-6 ? THREE.MathUtils.clamp((this.projectileUpperAltitude - p.prevPos.y) / dy, 0, 1) : 1;
        hitKind = 'altitude';
        _hitPtVec.copy(p.prevPos).lerp(nextPos, altT);
        _hitPtVec.y = this.projectileUpperAltitude;
      }

      if (hitKind === null) {
        p.mesh.position.copy(nextPos);
        continue;
      }

      // Move projectile to exact swept contact point and finish impact effects BEFORE cleanup
      p.mesh.position.copy(_hitPtVec);
      const isBig = p.radius > 1.0;

      if (hitKind === 'enemy' && hitEnemyIdx >= 0) {
        const e = this.enemies[hitEnemyIdx];
        _dirVec.copy(p.vel).normalize();
        this.damageEnemy(e, p.damage, isBig, _dirVec, isBig ? 20 : 12);
        if (isBig) {
          this.vfx.spawnExplosion(p.mesh.position, p.color, Math.min(3.2, 0.9 + p.radius * 0.32));
          sound.playExplosion(Math.min(1.6, 0.8 + p.radius * 0.08));
        } else {
          this.vfx.spawnBurst(p.mesh.position, p.color, 14, 15);
        }
      } else if (hitKind === 'shenron') {
        this.damageShenron(p.damage, p.mesh.position.clone());
        if (isBig) {
          this.vfx.spawnExplosion(p.mesh.position, p.color, Math.min(3.0, 0.95 + p.radius * 0.3));
          sound.playExplosion(1.1);
        }
      } else if (hitKind === 'player') {
        if (p.damage > 0 && !this.dodging) {
          const dmg = Math.max(6, p.damage * (this.blocking ? 0.3 : 1) * (this.shieldTimer > 0 ? 0.2 : 1));
          this.hp = Math.max(0, this.hp - dmg);
          this.hitTimer = 0.18;
          this.vfx.spawnBurst(p.mesh.position, p.color, 12, 12);
          if (this.blocking) sound.playBlock();
          else sound.playHit(p.radius > 0.9);
          _tmpVec2.set(this.playerPos.x, this.playerPos.y + 2.2, this.playerPos.z);
          this.spawnFloatingDamage(_tmpVec2, `-${Math.round(dmg)}`, this.blocking ? '#93c5fd' : '#fb7185', false);
        } else {
          this.vfx.spawnBurst(p.mesh.position, p.color, 10, 10);
        }
      } else if (hitKind === 'destructible' && hitDestIdx >= 0) {
        const d = this.world.destructibles[hitDestIdx];
        if (p.damage > 0) {
          _dirVec.copy(p.vel).normalize();
          const impR = Math.min(32, Math.max(5.5, p.radius * 4.2));
          const impStr = Math.min(2.4, Math.max(0.65, 0.65 + p.radius * 0.22));
          this.applyPhysicalImpact(
            {
              point: p.mesh.position.clone(),
              direction: _dirVec,
              strength: impStr,
              radius: impR,
              material: d.material || 'rock',
              attackKind: 'blast',
            },
            p.color,
            p.damage
          );
        }
        if (isBig) this.vfx.spawnExplosion(p.mesh.position, p.color, Math.min(3.4, 0.95 + p.radius * 0.34));
        else this.vfx.spawnBurst(p.mesh.position, p.color, 12, 14);
      } else if (hitKind === 'world') {
        const mat = hitTerrain ? getMaterialAt(p.mesh.position.x, p.mesh.position.z) : hitWorldMat;
        if (p.damage > 0) {
          _dirVec.copy(p.vel).normalize();
          const impR = Math.min(32, Math.max(5.5, p.radius * 4.2));
          const impStr = Math.min(2.4, Math.max(0.65, 0.65 + p.radius * 0.22));
          this.applyPhysicalImpact(
            {
              point: p.mesh.position.clone(),
              direction: _dirVec,
              strength: impStr,
              radius: impR,
              material: mat,
              attackKind: 'blast',
            },
            p.color,
            p.damage
          );
        }
        if (isBig && mat !== 'water') {
          this.vfx.spawnExplosion(p.mesh.position, p.color, Math.min(3.4, 0.95 + p.radius * 0.34));
        } else if (p.damage === 0) {
          this.vfx.spawnBurst(p.mesh.position, p.color, 12, 12);
        }
      } else if (hitKind === 'altitude') {
        this.vfx.spawnBurst(p.mesh.position, p.color, 10, 12);
      }

      this.vfx.removeProjectile(i);
    }
  }

  private getEffectiveWeather(): WeatherId {
    return this.weatherOverride ?? getBiomeDef(this.currentArea).defaultWeather;
  }

  private updateAtmosphere(dt: number) {
    const bDef = getBiomeDef(this.currentArea);
    const daySin = Math.sin(this.timeOfDay * Math.PI);
    const nightMix = THREE.MathUtils.clamp(1 - daySin * 1.4, 0, 1);

    const shMix = this.shenron.getSkyMix();
    const shFlash = this.shenron.getLightningFlash();
    const shStatus = this.shenron.getStatus();

    _topCol.set(bDef.skyTop).lerp(_nightTop, nightMix * 0.78).lerp(_shenronTop, shMix * 0.92);
    _horCol.set(bDef.skyHorizon).lerp(_nightHor, nightMix * 0.8).lerp(_shenronHor, shMix * 0.88);
    _fogCol.set(bDef.fogColor).lerp(_nightFog, nightMix * 0.78).lerp(_shenronFog, shMix * 0.86);
    if (shFlash > 0.02) {
      _horCol.lerp(_weatherStorm, shFlash * 0.55);
      _fogCol.lerp(_weatherStorm, shFlash * 0.25);
    }

    this.world.skyUniforms.uTopColor.value.lerp(_topCol, dt * 1.5);
    this.world.skyUniforms.uHorizonColor.value.lerp(_horCol, dt * 1.5);
    (this.scene.background as THREE.Color).lerp(_fogCol, dt * 1.5);
    (this.scene.fog as THREE.FogExp2).color.lerp(_fogCol, dt * 1.5);
    const targetFogDensity = bDef.fogDensity + shMix * 0.0008;
    (this.scene.fog as THREE.FogExp2).density = THREE.MathUtils.lerp((this.scene.fog as THREE.FogExp2).density, targetFogDensity, dt * 1.2);

    this.keyLight.intensity = (0.75 + daySin * 1.45) * (1 - shMix * 0.42) + shFlash * 1.45;
    this.hemiLight.intensity = (0.45 + daySin * 0.52) * (1 - shMix * 0.25) + shFlash * 0.95;

    // Single dynamic emerald point light illuminates landscape during Shenron arrival & attacks (GT 610-safe!)
    if (shStatus.phase === 'summoning' || shStatus.phase === 'active') {
      this.shenronLight.position.set(shStatus.headPos[0], shStatus.headPos[1] - 12, shStatus.headPos[2] + 18);
      this.shenronLight.intensity = 2.4 + shFlash * 8.5 + shStatus.combatPhase * 0.8;
    } else {
      this.shenronLight.intensity = 0;
    }
    // Texel-snap shadow camera target to 4m grid to eliminate shadow edge shimmer & GPU thrashing
    const sx = Math.round(this.playerPos.x / 4) * 4;
    const sy = Math.round(this.playerPos.y / 4) * 4;
    const sz = Math.round(this.playerPos.z / 4) * 4;
    if (sx !== this.lastShadowX || sy !== this.lastShadowY || sz !== this.lastShadowZ) {
      this.lastShadowX = sx;
      this.lastShadowY = sy;
      this.lastShadowZ = sz;
      this.keyLight.position.set(sx - 92, sy + 150, sz - 120);
      this.keyLight.target.position.set(sx, sy, sz);
      if (this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    // Cloud drift across expanded horizon
    for (const sp of this.world.cloudSprites) {
      sp.position.x += dt * 1.9;
      if (sp.position.x > 1650) sp.position.x = -1650;
    }

    // Weather particles around player (zero-GC color reuse!)
    const weather = this.getEffectiveWeather();
    this.world.weatherParticles.position.set(this.playerPos.x, this.playerPos.y - 32, this.playerPos.z);
    if (weather === 'snow') {
      this.world.weatherMat.opacity = 0.72;
      this.world.weatherMat.color.copy(_weatherSnow);
      this.world.weatherMat.size = 0.85;
    } else if (weather === 'sandstorm') {
      this.world.weatherMat.opacity = 0.58;
      this.world.weatherMat.color.copy(_weatherSand);
      this.world.weatherMat.size = 1.05;
    } else if (weather === 'storm') {
      this.world.weatherMat.opacity = 0.68;
      this.world.weatherMat.color.copy(_weatherStorm);
      this.world.weatherMat.size = 0.65;
    } else {
      this.world.weatherMat.opacity = 0.0;
    }

    if (this.world.weatherMat.opacity > 0.01) {
      const pos = this.world.weatherParticles.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let px = pos.getX(i);
        let py = pos.getY(i);
        py -= (weather === 'storm' ? 42 : weather === 'snow' ? 9 : 7) * dt;
        px += (weather === 'sandstorm' ? 32 : 5) * dt;
        if (py < 0) py = 110;
        if (px > 90) px = -90;
        pos.setXY(i, px, py);
      }
      pos.needsUpdate = true;
    }
  }

  private updateCamera(dt: number) {
    // Dynamic FOV during boost flight (only recompute projection matrix when FOV changes!)
    const speedRatio = Math.min(1, this.playerVel.length() / 75);
    const targetFov = this.phase === 'creator' ? (this.creatorZoom === 'face' ? 32 : 38) : 58 + (this.flying && this.boosting ? 14 : speedRatio * 7);
    const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-8 * dt));
    if (Math.abs(nextFov - this.camera.fov) > 0.04) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    if (this.phase === 'title') {
      // Sweeping heroic vista showcasing the huge forest valley, river, stone arches, village & distant peaks
      const sway = Math.sin(this.elapsed * 0.2) * 1.4;
      this.camera.position.set(this.playerPos.x + sway, this.playerPos.y + 1.9, this.playerPos.z + 6.8);
      this.camera.lookAt(this.playerPos.x - 2.0, this.playerPos.y - 1.2, this.playerPos.z - 42);
      return;
    }

    if (this.phase === 'creator') {
      const lookY = this.creatorZoom === 'face' ? 1.58 : 0.96;
      const camY = this.creatorZoom === 'face' ? 1.62 : 1.18;
      const cx = this.playerPos.x + Math.sin(this.camYaw) * this.camDist;
      const cz = this.playerPos.z + Math.cos(this.camYaw) * this.camDist;
      _tmpVec.set(cx, this.playerPos.y + camY, cz);
      this.camera.position.lerp(_tmpVec, 1 - Math.exp(-10 * dt));
      this.camera.lookAt(this.playerPos.x, this.playerPos.y + lookY, this.playerPos.z);
      return;
    }

    if (this.camMode === 'first') {
      _eyeVec.set(this.playerPos.x, this.playerPos.y + 1.72, this.playerPos.z);
      this.camera.position.copy(_eyeVec);
      const cp = Math.cos(this.camPitch);
      _lookVec.set(
        _eyeVec.x - Math.sin(this.camYaw) * cp,
        _eyeVec.y - Math.sin(this.camPitch),
        _eyeVec.z - Math.cos(this.camYaw) * cp
      );
      this.camera.lookAt(_lookVec);
      return;
    }

    // Lock-on camera tracking keeping selected enemy centered inside frame
    if (this.lockedTargetId && this.sens.lockOnStrength > 0.01) {
      const target = this.enemies.find((e) => e.id === this.lockedTargetId && e.alive);
      if (target) {
        const dx = this.playerPos.x - target.pos.x;
        const dz = this.playerPos.z - target.pos.z;
        const desiredYaw = Math.atan2(dx, dz);
        let d = desiredYaw - this.camYaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        const lockRate = 1.5 + this.sens.lockOnStrength * 10.5;
        this.camYaw += d * (1 - Math.exp(-lockRate * dt));
      }
    }

    _pivotVec.set(this.playerPos.x, this.playerPos.y + 1.65, this.playerPos.z);
    const offsetX = Math.sin(this.camYaw) * Math.cos(this.camPitch) * this.camDist;
    const offsetY = Math.sin(this.camPitch) * this.camDist + 0.85;
    const offsetZ = Math.cos(this.camYaw) * Math.cos(this.camPitch) * this.camDist;
    _desiredPosVec.set(_pivotVec.x + offsetX, _pivotVec.y + offsetY, _pivotVec.z + offsetZ);

    // Zero-GC camera collision detection (4 samples, skips terrain checks when high above ground)
    const checkTerrainCam = this.playerPos.y - this.lastFloorY < 28;
    const samples = 4;
    let bestT = 1.0;
    for (let s = 1; s <= samples; s++) {
      const frac = s / samples;
      _samplePtVec.copy(_pivotVec).lerp(_desiredPosVec, frac);
      if (checkTerrainCam) {
        const gY = groundHeightAt(_samplePtVec.x, _samplePtVec.z) + 1.15;
        if (_samplePtVec.y < gY) {
          bestT = Math.min(bestT, Math.max(0.28, frac - 0.08));
          _desiredPosVec.y = Math.max(_desiredPosVec.y, gY);
          break;
        }
      }
      for (let bi = 0; bi < this.world.cameraColliders.length; bi++) {
        if (this.world.cameraColliders[bi].containsPoint(_samplePtVec)) {
          bestT = Math.min(bestT, Math.max(0.26, frac - 0.12));
          s = samples + 1;
          break;
        }
      }
    }
    if (bestT < 1.0) {
      _desiredPosVec.copy(_pivotVec).lerp(_desiredPosVec, bestT);
      if (checkTerrainCam) {
        const minG = groundHeightAt(_desiredPosVec.x, _desiredPosVec.z) + 1.1;
        if (_desiredPosVec.y < minG) _desiredPosVec.y = minG;
      }
    }

    const camRate = THREE.MathUtils.lerp(24, 5.5, THREE.MathUtils.clamp(this.sens.cameraSmoothing, 0, 1));
    this.camera.position.lerp(_desiredPosVec, 1 - Math.exp(-camRate * dt));
    if (this.shakeAmp > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmp;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmp;
    }
    this.camera.lookAt(_pivotVec.x, _pivotVec.y + 0.15, _pivotVec.z);
  }

  private emitHud() {
    const locked = this.lockedTargetId ? this.enemies.find((e) => e.id === this.lockedTargetId && e.alive) : null;
    const activeBoss = this.enemies.find((e) => e.isBoss && e.alive && e.pos.distanceToSquared(this.playerPos) < 18225) || null;
    const nearbyNpc = this.findNearestNpc(10.5);
    const bDef = getBiomeDef(this.currentArea);

    let lockedInfo: HudSnapshot['lockedTarget'] = null;
    if (locked) {
      _lockedOffset.set(0, locked.isBoss ? 2.6 : 1.5, 0);
      _projVec.copy(locked.pos).add(_lockedOffset).project(this.camera);
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      lockedInfo = {
        name: locked.name,
        hp: Math.round(locked.hp),
        maxHp: Math.round(locked.maxHp),
        dist: Math.round(locked.pos.distanceTo(this.playerPos)),
        isBoss: locked.isBoss,
        sx: (_projVec.x * 0.5 + 0.5) * w,
        sy: (-_projVec.y * 0.5 + 0.5) * h,
        onScreen: _projVec.z < 1 && Math.abs(_projVec.x) <= 1.0 && Math.abs(_projVec.y) <= 1.0,
      };
    }

    this.cb.onHudUpdate({
      hp: Math.round(this.hp),
      maxHp: Math.round(this.profile.stats.maxHp),
      aether: Math.round(this.aether),
      maxAether: Math.round(this.profile.stats.maxAether),
      stamina: Math.round(this.stamina),
      maxStamina: Math.round(this.profile.stats.maxStamina),
      level: this.profile.level,
      xp: Math.round(this.profile.xp),
      xpToNext: Math.round(this.profile.xpToNext),
      powerLevel: this.profile.powerLevel,
      flying: this.flying,
      grounded: this.grounded,
      boosting: this.boosting,
      charging: this.charging,
      blocking: this.blocking,
      speedKmh: Math.round(this.playerVel.length() * 3.6),
      verticalSpeed: Number(this.playerVel.y.toFixed(1)),
      altitude: Math.max(0, Math.round(this.playerPos.y - WATER_LEVEL)),
      area: this.currentArea,
      areaName: bDef.name,
      weather: this.getEffectiveWeather(),
      timeOfDay: this.timeOfDay,
      form: this.activeForm,
      combo: this.comboCount,
      comboTimer: this.comboTimer,
      comboStage: this.comboStage,
      comboRating: this.getComboRating(this.comboCount),
      beamActive: this.beamActive,
      beamHeat: Math.round(this.beamHeat),
      beamOverheated: this.beamOverheated,
      groundRushActive: this.groundRushActive,
      groundRushCooldown: Number(this.groundRushCooldown.toFixed(1)),
      instinctActive: this.instinctActive,
      instinctRemaining: Number(this.instinctRemaining.toFixed(1)),
      instinctCooldown: Number(this.instinctCooldown.toFixed(1)),
      surfaceType: this.currentSurface,
      cooldowns: { ...this.cooldowns },
      playerId: this.myPlayerId,
      mpConnected: this.mpConnected,
      netLatencyMs: this.netLatencyMs,
      playerPos: { x: this.playerPos.x, y: this.playerPos.y, z: this.playerPos.z, yaw: this.playerYaw },
      lockedTarget: lockedInfo,
      aimTarget: {
        kind: this.lastAimState.kind,
        name: this.lastAimState.targetName,
        distance: Math.round(this.lastAimState.distance),
        canHit: this.lastAimState.canHit,
        inMeleeRange: this.lastAimState.inMeleeRange,
      },
      activeBoss: this.shenron.isBossActive()
        ? (() => {
            const ss = this.shenron.getStatus();
            return {
              id: 'shenron_boss',
              name: ss.name,
              title: ss.title,
              hp: ss.hp,
              maxHp: ss.maxHp,
              combatPhase: ss.combatPhase,
              abilityName: ss.abilityName,
            };
          })()
        : activeBoss
          ? {
              id: activeBoss.id,
              name: activeBoss.name,
              title: activeBoss.title || 'World Boss',
              hp: Math.round(activeBoss.hp),
              maxHp: Math.round(activeBoss.maxHp),
            }
          : null,
      nearbyNpc,
      nearbyPrompt: nearbyNpc ? `E · Talk to ${nearbyNpc.name}` : null,
      remoteMarkers: Array.from(this.remotes.values()).map((r) => ({
        id: r.id,
        name: r.state.name,
        x: r.currentPos.x,
        z: r.currentPos.z,
        color: String(r.state.appearance?.primaryColor || '#38bdf8'),
      })),
      remoteNameplates: (() => {
        if (!this.sens.showNameplates && !this.instinctActive) return [];
        const plates: RemoteNameplate[] = [];
        const maxD = this.instinctActive ? this.sens.instinctRange : 110;
        for (const r of this.remotes.values()) {
          const dist = r.currentPos.distanceTo(this.playerPos);
          if (dist > maxD) continue;
          _lockedOffset.set(0, 2.35, 0);
          _projVec.copy(r.currentPos).add(_lockedOffset).project(this.camera);
          if (_projVec.z >= 1 || Math.abs(_projVec.x) > 1.05 || Math.abs(_projVec.y) > 1.05) continue;
          plates.push({
            id: r.id,
            name: r.state.name,
            level: r.state.level || 1,
            distance: Math.round(dist),
            sx: (_projVec.x * 0.5 + 0.5) * 100,
            sy: (-_projVec.y * 0.5 + 0.5) * 100,
            color: String(r.state.appearance?.primaryColor || '#38bdf8'),
            highlighted: this.instinctActive,
            beamActive: Boolean(r.beamActive),
            hpPct: Math.max(0, Math.min(100, ((r.state.hp || 100) / Math.max(1, r.state.maxHp || 100)) * 100)),
          });
        }
        return plates;
      })(),
      enemyMarkers: this.enemies.filter((e) => e.alive).map((e) => ({ id: e.id, x: e.pos.x, z: e.pos.z, isBoss: e.isBoss })),
      npcMarkers: this.cachedNpcMarkers,
      damages: [...this.damages],
      bannerText: this.bannerText,
      bannerSub: this.bannerSub,
      cameraMode: this.camMode,
      pointerLocked: this.pointerLocked,
      fps: this.fpsDisplay,
      perf: (() => {
        this.renderer.getDrawingBufferSize(this.drawBufSize);
        return {
          fps: this.fpsDisplay,
          frameTimeMs: Number(this.frameTimeMs.toFixed(1)),
          drawCalls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          visibleObjects: this.visibleObjectsCount,
          loadedAssets: assetManager.getLoadedAssetCount(),
          renderWidth: Math.round(this.drawBufSize.x),
          renderHeight: Math.round(this.drawBufSize.y),
          activePreset: this.quality,
          gpuLabel: this.gpuCaps.gpuLabel,
          webglVersion: this.gpuCaps.webglVersion,
          autoScalePct: Math.round(this.adaptiveQuality.currentScaleMult * 100),
          ...this.destruction.getStats(),
        };
      })(),
      dragonBalls: this.shenron.getBallsHud(),
      canSummonShenron: this.shenron.canSummon(),
      shenronActive: this.shenron.isBossActive(),
      shenronIntro: this.shenronIntroTimer > 0
        ? (() => {
            const ss = this.shenron.getStatus();
            return {
              active: true,
              progress: ss.summonProgress,
              subtitle: ss.phase === 'summoning' ? 'THE ETERNAL DRAGON EMERGES' : 'ETERNAL DRAGON OF THE SEVEN ORBS',
            };
          })()
        : null,
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    if (this.beamSlotTimeoutId) window.clearTimeout(this.beamSlotTimeoutId);
    for (const tid of this.rapidTimeouts) window.clearTimeout(tid);
    for (const tid of this.breathTimeouts) window.clearTimeout(tid);
    this.rapidTimeouts.length = 0;
    this.breathTimeouts.length = 0;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDown);
    this.renderer.domElement.removeEventListener('touchstart', this.onTouchStartCreator);
    window.removeEventListener('touchmove', this.onTouchMoveCreator);
    window.removeEventListener('touchend', this.onTouchEndCreator);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.vfx.dispose();
    this.destruction.dispose();
    this.shenron.dispose();
    this.instinctRingGeo.dispose();
    clearTerrainCraters();
    // Clean up procedural GPU textures & scene buffers without destroying shared singleton outline shaders
    Object.values(this.tex).forEach((t) => {
      if (t && typeof t.dispose === 'function') t.dispose();
    });
    this.scene.traverse((obj) => {
      if (obj.userData?.__isOutline) return;
      const m = obj as THREE.Mesh;
      if (m.geometry && typeof m.geometry.dispose === 'function') m.geometry.dispose();
      if (Array.isArray(m.material)) {
        m.material.forEach((mat) => mat.dispose());
      } else if (m.material && typeof m.material.dispose === 'function') {
        m.material.dispose();
      }
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

export { BIOMES };
