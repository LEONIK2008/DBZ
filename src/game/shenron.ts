import * as THREE from 'three';
import { WATER_LEVEL, groundHeightAt } from './terrain';
import { segmentSphereHitT } from './vfx';

export type ShenronAbilityId =
  | 'dragon_thunder'
  | 'dragon_breath'
  | 'serpent_storm'
  | 'dragon_meteor'
  | 'ancient_roar'
  | 'divine_explosion';

export interface DragonBallHudInfo {
  id: number; // 1..7
  label: string;
  collected: boolean;
  x: number;
  z: number;
}

export interface ShenronHudStatus {
  phase: 'hidden' | 'summoning' | 'active' | 'defeated';
  combatPhase: 1 | 2 | 3;
  hp: number;
  maxHp: number;
  name: string;
  title: string;
  skyMix: number; // 0..1 dark emerald storm sky blend
  windIntensity: number; // 0..1 environmental wind multiplier
  lightningFlash: number; // 0..1 brief emerald lightning sky illumination
  abilityName: string | null;
  summonProgress: number; // 0..1 cinematic entry progress
  headPos: [number, number, number];
  arenaCenter: [number, number, number];
}

export interface ShenronAttackPayload {
  kind: ShenronAbilityId;
  origin?: [number, number, number];
  direction?: [number, number, number];
  targets?: Array<[number, number, number]>;
  radius?: number;
  phase: 1 | 2 | 3;
}

export interface ShenronCallbacks {
  onBallCollected: (id: number, total: number, label: string) => void;
  onAllBallsCollected: () => void;
  onSummonStart: (arenaCenter: THREE.Vector3) => void;
  onSummonComplete: () => void;
  onPhaseShift?: (newPhase: 2 | 3, headPos: THREE.Vector3) => void;
  onAbilityTelegraph?: (abilityId: ShenronAbilityId, label: string) => void;
  onAmbientLightning?: (strikePoint: THREE.Vector3, intensity: number) => void;
  onMouthBeam: (origin: THREE.Vector3, dir: THREE.Vector3, phase: 1 | 2 | 3, duration: number) => void;
  onMeteorVolley: (origin: THREE.Vector3, targets: THREE.Vector3[], phase: 1 | 2 | 3) => void;
  onSkyLightning: (strikePoints: THREE.Vector3[], phase: 1 | 2 | 3) => void;
  onSerpentStorm?: (origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) => void;
  onRoarShockwave: (origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) => void;
  onDivineExplosion?: (origin: THREE.Vector3, radius: number, phase: 1 | 2 | 3) => void;
  onDefeated: (rewardXp: number, rewardCurrency: number) => void;
  onAttackBroadcast?: (payload: ShenronAttackPayload) => void;
}

export interface ShenronNetSync {
  phase: 'hidden' | 'summoning' | 'active' | 'defeated';
  hp: number;
  maxHp: number;
  combatPhase: 1 | 2 | 3;
  arenaX: number;
  arenaY: number;
  arenaZ: number;
}

// Star patterns matching the attached reference image (image_761c57d1.png)
const STAR_LAYOUTS: Record<number, Array<[number, number]>> = {
  1: [[0, 0]],
  2: [[-0.24, -0.2], [0.24, 0.2]],
  3: [[0, -0.26], [-0.26, 0.2], [0.26, 0.2]],
  4: [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]],
  5: [
    [0, -0.32],
    [0.3, -0.1],
    [0.19, 0.26],
    [-0.19, 0.26],
    [-0.3, -0.1],
  ],
  6: [
    [0, 0],
    [0, -0.34],
    [0.32, -0.11],
    [0.2, 0.28],
    [-0.2, 0.28],
    [-0.32, -0.11],
  ],
  7: [
    [0, 0],
    [0, -0.36],
    [0.31, -0.18],
    [0.31, 0.18],
    [0, 0.36],
    [-0.31, 0.18],
    [-0.31, -0.18],
  ],
};

// Base scenic hidden coordinates across the valley (relative landmarks near spawn [-8, 28, 72])
const BALL_HIDE_PRESETS: Array<{ x: number; z: number; label: string }> = [
  { x: 64, z: 22, label: 'Old Windmill Knoll' },
  { x: -112, z: -28, label: 'Mirror Lake Cove' },
  { x: 155, z: -120, label: 'Whispering Pine Ridge' },
  { x: -185, z: 140, label: 'Ancient Ruin Arch' },
  { x: 235, z: 115, label: 'Eastern Mesa Overlook' },
  { x: -245, z: -195, label: 'Canyon Falls Basin' },
  { x: 18, z: -285, label: 'High Summit Peak' },
];

const ABILITY_LABELS: Record<ShenronAbilityId, string> = {
  dragon_thunder: 'DRAGON THUNDER',
  dragon_breath: 'DRAGON BREATH',
  serpent_storm: 'SERPENT STORM',
  dragon_meteor: 'DRAGON METEOR',
  ancient_roar: 'ANCIENT ROAR',
  divine_explosion: 'DIVINE EXPLOSION',
};

const BODY_SEGMENTS = 44;
export const SHENRON_MAX_HP = 45000;
const SUMMON_DURATION = 6.2;

const _tmpV = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _segPos = new THREE.Vector3();
const _segNext = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _hitSphere = new THREE.Sphere();
const _hitPt = new THREE.Vector3();
const _portalCenter = new THREE.Vector3();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function createDragonBallTexture(starCount: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#ffe866');
  grad.addColorStop(0.28, '#ffae19');
  grad.addColorStop(0.62, '#ff7300');
  grad.addColorStop(1.0, '#c23800');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rg = ctx.createRadialGradient(w * 0.5, h * 0.45, 4, w * 0.5, h * 0.45, h * 0.46);
  rg.addColorStop(0, 'rgba(255, 245, 160, 0.7)');
  rg.addColorStop(1, 'rgba(255, 120, 0, 0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, w, h);

  const pts = STAR_LAYOUTS[starCount] || STAR_LAYOUTS[1];
  ctx.fillStyle = '#d9160a';
  const radiusScale = 44;
  const starR = starCount >= 6 ? 7.2 : starCount >= 4 ? 8.2 : 9.8;
  for (const centerU of [0.25, 0.75]) {
    const cx0 = centerU * w;
    const cy0 = h * 0.5;
    for (const [ox, oy] of pts) {
      drawStar(ctx, cx0 + ox * radiusScale, cy0 + oy * radiusScale, starR, starR * 0.42);
    }
  }

  ctx.fillStyle = 'rgba(255, 255, 230, 0.52)';
  ctx.beginPath();
  ctx.ellipse(w * 0.22, h * 0.24, 16, 7, -0.3, 0, Math.PI * 2);
  ctx.ellipse(w * 0.72, h * 0.24, 16, 7, -0.3, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createDragonScaleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1d9e34';
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = '#093c14';
  ctx.lineWidth = 2.4;
  const rows = 8;
  const cols = 6;
  const rw = s / cols;
  const rh = s / rows;
  for (let r = 0; r <= rows; r++) {
    const off = (r % 2) * (rw * 0.5);
    for (let c = -1; c <= cols; c++) {
      ctx.beginPath();
      ctx.arc(c * rw + off, r * rh, rw * 0.58, 0.15, Math.PI - 0.15);
      ctx.stroke();
      ctx.fillStyle = (r + c) % 2 === 0 ? 'rgba(68, 224, 92, 0.34)' : 'rgba(14, 118, 32, 0.32)';
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1.5);
  tex.needsUpdate = true;
  return tex;
}

function createDragonBellyTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f0e59f';
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = '#a89143';
  ctx.lineWidth = 3;
  for (let y = 0; y < s; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(s, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#c81e1e';
  ctx.fillRect(0, 0, 11, s);
  ctx.fillRect(s - 11, 0, 11, s);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Lightweight radial swirling storm cloud texture for the sky-center portal vortex (GT 610-safe). */
function createStormVortexTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const s = 256;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = s * 0.5;
  const cy = s * 0.5;
  const bg = ctx.createRadialGradient(cx, cy, s * 0.04, cx, cy, s * 0.5);
  bg.addColorStop(0.0, 'rgba(34, 197, 94, 0.72)');
  bg.addColorStop(0.18, 'rgba(12, 46, 32, 0.92)');
  bg.addColorStop(0.45, 'rgba(8, 22, 18, 0.85)');
  bg.addColorStop(0.75, 'rgba(16, 30, 26, 0.45)');
  bg.addColorStop(1.0, 'rgba(8, 16, 14, 0.0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // Swirling spiral cloud arms
  ctx.lineCap = 'round';
  for (let arm = 0; arm < 7; arm++) {
    const baseAngle = (arm / 7) * Math.PI * 2;
    ctx.beginPath();
    for (let k = 0; k <= 28; k++) {
      const u = k / 28;
      const r = u * s * 0.46;
      const a = baseAngle + u * 2.4;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = arm % 2 === 0 ? 'rgba(18, 72, 46, 0.55)' : 'rgba(110, 231, 183, 0.24)';
    ctx.lineWidth = arm % 2 === 0 ? 18 : 6;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface HiddenBall {
  id: number;
  label: string;
  pos: THREE.Vector3;
  collected: boolean;
  group: THREE.Group;
  orb: THREE.Mesh;
  ring: THREE.Mesh;
  beam: THREE.Mesh;
}

interface SegmentRef {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  bellyMesh: THREE.Mesh;
  trimMesh: THREE.Mesh;
  spineMesh: THREE.Mesh;
  worldPos: THREE.Vector3;
  radius: number;
  limbs: THREE.Group[];
}

/**
 * Manages the 7 hidden Dragon Balls across the map and the colossal upgraded
 * legendary world boss SHENRON with sky-portal emergence, 3 combat phases,
 * 6 working abilities, realistic serpentine motion, blinking eyes, breathing,
 * billowing whiskers, environmental storm reactions, and multiplayer sync.
 *
 * GT 610-safe: uses shared geometries, MeshLambertMaterial/MeshBasicMaterial,
 * distance/preset LOD toggle, and zero scale(0,0,0) matrices.
 */
export class ShenronSystem {
  private scene: THREE.Scene;
  private cb: ShenronCallbacks;
  private lowDetail = false;

  private balls: HiddenBall[] = [];
  private ballTextures: THREE.CanvasTexture[] = [];
  private orbitBallsGroup = new THREE.Group();
  private orbitBalls: THREE.Mesh[] = [];
  private summonPillar!: THREE.Mesh;
  private summonPillarMat!: THREE.MeshBasicMaterial;

  // Sky-center storm cloud vortex portal
  private portalGroup = new THREE.Group();
  private portalLayers: THREE.Mesh[] = [];
  private portalCore!: THREE.Mesh;
  private portalMats: THREE.MeshBasicMaterial[] = [];
  private vortexTex: THREE.CanvasTexture | null = null;

  // Shenron 3D Rig
  private dragonRoot = new THREE.Group();
  private segments: SegmentRef[] = [];
  private headGroup = new THREE.Group();
  private lowerJawGroup = new THREE.Group();
  private leftEyelid!: THREE.Mesh;
  private rightEyelid!: THREE.Mesh;
  private mouthChargeOrb!: THREE.Mesh;
  private mouthChargeMat!: THREE.MeshBasicMaterial;
  private tailFin!: THREE.Mesh;
  private headWorldPos = new THREE.Vector3();
  private mouthWorldPos = new THREE.Vector3();
  private eyeMat!: THREE.MeshBasicMaterial;
  private bodyMat!: THREE.MeshLambertMaterial;
  private bellyMat!: THREE.MeshLambertMaterial;
  private trimMat!: THREE.MeshLambertMaterial;
  private spineMat!: THREE.MeshLambertMaterial;
  private hornMat!: THREE.MeshLambertMaterial;
  private whiskerMat!: THREE.MeshBasicMaterial;
  private leftWhiskerGroup = new THREE.Group();
  private rightWhiskerGroup = new THREE.Group();
  private leftWhiskerOuter!: THREE.Mesh;
  private rightWhiskerOuter!: THREE.Mesh;
  private scaleTex: THREE.CanvasTexture | null = null;
  private bellyTex: THREE.CanvasTexture | null = null;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  // Simulation state
  private phase: ShenronHudStatus['phase'] = 'hidden';
  private combatPhase: 1 | 2 | 3 = 1;
  private time = 0;
  private summonTimer = 0;
  private defeatTimer = 0;
  private arenaCenter = new THREE.Vector3(0, 30, 0);
  private skyMix = 0;
  private windIntensity = 0;
  private lightningFlash = 0;
  private ambientBoltTimer = 2.0;
  private hp = SHENRON_MAX_HP;
  private hitFlash = 0;
  private jawOpen = 0;
  private blinkTimer = 3.2;
  private blinkProgress = 0;
  private breathPhase = 0;
  private roarHeadPitch = 0;

  // Ability state machine (idle -> telegraph -> recovery)
  private attackCooldown = 3.6;
  private attackIndex = 0;
  private activeAbility: ShenronAbilityId | null = null;
  private abilityTelegraphTimer = 0;
  private abilityRecoveryTimer = 0;
  private pendingTargets: THREE.Vector3[] = [];
  private divChargeAmount = 0; // 0..1 coil-tighten during Divine Explosion charge
  private allCollectedNotified = false;
  private isRemoteAuthority = false; // true when receiving server-synced boss state

  constructor(scene: THREE.Scene, callbacks: ShenronCallbacks) {
    this.scene = scene;
    this.cb = callbacks;
    this.buildDragonBalls();
    this.buildSummonEffects();
    this.buildShenronModel();
    this.dragonRoot.visible = false;
    this.orbitBallsGroup.visible = false;
    this.summonPillar.visible = false;
    this.portalGroup.visible = false;
    this.scene.add(this.dragonRoot);
    this.scene.add(this.orbitBallsGroup);
    this.scene.add(this.summonPillar);
    this.scene.add(this.portalGroup);
  }

  /** Enables simplified animations & fewer cloud/bolt details on legacy GPUs (GT 610 / Performance Mode). */
  public setLowDetailMode(enabled: boolean) {
    this.lowDetail = enabled;
    for (let i = 0; i < this.portalLayers.length; i++) {
      this.portalLayers[i].visible = !enabled || i < 2;
    }
  }

  public setRemoteAuthority(active: boolean) {
    this.isRemoteAuthority = active;
  }

  private buildDragonBalls() {
    const ballGeo = new THREE.SphereGeometry(1.15, 18, 14);
    const ringGeo = new THREE.TorusGeometry(1.75, 0.08, 6, 20);
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.72, 34, 10, 1, true);
    this.geometries.push(ballGeo, ringGeo, beamGeo);

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.materials.push(ringMat, beamMat);

    for (let i = 0; i < 7; i++) {
      const id = i + 1;
      const preset = BALL_HIDE_PRESETS[i];
      const tex = createDragonBallTexture(id);
      if (tex) this.ballTextures.push(tex);
      const orbMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        ...(tex ? { map: tex } : { color: '#ff9500' }),
      });
      this.materials.push(orbMat);

      const group = new THREE.Group();
      const orb = new THREE.Mesh(ballGeo, orbMat);
      group.add(orb);

      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);

      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 17;
      group.add(beam);

      const gy = Math.max(WATER_LEVEL + 0.5, groundHeightAt(preset.x, preset.z));
      const pos = new THREE.Vector3(preset.x, gy + 1.4, preset.z);
      group.position.copy(pos);
      this.scene.add(group);

      this.balls.push({
        id,
        label: preset.label,
        pos,
        collected: false,
        group,
        orb,
        ring,
        beam,
      });

      const orbitOrb = new THREE.Mesh(ballGeo, orbMat);
      orbitOrb.scale.setScalar(3.4);
      this.orbitBalls.push(orbitOrb);
      this.orbitBallsGroup.add(orbitOrb);
    }
  }

  private buildSummonEffects() {
    const pGeo = new THREE.CylinderGeometry(11, 22, 420, 16, 1, true);
    this.geometries.push(pGeo);
    this.summonPillarMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.materials.push(this.summonPillarMat);
    this.summonPillar = new THREE.Mesh(pGeo, this.summonPillarMat);
    this.summonPillar.frustumCulled = false;

    // Rotating dark storm cloud portal in the centre of the sky
    this.vortexTex = createStormVortexTexture();
    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const coreGeo = new THREE.CircleGeometry(1, 20);
    this.geometries.push(planeGeo, coreGeo);

    const layerSizes = [360, 260, 190];
    const layerOpacities = [0.92, 0.78, 0.62];
    const layerColors = ['#10241b', '#1c4430', '#4ade80'];

    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: layerColors[i],
        ...(this.vortexTex ? { map: this.vortexTex } : {}),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: i === 2 ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = i * -2.2;
      mesh.scale.setScalar(layerSizes[i]);
      mesh.frustumCulled = false;
      this.portalMats.push(mat);
      this.materials.push(mat);
      this.portalLayers.push(mesh);
      this.portalGroup.add(mesh);
      // Store nominal opacity on userData for smooth fade in/out
      mesh.userData.baseOpacity = layerOpacities[i];
    }

    const coreMat = new THREE.MeshBasicMaterial({
      color: '#86efac',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.portalCore = new THREE.Mesh(coreGeo, coreMat);
    this.portalCore.rotation.x = Math.PI / 2;
    this.portalCore.position.y = -4.5;
    this.portalCore.scale.setScalar(42);
    this.portalCore.frustumCulled = false;
    this.portalMats.push(coreMat);
    this.materials.push(coreMat);
    this.portalGroup.add(this.portalCore);
  }

  private buildShenronModel() {
    this.scaleTex = createDragonScaleTexture();
    this.bellyTex = createDragonBellyTexture();

    this.bodyMat = new THREE.MeshLambertMaterial({
      color: '#1fb53b',
      ...(this.scaleTex ? { map: this.scaleTex } : {}),
      emissive: '#073612',
      emissiveIntensity: 0.48,
    });
    this.bellyMat = new THREE.MeshLambertMaterial({
      color: '#f2e8a7',
      ...(this.bellyTex ? { map: this.bellyTex } : {}),
      emissive: '#4d3b10',
      emissiveIntensity: 0.34,
    });
    this.trimMat = new THREE.MeshLambertMaterial({ color: '#dc2626', emissive: '#620a0a', emissiveIntensity: 0.38 });
    this.spineMat = new THREE.MeshLambertMaterial({ color: '#0f5e24', emissive: '#05240e', emissiveIntensity: 0.32 });
    this.hornMat = new THREE.MeshLambertMaterial({ color: '#dfd06b', emissive: '#594712', emissiveIntensity: 0.4 });
    this.eyeMat = new THREE.MeshBasicMaterial({ color: '#ff2222' });
    this.whiskerMat = new THREE.MeshBasicMaterial({ color: '#86efac' });
    const eyelidMat = new THREE.MeshLambertMaterial({ color: '#147a27' });
    const fangMat = new THREE.MeshBasicMaterial({ color: '#f8fafc' });
    const mouthInsideMat = new THREE.MeshBasicMaterial({ color: '#881337' });
    this.mouthChargeMat = new THREE.MeshBasicMaterial({
      color: '#4ade80',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.materials.push(
      this.bodyMat,
      this.bellyMat,
      this.trimMat,
      this.spineMat,
      this.hornMat,
      this.eyeMat,
      this.whiskerMat,
      eyelidMat,
      fangMat,
      mouthInsideMat,
      this.mouthChargeMat
    );

    // 44 colossal articulated serpentine segments (mountain-dwarfing ~1.9x scale upgrade!)
    const segBodyGeo = new THREE.CylinderGeometry(1, 1.05, 11.2, 12);
    segBodyGeo.rotateX(Math.PI / 2);
    const bellyGeo = new THREE.BoxGeometry(1.56, 0.78, 10.9);
    const trimGeo = new THREE.BoxGeometry(1.94, 0.3, 10.9);
    const spineGeo = new THREE.ConeGeometry(0.48, 2.5, 5);
    const tailFinGeo = new THREE.ConeGeometry(2.8, 16, 6);
    tailFinGeo.rotateX(-Math.PI / 2);
    this.geometries.push(segBodyGeo, bellyGeo, trimGeo, spineGeo, tailFinGeo);

    const limbUpperGeo = new THREE.CylinderGeometry(1.75, 1.32, 14.5, 8);
    const limbLowerGeo = new THREE.CylinderGeometry(1.25, 0.92, 13.0, 8);
    const clawGeo = new THREE.ConeGeometry(0.75, 4.6, 5);
    this.geometries.push(limbUpperGeo, limbLowerGeo, clawGeo);

    for (let i = 0; i < BODY_SEGMENTS; i++) {
      const t = i / (BODY_SEGMENTS - 1);
      // Thick majestic chest tapering smoothly into long sky-whip tail
      const r = 8.4 * (1 - Math.pow(t, 1.55) * 0.72) + (i < 4 ? 0.9 : 0);

      const g = new THREE.Group();
      const bodyMesh = new THREE.Mesh(segBodyGeo, this.bodyMat);
      bodyMesh.scale.set(r, r, 1);
      bodyMesh.castShadow = i % 2 === 0;
      g.add(bodyMesh);

      const bellyMesh = new THREE.Mesh(bellyGeo, this.bellyMat);
      bellyMesh.position.y = -r * 0.68;
      bellyMesh.scale.set(r, r * 0.92, 1);
      g.add(bellyMesh);

      const trimMesh = new THREE.Mesh(trimGeo, this.trimMat);
      trimMesh.position.y = -r * 0.42;
      trimMesh.scale.set(r, r * 0.78, 1);
      g.add(trimMesh);

      const spineMesh = new THREE.Mesh(spineGeo, this.spineMat);
      spineMesh.position.y = r * 1.18;
      spineMesh.scale.setScalar(r * 0.66);
      g.add(spineMesh);

      const limbs: THREE.Group[] = [];
      // 4 massive articulated clawed dragon limbs (upper + forearm + 3 curved ivory talons)
      if (i === 5 || i === 20) {
        for (const side of [-1, 1]) {
          const limb = new THREE.Group();
          limb.position.set(side * (r + 2.8), -r * 0.25, 0);
          limb.rotation.set(0.45, 0, side * 0.6);

          const upperArm = new THREE.Mesh(limbUpperGeo, this.bodyMat);
          upperArm.position.y = -6.8;
          limb.add(upperArm);

          const foreGroup = new THREE.Group();
          foreGroup.position.set(0, -13.2, 0.8);
          foreGroup.rotation.x = -0.55;
          const lowerArm = new THREE.Mesh(limbLowerGeo, this.bodyMat);
          lowerArm.position.y = -6.2;
          foreGroup.add(lowerArm);

          for (let c = -1; c <= 1; c++) {
            const claw = new THREE.Mesh(clawGeo, fangMat);
            claw.position.set(c * 1.05, -13.2, 1.5);
            claw.rotation.x = 0.85;
            foreGroup.add(claw);
          }
          limb.add(foreGroup);
          g.add(limb);
          limbs.push(limb);
        }
      }

      // Dramatic emerald tail crest plume on final segment
      if (i === BODY_SEGMENTS - 1) {
        this.tailFin = new THREE.Mesh(tailFinGeo, this.spineMat);
        this.tailFin.position.z = -7.5;
        g.add(this.tailFin);
      }

      this.dragonRoot.add(g);
      this.segments.push({ group: g, bodyMesh, bellyMesh, trimMesh, spineMesh, worldPos: new THREE.Vector3(), radius: r, limbs });
    }

    // Colossal sculpted SHENRON head (~1.9x larger, menacing silhouette over mountains!)
    const skullGeo = new THREE.BoxGeometry(16.0, 11.4, 18.6);
    const snoutGeo = new THREE.BoxGeometry(11.6, 7.6, 18.2);
    const nostrilGeo = new THREE.BoxGeometry(2.6, 2.2, 3.2);
    const browGeo = new THREE.BoxGeometry(6.4, 2.8, 7.8);
    const eyeGeo = new THREE.BoxGeometry(4.8, 2.35, 2.2);
    const eyelidGeo = new THREE.BoxGeometry(5.1, 2.55, 2.4);
    const jawGeo = new THREE.BoxGeometry(11.0, 4.0, 17.2);
    const tongueGeo = new THREE.BoxGeometry(6.2, 1.6, 11.4);
    const fangGeo = new THREE.ConeGeometry(1.0, 4.2, 5);
    const maneGeo = new THREE.ConeGeometry(2.8, 12.2, 5);
    const antlerGeo = new THREE.CylinderGeometry(0.82, 1.8, 22.5, 7);
    const antlerBranchGeo = new THREE.CylinderGeometry(0.55, 1.0, 9.6, 6);
    const mouthOrbGeo = new THREE.SphereGeometry(1, 14, 12);
    this.geometries.push(
      skullGeo,
      snoutGeo,
      nostrilGeo,
      browGeo,
      eyeGeo,
      eyelidGeo,
      jawGeo,
      tongueGeo,
      fangGeo,
      maneGeo,
      antlerGeo,
      antlerBranchGeo,
      mouthOrbGeo
    );

    const skull = new THREE.Mesh(skullGeo, this.bodyMat);
    skull.castShadow = true;
    this.headGroup.add(skull);

    const snout = new THREE.Mesh(snoutGeo, this.bodyMat);
    snout.position.set(0, -0.9, 15.0);
    snout.castShadow = true;
    this.headGroup.add(snout);

    for (const side of [-1, 1]) {
      // Sculpted flared nostrils
      const nostril = new THREE.Mesh(nostrilGeo, this.spineMat);
      nostril.position.set(side * 3.8, 1.6, 22.0);
      this.headGroup.add(nostril);

      // Snarling angled brows
      const brow = new THREE.Mesh(browGeo, this.bodyMat);
      brow.position.set(side * 4.5, 4.1, 7.0);
      brow.rotation.z = side * -0.28;
      this.headGroup.add(brow);

      // Piercing glowing crimson eyes
      const eye = new THREE.Mesh(eyeGeo, this.eyeMat);
      eye.position.set(side * 4.7, 2.05, 8.9);
      eye.rotation.z = side * -0.24;
      this.headGroup.add(eye);

      // Blinking eyelids (sit slightly above eye; scaleY animates smoothly from 0.08 to 1.05 — never zero!)
      const lid = new THREE.Mesh(eyelidGeo, eyelidMat);
      lid.position.set(side * 4.7, 3.0, 9.1);
      lid.rotation.z = side * -0.24;
      lid.scale.set(1, 0.08, 1);
      this.headGroup.add(lid);
      if (side === -1) this.leftEyelid = lid;
      else this.rightEyelid = lid;

      // Towering branching golden antlers
      const antler = new THREE.Mesh(antlerGeo, this.hornMat);
      antler.position.set(side * 5.6, 13.8, -3.2);
      antler.rotation.set(-0.42, 0, side * -0.3);
      this.headGroup.add(antler);

      const branch1 = new THREE.Mesh(antlerBranchGeo, this.hornMat);
      branch1.position.set(side * 8.4, 16.5, -2.0);
      branch1.rotation.set(-0.22, 0, side * -0.95);
      this.headGroup.add(branch1);

      const branch2 = new THREE.Mesh(antlerBranchGeo, this.hornMat);
      branch2.scale.setScalar(0.75);
      branch2.position.set(side * 6.8, 21.0, -5.8);
      branch2.rotation.set(-0.55, 0, side * -0.45);
      this.headGroup.add(branch2);

      // Flaring multi-layered cheek & neck mane spikes
      for (let m = 0; m < 5; m++) {
        const mane = new THREE.Mesh(maneGeo, this.spineMat);
        mane.position.set(side * 9.5, 3.6 - m * 2.5, -2.6 - m * 0.9);
        mane.rotation.z = side * -(1.2 + m * 0.22);
        this.headGroup.add(mane);
      }

      // Upper razor fangs
      for (const fz of [12.5, 17.8, 21.6]) {
        const fang = new THREE.Mesh(fangGeo, fangMat);
        fang.position.set(side * 3.8, -5.2, fz);
        fang.rotation.x = Math.PI;
        this.headGroup.add(fang);
      }
    }

    // Articulated lower jaw (opens wide during roar, Dragon Breath, & Divine Explosion!)
    this.lowerJawGroup.position.set(0, -4.6, 4.0);
    const jaw = new THREE.Mesh(jawGeo, this.bellyMat);
    jaw.position.set(0, -1.5, 9.6);
    this.lowerJawGroup.add(jaw);
    const tongue = new THREE.Mesh(tongueGeo, mouthInsideMat);
    tongue.position.set(0, 0.5, 8.8);
    this.lowerJawGroup.add(tongue);
    for (const side of [-1, 1]) {
      const lFang = new THREE.Mesh(fangGeo, fangMat);
      lFang.position.set(side * 3.3, 1.6, 14.8);
      this.lowerJawGroup.add(lFang);
    }
    this.headGroup.add(this.lowerJawGroup);

    // Charging energy core sphere nested inside jaws (never scale 0!)
    this.mouthChargeOrb = new THREE.Mesh(mouthOrbGeo, this.mouthChargeMat);
    this.mouthChargeOrb.position.set(0, -2.6, 19.5);
    this.mouthChargeOrb.scale.setScalar(0.5);
    this.mouthChargeOrb.visible = false;
    this.headGroup.add(this.mouthChargeOrb);

    // Two-segment articulated ultra-long sweeping whiskers (billow organically in storm wind!)
    const makeWhiskerPair = (side: number) => {
      const root = new THREE.Group();
      root.position.set(side * 4.8, -1.8, 18.8);

      const innerPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 5; k++) {
        const u = k / 5;
        innerPts.push(new THREE.Vector3(side * u * 26, Math.sin(u * Math.PI * 1.4) * 5.5 + u * 4, Math.cos(u * Math.PI) * 3.2));
      }
      const innerCurve = new THREE.CatmullRomCurve3(innerPts);
      const innerGeo = new THREE.TubeGeometry(innerCurve, 12, 0.68, 6, false);
      this.geometries.push(innerGeo);
      const innerMesh = new THREE.Mesh(innerGeo, this.whiskerMat);
      root.add(innerMesh);

      const outerPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 5; k++) {
        const u = k / 5;
        outerPts.push(new THREE.Vector3(side * u * 34, Math.sin(u * Math.PI * 1.8) * 9.0 + u * 11, -u * 5.0));
      }
      const outerCurve = new THREE.CatmullRomCurve3(outerPts);
      const outerGeo = new THREE.TubeGeometry(outerCurve, 12, 0.44, 6, false);
      this.geometries.push(outerGeo);
      const outerMesh = new THREE.Mesh(outerGeo, this.whiskerMat);
      outerMesh.position.copy(innerPts[innerPts.length - 1]);
      root.add(outerMesh);

      return { root, outerMesh };
    };

    const lw = makeWhiskerPair(-1);
    const rw = makeWhiskerPair(1);
    this.leftWhiskerGroup = lw.root;
    this.leftWhiskerOuter = lw.outerMesh;
    this.rightWhiskerGroup = rw.root;
    this.rightWhiskerOuter = rw.outerMesh;
    this.headGroup.add(this.leftWhiskerGroup, this.rightWhiskerGroup);

    this.dragonRoot.add(this.headGroup);
  }

  public getBallsHud(): DragonBallHudInfo[] {
    return this.balls.map((b) => ({
      id: b.id,
      label: b.label,
      collected: b.collected,
      x: b.pos.x,
      z: b.pos.z,
    }));
  }

  public getCollectedCount(): number {
    let n = 0;
    for (const b of this.balls) if (b.collected) n++;
    return n;
  }

  public canSummon(): boolean {
    return this.phase === 'hidden' && this.getCollectedCount() === 7;
  }

  public isBossActive(): boolean {
    return this.phase === 'active';
  }

  public getSkyMix(): number {
    return this.skyMix;
  }

  public getWindIntensity(): number {
    return this.windIntensity;
  }

  public getLightningFlash(): number {
    return this.lightningFlash;
  }

  public getArenaCenter(): THREE.Vector3 {
    return this.arenaCenter.clone();
  }

  public getCombatPhase(): 1 | 2 | 3 {
    return this.combatPhase;
  }

  public getStatus(): ShenronHudStatus {
    const summonProgress = this.phase === 'summoning' ? Math.max(0, Math.min(1, 1 - this.summonTimer / SUMMON_DURATION)) : this.phase === 'active' ? 1 : 0;
    return {
      phase: this.phase,
      combatPhase: this.combatPhase,
      hp: Math.round(this.hp),
      maxHp: SHENRON_MAX_HP,
      name: 'SHENRON',
      title:
        this.combatPhase === 3
          ? 'Cataclysmic Wrath — Eternal Dragon'
          : this.combatPhase === 2
          ? 'Tempest Fury — Eternal Dragon'
          : 'Eternal Dragon of the Seven Orbs',
      skyMix: this.skyMix,
      windIntensity: this.windIntensity,
      lightningFlash: this.lightningFlash,
      abilityName: this.activeAbility ? ABILITY_LABELS[this.activeAbility] : null,
      summonProgress,
      headPos: [this.headWorldPos.x, this.headWorldPos.y, this.headWorldPos.z],
      arenaCenter: [this.arenaCenter.x, this.arenaCenter.y, this.arenaCenter.z],
    };
  }

  /** Called when player presses [H] or clicks SUMMON SHENRON once all 7 are collected */
  public triggerSummon(playerPos: THREE.Vector3, skipBallCheck = false): boolean {
    if (this.phase !== 'hidden') return false;
    if (!skipBallCheck && this.getCollectedCount() < 7) return false;
    this.startSummonAt(playerPos.x, Math.max(WATER_LEVEL + 2, groundHeightAt(playerPos.x, playerPos.z)), playerPos.z);
    return true;
  }

  /** Force-start summoning at a specific arena center (used by multiplayer room sync). */
  public startSummonAt(ax: number, ay: number, az: number) {
    this.phase = 'summoning';
    this.combatPhase = 1;
    this.summonTimer = SUMMON_DURATION;
    this.hp = SHENRON_MAX_HP;
    this.attackCooldown = 3.2;
    this.attackIndex = 0;
    this.activeAbility = null;
    this.abilityTelegraphTimer = 0;
    this.abilityRecoveryTimer = 0;
    this.divChargeAmount = 0;
    this.lightningFlash = 0.85;
    this.ambientBoltTimer = 0.7;

    this.arenaCenter.set(ax, ay, az);
    this.orbitBallsGroup.visible = true;
    this.summonPillar.visible = true;
    this.portalGroup.visible = true;
    this.dragonRoot.visible = true;
    this.dragonRoot.scale.setScalar(1);

    // Hide all body segments initially so head emerges cleanly first out of the storm clouds!
    this.headGroup.visible = false;
    for (const s of this.segments) s.group.visible = false;

    _portalCenter.set(ax, ay + 148, az - 58);
    this.portalGroup.position.copy(_portalCenter);
    this.summonPillar.position.set(ax, ay + 110, az - 58);
    this.summonPillarMat.opacity = 0.72;
    this.cb.onSummonStart(this.arenaCenter.clone());
  }

  /** Apply authoritative server room state for cooperative multiplayer boss battles. */
  public applyNetworkState(net: ShenronNetSync) {
    if (net.phase === 'summoning' && this.phase === 'hidden') {
      this.startSummonAt(net.arenaX, net.arenaY, net.arenaZ);
    } else if (net.phase === 'active') {
      if (this.phase === 'hidden') {
        this.arenaCenter.set(net.arenaX, net.arenaY, net.arenaZ);
        this.phase = 'active';
        this.dragonRoot.visible = true;
        this.headGroup.visible = true;
        for (const s of this.segments) s.group.visible = true;
        this.orbitBallsGroup.visible = true;
        this.portalGroup.visible = true;
        this.summonPillar.visible = false;
        this.skyMix = 1.0;
        this.windIntensity = 0.7;
      }
      this.hp = Math.max(0, Math.min(net.maxHp || SHENRON_MAX_HP, net.hp));
      if (net.combatPhase > this.combatPhase) {
        this.combatPhase = net.combatPhase;
        this.applyPhaseVisuals();
        this.lightningFlash = 1.0;
        this.cb.onPhaseShift?.(this.combatPhase as 2 | 3, this.headWorldPos.clone());
      }
      if (this.hp <= 0 && this.phase === 'active') {
        this.phase = 'defeated';
        this.defeatTimer = 3.2;
        this.cb.onDefeated(3600, 5000);
      }
    } else if (net.phase === 'hidden' && this.phase === 'active') {
      this.phase = 'hidden';
      this.dragonRoot.visible = false;
      this.portalGroup.visible = false;
      this.orbitBallsGroup.visible = false;
    }
  }

  private applyPhaseVisuals() {
    if (this.combatPhase === 1) {
      this.bodyMat.emissive.set('#073612');
      this.bodyMat.emissiveIntensity = 0.48;
      this.eyeMat.color.set('#ff2222');
      this.whiskerMat.color.set('#86efac');
    } else if (this.combatPhase === 2) {
      this.bodyMat.emissive.set('#14532d');
      this.bodyMat.emissiveIntensity = 0.78;
      this.eyeMat.color.set('#ff6b00');
      this.whiskerMat.color.set('#4ade80');
    } else {
      this.bodyMat.emissive.set('#450a0a');
      this.bodyMat.emissiveIntensity = 0.95;
      this.eyeMat.color.set('#fde047');
      this.whiskerMat.color.set('#f87171');
    }
  }

  /** Check if player's viewport aim ray hits Shenron's colossal head or coiled torso */
  public raycastHit(ray: THREE.Ray, maxDist: number): { dist: number; point: THREE.Vector3 } | null {
    if (this.phase !== 'active') return null;
    let bestD = maxDist;
    let found: THREE.Vector3 | null = null;

    _hitSphere.center.copy(this.headWorldPos);
    _hitSphere.radius = 22.0;
    if (ray.intersectSphere(_hitSphere, _hitPt)) {
      const d = ray.origin.distanceTo(_hitPt);
      if (d < bestD) {
        bestD = d;
        found = _hitPt.clone();
      }
    }

    for (let i = 0; i < this.segments.length; i += 2) {
      const s = this.segments[i];
      if (!s.group.visible) continue;
      _hitSphere.center.copy(s.worldPos);
      _hitSphere.radius = s.radius + 5.5;
      if (ray.intersectSphere(_hitSphere, _hitPt)) {
        const d = ray.origin.distanceTo(_hitPt);
        if (d < bestD) {
          bestD = d;
          found = _hitPt.clone();
        }
      }
    }
    return found ? { dist: bestD, point: found } : null;
  }

  /** Check projectile / beam proximity against Shenron's massive coiled body */
  public checkSphereHit(pos: THREE.Vector3, radius: number): boolean {
    if (this.phase !== 'active') return false;
    const hr = radius + 20.5;
    if (pos.distanceToSquared(this.headWorldPos) < hr * hr) return true;
    for (let i = 0; i < this.segments.length; i += 2) {
      const s = this.segments[i];
      if (!s.group.visible) continue;
      const sr = radius + s.radius + 4.2;
      if (pos.distanceToSquared(s.worldPos) < sr * sr) return true;
    }
    return false;
  }

  /** Swept segment collision test against Shenron's head and coiled segments for fast projectiles. */
  public checkSegmentHit(start: THREE.Vector3, end: THREE.Vector3, radius: number): number | null {
    if (this.phase !== 'active') return null;
    let bestT = Infinity;
    const ht = segmentSphereHitT(start, end, this.headWorldPos, radius + 20.5);
    if (ht !== null && ht < bestT) bestT = ht;
    for (let i = 0; i < this.segments.length; i += 2) {
      const s = this.segments[i];
      if (!s.group.visible) continue;
      const st = segmentSphereHitT(start, end, s.worldPos, radius + s.radius + 4.2);
      if (st !== null && st < bestT) bestT = st;
    }
    return bestT <= 1 ? bestT : null;
  }

  public checkBeamHit(origin: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number): THREE.Vector3 | null {
    if (this.phase !== 'active') return null;
    _tmpV.copy(this.headWorldPos).sub(origin);
    const proj = _tmpV.dot(dir);
    if (proj > 0 && proj < length + 18) {
      const perp = _tmpV2.copy(_tmpV).addScaledVector(dir, -proj).length();
      if (perp < radius + 21.0) return this.headWorldPos.clone();
    }
    for (let i = 0; i < this.segments.length; i += 3) {
      const s = this.segments[i];
      if (!s.group.visible) continue;
      _tmpV.copy(s.worldPos).sub(origin);
      const sp = _tmpV.dot(dir);
      if (sp > 0 && sp < length + 12) {
        const perp = _tmpV2.copy(_tmpV).addScaledVector(dir, -sp).length();
        if (perp < radius + s.radius + 5.0) return s.worldPos.clone();
      }
    }
    return null;
  }

  public damage(amount: number): { killed: boolean; hitPos: THREE.Vector3; phaseChanged: boolean; newPhase: 1 | 2 | 3 } {
    if (this.phase !== 'active') {
      return { killed: false, hitPos: this.headWorldPos.clone(), phaseChanged: false, newPhase: this.combatPhase };
    }
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlash = 0.16;
    const hpRatio = this.hp / SHENRON_MAX_HP;
    const prevPhase = this.combatPhase;
    let phaseChanged = false;

    if (hpRatio <= 0.33 && this.combatPhase < 3) {
      this.combatPhase = 3;
      phaseChanged = true;
    } else if (hpRatio <= 0.66 && this.combatPhase < 2) {
      this.combatPhase = 2;
      phaseChanged = true;
    }

    if (phaseChanged && this.combatPhase !== prevPhase) {
      this.applyPhaseVisuals();
      this.lightningFlash = 1.0;
      this.roarHeadPitch = 0.45;
      this.cb.onPhaseShift?.(this.combatPhase as 2 | 3, this.headWorldPos.clone());
    }

    if (this.hp <= 0) {
      this.phase = 'defeated';
      this.defeatTimer = 3.2;
      this.activeAbility = null;
      this.lightningFlash = 1.0;
      this.cb.onDefeated(3600, 5000);
      return { killed: true, hitPos: this.headWorldPos.clone(), phaseChanged, newPhase: this.combatPhase };
    }
    return { killed: false, hitPos: this.headWorldPos.clone(), phaseChanged, newPhase: this.combatPhase };
  }

  /** Scatter the 7 Dragon Balls back to fresh hidden spots after Shenron is defeated */
  public scatterBalls() {
    this.allCollectedNotified = false;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      const base = BALL_HIDE_PRESETS[i];
      const angle = Math.random() * Math.PI * 2;
      const jitter = 28 + Math.random() * 55;
      const nx = base.x + Math.cos(angle) * jitter;
      const nz = base.z + Math.sin(angle) * jitter;
      const gy = Math.max(WATER_LEVEL + 0.5, groundHeightAt(nx, nz));
      b.pos.set(nx, gy + 1.4, nz);
      b.collected = false;
      b.group.position.copy(b.pos);
      b.group.visible = true;
    }
  }

  /** Manual pickup check when player presses [E] nearby */
  public tryCollectNear(playerPos: THREE.Vector3, maxDist = 7.5): boolean {
    if (this.phase !== 'hidden') return false;
    const r2 = maxDist * maxDist;
    for (const b of this.balls) {
      if (b.collected) continue;
      if (b.pos.distanceToSquared(playerPos) <= r2) {
        this.collectBall(b);
        return true;
      }
    }
    return false;
  }

  private collectBall(b: HiddenBall) {
    b.collected = true;
    b.group.visible = false;
    const total = this.getCollectedCount();
    this.cb.onBallCollected(b.id, total, b.label);
    if (total === 7 && !this.allCollectedNotified) {
      this.allCollectedNotified = true;
      this.cb.onAllBallsCollected();
    }
  }

  /** Computes Shenron's iconic towering sky figure-8 coil curve */
  private sampleCoilPoint(u: number, out: THREE.Vector3) {
    const phaseSpeed = this.combatPhase === 3 ? 1.75 : this.combatPhase === 2 ? 1.38 : 1.0;
    const coilTight = 1.0 - this.divChargeAmount * 0.48;
    const spanX =
      Math.sin(u * Math.PI * 2.4 + this.time * 0.48 * phaseSpeed) *
      128 *
      coilTight *
      (0.38 + 0.62 * Math.min(1, u * 2.2));
    const waveY =
      Math.cos(u * Math.PI * 4.2 + this.time * 0.62 * phaseSpeed) * 32 * coilTight +
      Math.sin(u * Math.PI) * 28;
    const depthZ = -45 - u * 115 * coilTight - Math.cos(u * Math.PI * 2.0) * 26 * coilTight;
    out.set(this.arenaCenter.x + spanX, this.arenaCenter.y + 84 + waveY, this.arenaCenter.z + depthZ);
  }

  /** Selects next ability respecting the current combat phase. */
  private pickNextAbility(): ShenronAbilityId {
    const p1: ShenronAbilityId[] = ['dragon_breath', 'dragon_thunder', 'dragon_meteor', 'ancient_roar'];
    const p2: ShenronAbilityId[] = ['dragon_thunder', 'serpent_storm', 'dragon_breath', 'dragon_meteor', 'ancient_roar', 'divine_explosion'];
    const p3: ShenronAbilityId[] = ['divine_explosion', 'dragon_breath', 'dragon_thunder', 'serpent_storm', 'dragon_meteor', 'ancient_roar'];
    const pool = this.combatPhase === 3 ? p3 : this.combatPhase === 2 ? p2 : p1;
    const chosen = pool[this.attackIndex % pool.length];
    this.attackIndex++;
    return chosen;
  }

  /** Updates eyes (natural blinking), breathing ribs, whiskers, clawed limbs & jaw. */
  private animateBodyDetails(dt: number, forceJawOpen = 0) {
    this.breathPhase += dt * (this.combatPhase === 3 ? 3.2 : 2.1);

    // Natural eye blinking
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkProgress += dt * 7.5;
      if (this.blinkProgress >= Math.PI) {
        this.blinkProgress = 0;
        this.blinkTimer = 2.6 + Math.random() * 4.0;
      }
    }
    const blinkScaleY = Math.max(0.08, Math.sin(this.blinkProgress) * 1.05);
    if (!this.lowDetail) {
      this.leftEyelid.scale.y = blinkScaleY;
      this.rightEyelid.scale.y = blinkScaleY;
    }

    // Two-joint undulating whiskers in storm wind
    const windWobble = 1 + this.windIntensity * 0.9;
    this.leftWhiskerGroup.rotation.z = Math.sin(this.time * 1.9 * windWobble) * (0.14 + this.windIntensity * 0.14);
    this.leftWhiskerGroup.rotation.x = Math.cos(this.time * 1.4 * windWobble) * 0.08;
    this.rightWhiskerGroup.rotation.z = -Math.sin(this.time * 1.9 * windWobble + 0.6) * (0.14 + this.windIntensity * 0.14);
    this.rightWhiskerGroup.rotation.x = Math.cos(this.time * 1.4 * windWobble + 0.5) * 0.08;
    if (!this.lowDetail) {
      this.leftWhiskerOuter.rotation.z = Math.sin(this.time * 2.8 * windWobble + 0.8) * 0.24;
      this.rightWhiskerOuter.rotation.z = -Math.sin(this.time * 2.8 * windWobble + 1.3) * 0.24;
    }

    // Breathing chest expansion & swaying clawed limbs
    for (let i = 0; i < BODY_SEGMENTS; i++) {
      const seg = this.segments[i];
      if (!seg.group.visible) continue;
      if (!this.lowDetail && i >= 2 && i <= 14) {
        const chestWeight = 1 - Math.abs(i - 7) / 8;
        const br = 1 + Math.sin(this.breathPhase - i * 0.2) * 0.065 * Math.max(0.2, chestWeight);
        seg.bodyMesh.scale.set(seg.radius * br, seg.radius * br, 1);
      }
      for (let li = 0; li < seg.limbs.length; li++) {
        const side = li === 0 ? -1 : 1;
        seg.limbs[li].rotation.x = 0.45 + Math.sin(this.time * 1.5 + i * 0.4 + li) * 0.22;
        seg.limbs[li].rotation.z = side * (0.58 + Math.cos(this.time * 1.2 + i) * 0.12);
      }
    }
    if (this.tailFin) {
      this.tailFin.rotation.y = Math.sin(this.time * 3.4) * 0.22;
    }

    // Articulated jaw animation
    const targetJaw = forceJawOpen > 0 ? forceJawOpen : Math.max(0.06, Math.sin(this.time * 1.65) * 0.15);
    this.jawOpen = THREE.MathUtils.lerp(this.jawOpen, targetJaw, 1 - Math.exp(-8 * dt));
    this.lowerJawGroup.rotation.x = this.jawOpen;

    // Compute exact world mouth origin
    this.mouthWorldPos.set(0, -3.2, 22.8);
    this.headGroup.localToWorld(this.mouthWorldPos);
  }

  private updatePortalVisuals(dt: number, opacityFactor: number, spinSpeed: number) {
    for (let i = 0; i < this.portalLayers.length; i++) {
      const m = this.portalLayers[i];
      m.rotation.z += dt * spinSpeed * (i % 2 === 0 ? 1 : -1.35);
      const baseOp = Number(m.userData.baseOpacity ?? 0.7);
      this.portalMats[i].opacity = baseOp * opacityFactor;
    }
    const coreMat = this.portalMats[this.portalMats.length - 1];
    if (coreMat) {
      coreMat.opacity = (0.42 + Math.sin(this.time * 5.2) * 0.22 + this.lightningFlash * 0.45) * opacityFactor;
    }
    this.portalCore.scale.setScalar(38 + Math.sin(this.time * 3.2) * 5 + this.lightningFlash * 18);
  }

  public update(dt: number, playerPos: THREE.Vector3, playing: boolean) {
    this.time += dt;
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.6);
    this.roarHeadPitch = Math.max(0, this.roarHeadPitch - dt * 0.9);

    // 1. Animate & auto-collect hidden Dragon Balls
    if (this.phase === 'hidden') {
      this.skyMix = Math.max(0, this.skyMix - dt * 0.55);
      this.windIntensity = Math.max(0, this.windIntensity - dt * 0.6);
      for (const b of this.balls) {
        if (b.collected) continue;
        b.orb.rotation.y += dt * 1.15;
        b.ring.rotation.z += dt * 1.6;
        b.group.position.y = b.pos.y + Math.sin(this.time * 2.4 + b.id) * 0.35;
        if (playing && b.pos.distanceToSquared(playerPos) <= 5.5 * 5.5) {
          this.collectBall(b);
        }
      }
      return;
    }

    // 2. DRAMATIC CINEMATIC SKY-PORTAL ENTRY (head first -> body coils out -> tail last!)
    if (this.phase === 'summoning') {
      this.summonTimer -= dt;
      const p = Math.max(0, Math.min(1, 1 - this.summonTimer / SUMMON_DURATION));
      this.skyMix = Math.min(1.0, smoothstep(0.0, 0.35, p));
      this.windIntensity = Math.min(1.0, 0.28 + p * 0.68);

      // Rotate dark storm clouds high in center of sky
      _portalCenter.set(this.arenaCenter.x, this.arenaCenter.y + 148, this.arenaCenter.z - 58);
      this.portalGroup.position.copy(_portalCenter);
      this.updatePortalVisuals(dt, smoothstep(0.0, 0.25, p), 0.7 + p * 1.6);

      // Orbiting 7 Dragon Balls spiral up into the storm vortex
      const orbitR = 14 + Math.sin(p * Math.PI) * 26;
      this.orbitBallsGroup.position.set(this.arenaCenter.x, this.arenaCenter.y + 18 + p * 98, this.arenaCenter.z - 58);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + this.time * (2.2 + p * 5.0);
        this.orbitBalls[i].position.set(Math.cos(a) * orbitR, Math.sin(this.time * 3 + i) * 4.5, Math.sin(a) * orbitR);
      }

      // Golden summon pillar fades once Shenron breaks through the clouds
      this.summonPillarMat.opacity = Math.max(0, (1 - smoothstep(0.32, 0.72, p)) * 0.85);
      this.summonPillar.rotation.y += dt * 3.0;

      // Ambient green lightning flashing across the valley during arrival
      this.ambientBoltTimer -= dt;
      if (this.ambientBoltTimer <= 0) {
        this.ambientBoltTimer = this.lowDetail ? 1.5 : 0.75 + Math.random() * 0.85;
        this.lightningFlash = 0.85;
        const bx = this.arenaCenter.x + (Math.random() - 0.5) * 180;
        const bz = this.arenaCenter.z - 40 + (Math.random() - 0.5) * 160;
        this.cb.onAmbientLightning?.(new THREE.Vector3(bx, Math.max(WATER_LEVEL, groundHeightAt(bx, bz)), bz), 0.8);
      }

      // Sequential emergence: Head breaks through at p >= 0.20, body follows smoothly until tail at p = 0.94!
      const headEmerg = smoothstep(0.2, 0.54, p);
      if (headEmerg > 0.01) {
        this.headGroup.visible = true;
        this.sampleCoilPoint(0, _tmpV);
        this.headWorldPos.lerpVectors(_portalCenter, _tmpV, headEmerg);
        this.headWorldPos.y += (1 - headEmerg) * 12;
        this.headGroup.position.copy(this.headWorldPos);
        this.headGroup.lookAt(playerPos.x, playerPos.y + 8, playerPos.z);
        this.animateBodyDetails(dt, p > 0.82 ? 0.62 : 0.16);
      }

      // Body segments emerge one by one behind head — tail emerges LAST!
      for (let i = 0; i < BODY_SEGMENTS; i++) {
        const u = i / (BODY_SEGMENTS - 1);
        const startP = 0.26 + u * 0.54;
        const endP = startP + 0.16;
        const segEmerg = smoothstep(startP, endP, p);
        const seg = this.segments[i];
        if (segEmerg <= 0.01) {
          seg.group.visible = false;
          continue;
        }
        seg.group.visible = true;
        this.sampleCoilPoint(u, _segPos);
        this.sampleCoilPoint(Math.min(1, u + 0.025), _segNext);
        seg.group.position.lerpVectors(_portalCenter, _segPos, segEmerg);
        seg.worldPos.copy(seg.group.position);
        _lookTarget.lerpVectors(_portalCenter, _segNext, segEmerg);
        if (_lookTarget.distanceToSquared(seg.group.position) > 0.05) {
          seg.group.lookAt(_lookTarget);
        }
      }

      if (this.summonTimer <= 0) {
        this.phase = 'active';
        this.summonPillar.visible = false;
        this.headGroup.visible = true;
        for (const s of this.segments) s.group.visible = true;
        this.lightningFlash = 1.0;
        this.cb.onSummonComplete();
      }
      return;
    }

    // 3. Defeated explosion fade-out & scatter
    if (this.phase === 'defeated') {
      this.defeatTimer -= dt;
      this.skyMix = Math.max(0, this.skyMix - dt * 0.45);
      this.windIntensity = Math.max(0, this.windIntensity - dt * 0.65);
      const fade = Math.max(0.05, this.defeatTimer / 3.2);
      this.dragonRoot.scale.setScalar(fade);
      this.updatePortalVisuals(dt, fade * 0.6, 1.4);
      if (this.defeatTimer <= 0) {
        this.phase = 'hidden';
        this.dragonRoot.visible = false;
        this.dragonRoot.scale.setScalar(1);
        this.orbitBallsGroup.visible = false;
        this.portalGroup.visible = false;
        this.scatterBalls();
      }
      return;
    }

    // 4. ACTIVE SHENRON WORLD BOSS BATTLE!
    this.skyMix = Math.min(1.0, this.skyMix + dt * 0.8);
    const baseWind = this.combatPhase === 3 ? 0.92 : this.combatPhase === 2 ? 0.68 : 0.48;
    const targetWind = this.activeAbility === 'serpent_storm' ? 1.0 : baseWind;
    this.windIntensity = THREE.MathUtils.lerp(this.windIntensity, targetWind, dt * 1.6);

    // Smoothly track battle horizon ahead of players so Shenron towers majestically over mountains
    if (!this.isRemoteAuthority) {
      this.arenaCenter.x = THREE.MathUtils.lerp(this.arenaCenter.x, playerPos.x, dt * 0.1);
      this.arenaCenter.z = THREE.MathUtils.lerp(this.arenaCenter.z, playerPos.z - 52, dt * 0.08);
      const baseGy = Math.max(WATER_LEVEL + 4, groundHeightAt(this.arenaCenter.x, this.arenaCenter.z));
      this.arenaCenter.y = THREE.MathUtils.lerp(this.arenaCenter.y, Math.max(baseGy, playerPos.y - 16), dt * 0.28);
    }

    // Keep rotating storm cloud halo overhead
    this.portalGroup.position.set(this.arenaCenter.x, this.arenaCenter.y + 158, this.arenaCenter.z - 75);
    this.updatePortalVisuals(dt, 0.55 + this.combatPhase * 0.14, 0.65 + this.combatPhase * 0.35);

    // Periodic ambient green lightning strikes illuminating the darkened landscape
    this.ambientBoltTimer -= dt;
    if (this.ambientBoltTimer <= 0) {
      const interval = this.combatPhase === 3 ? 2.4 : this.combatPhase === 2 ? 3.8 : 5.5;
      this.ambientBoltTimer = (this.lowDetail ? interval * 1.5 : interval) + Math.random() * 2.0;
      this.lightningFlash = 0.65 + this.combatPhase * 0.1;
      const bx = this.arenaCenter.x + (Math.random() - 0.5) * 260;
      const bz = this.arenaCenter.z + (Math.random() - 0.5) * 240;
      this.cb.onAmbientLightning?.(new THREE.Vector3(bx, Math.max(WATER_LEVEL, groundHeightAt(bx, bz)), bz), 0.55);
    }

    // Update coil tightening during Divine Explosion charge
    const targetCoil = this.activeAbility === 'divine_explosion' && this.abilityTelegraphTimer > 0 ? 1.0 : 0.0;
    this.divChargeAmount = THREE.MathUtils.lerp(this.divChargeAmount, targetCoil, 1 - Math.exp(-3.5 * dt));

    // Update all 44 articulated serpentine body segments
    for (let i = 0; i < BODY_SEGMENTS; i++) {
      const u = i / (BODY_SEGMENTS - 1);
      this.sampleCoilPoint(u, _segPos);
      this.sampleCoilPoint(Math.min(1, u + 0.025), _segNext);
      const seg = this.segments[i];
      seg.group.position.copy(_segPos);
      seg.worldPos.copy(_segPos);
      _lookTarget.copy(_segNext);
      seg.group.lookAt(_lookTarget);
    }

    // Towering head hovers front-center tracking the player with menacing red/gold eyes
    this.sampleCoilPoint(0, this.headWorldPos);
    this.headWorldPos.y += Math.sin(this.time * 1.4) * 3.8 + this.roarHeadPitch * 18;
    this.headWorldPos.z += 12.0;
    this.headGroup.position.copy(this.headWorldPos);
    this.headGroup.lookAt(playerPos.x, playerPos.y + 5 + this.roarHeadPitch * 42, playerPos.z);

    // Jaw opens wide during telegraph / roar / breath / divine explosion
    let forceJaw = 0;
    if (this.abilityTelegraphTimer > 0 || this.activeAbility === 'dragon_breath' || this.activeAbility === 'ancient_roar') {
      forceJaw = this.activeAbility === 'ancient_roar' ? 0.72 : 0.58;
    }
    this.animateBodyDetails(dt, forceJaw);

    // Glowing charging sphere inside Shenron's jaws during Dragon Breath / Divine Explosion / Meteor telegraph
    const chargingMouth =
      this.abilityTelegraphTimer > 0 &&
      (this.activeAbility === 'dragon_breath' || this.activeAbility === 'divine_explosion' || this.activeAbility === 'dragon_meteor');
    if (chargingMouth) {
      this.mouthChargeOrb.visible = true;
      const pulse = 5.5 + Math.sin(this.time * 28) * 1.6 + (this.activeAbility === 'divine_explosion' ? 4.5 : 0);
      this.mouthChargeOrb.scale.setScalar(pulse);
      this.mouthChargeMat.opacity = 0.85;
      this.mouthChargeMat.color.set(this.activeAbility === 'dragon_breath' ? '#ef4444' : '#4ade80');
    } else {
      this.mouthChargeOrb.visible = false;
      this.mouthChargeMat.opacity = 0;
    }

    // Hit flash on body material (reverts cleanly to phase tint)
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      if (this.hitFlash > 0) {
        this.bodyMat.emissive.set('#fde047');
        this.bodyMat.emissiveIntensity = 1.45;
      } else {
        this.applyPhaseVisuals();
      }
    }

    // 7 colossal orbiting Dragon Balls circling Shenron's towering head
    this.orbitBallsGroup.position.copy(this.headWorldPos);
    const orbitSpeed = 0.72 + this.combatPhase * 0.25;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + this.time * orbitSpeed;
      this.orbitBalls[i].position.set(Math.cos(a) * 34, Math.sin(a * 1.5 + this.time) * 14, Math.sin(a) * 24 + 8);
      this.orbitBalls[i].rotation.y += dt * 1.5;
    }

    // Remote clients receive synchronized attacks via handleRemoteAttack — skip local AI timer
    if (this.isRemoteAuthority || !playing) return;

    // 1. Resolve telegraphing ability once charge finishes
    if (this.abilityTelegraphTimer > 0 && this.activeAbility) {
      this.abilityTelegraphTimer -= dt;
      if (this.abilityTelegraphTimer <= 0) {
        this.executeAbility(this.activeAbility, playerPos);
        this.abilityRecoveryTimer = this.combatPhase === 3 ? 0.65 : this.combatPhase === 2 ? 0.9 : 1.15;
      }
      return;
    }

    // 2. Brief recovery window after an attack before next cooldown begins
    if (this.abilityRecoveryTimer > 0) {
      this.abilityRecoveryTimer -= dt;
      if (this.abilityRecoveryTimer <= 0) {
        this.activeAbility = null;
      }
      return;
    }

    // 3. Cooldown countdown -> start next phase-appropriate ability telegraph
    this.attackCooldown -= dt;
    if (this.attackCooldown <= 0) {
      const ability = this.pickNextAbility();
      this.activeAbility = ability;
      this.pendingTargets = [playerPos.clone()];
      const baseCd = this.combatPhase === 3 ? 2.5 : this.combatPhase === 2 ? 3.3 : 4.2;
      this.attackCooldown = baseCd;

      if (ability === 'dragon_breath') {
        this.abilityTelegraphTimer = 0.95;
      } else if (ability === 'divine_explosion') {
        this.abilityTelegraphTimer = 1.45;
      } else if (ability === 'dragon_thunder') {
        this.abilityTelegraphTimer = 0.7;
      } else if (ability === 'serpent_storm') {
        this.abilityTelegraphTimer = 0.75;
      } else if (ability === 'ancient_roar') {
        this.abilityTelegraphTimer = 0.6;
        this.roarHeadPitch = 0.55;
      } else {
        this.abilityTelegraphTimer = 0.65;
      }
      this.cb.onAbilityTelegraph?.(ability, ABILITY_LABELS[ability]);
    }
  }

  private executeAbility(ability: ShenronAbilityId, playerPos: THREE.Vector3) {
    const target = this.pendingTargets[0] || playerPos;
    this.lightningFlash = Math.max(this.lightningFlash, 0.7);

    if (ability === 'dragon_breath') {
      const dir = _tmpV.copy(target).sub(this.mouthWorldPos).normalize();
      const duration = this.combatPhase === 3 ? 2.5 : 2.1;
      this.cb.onMouthBeam(this.mouthWorldPos.clone(), dir.clone(), this.combatPhase, duration);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.mouthWorldPos.x, this.mouthWorldPos.y, this.mouthWorldPos.z],
        direction: [dir.x, dir.y, dir.z],
        phase: this.combatPhase,
      });
    } else if (ability === 'dragon_thunder') {
      const count = this.combatPhase === 3 ? 10 : this.combatPhase === 2 ? 8 : 6;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.45;
        const dist = i === 0 ? 2.5 : 10 + Math.random() * (24 + this.combatPhase * 6);
        const lx = playerPos.x + Math.cos(ang) * dist;
        const lz = playerPos.z + Math.sin(ang) * dist;
        pts.push(new THREE.Vector3(lx, Math.max(WATER_LEVEL, groundHeightAt(lx, lz)), lz));
      }
      this.cb.onSkyLightning(pts, this.combatPhase);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.headWorldPos.x, this.headWorldPos.y, this.headWorldPos.z],
        targets: pts.map((pt) => [pt.x, pt.y, pt.z]),
        phase: this.combatPhase,
      });
    } else if (ability === 'serpent_storm') {
      const radius = 155 + this.combatPhase * 25;
      this.cb.onSerpentStorm?.(this.headWorldPos.clone(), radius, this.combatPhase);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.headWorldPos.x, this.headWorldPos.y, this.headWorldPos.z],
        radius,
        phase: this.combatPhase,
      });
    } else if (ability === 'dragon_meteor') {
      const count = this.combatPhase === 3 ? 7 : this.combatPhase === 2 ? 5 : 4;
      const targets: THREE.Vector3[] = [];
      for (let i = 0; i < count; i++) {
        const spread = (i - (count - 1) * 0.5) * 9.5;
        targets.push(new THREE.Vector3(playerPos.x + spread, playerPos.y + 1.0, playerPos.z + (Math.random() - 0.5) * 14));
      }
      this.cb.onMeteorVolley(this.mouthWorldPos.clone(), targets, this.combatPhase);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.mouthWorldPos.x, this.mouthWorldPos.y, this.mouthWorldPos.z],
        targets: targets.map((pt) => [pt.x, pt.y, pt.z]),
        phase: this.combatPhase,
      });
    } else if (ability === 'ancient_roar') {
      const radius = 125 + this.combatPhase * 20;
      this.roarHeadPitch = 0.65;
      this.cb.onRoarShockwave(this.headWorldPos.clone(), radius, this.combatPhase);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.headWorldPos.x, this.headWorldPos.y, this.headWorldPos.z],
        radius,
        phase: this.combatPhase,
      });
    } else if (ability === 'divine_explosion') {
      const radius = 160 + this.combatPhase * 25;
      this.lightningFlash = 1.0;
      this.cb.onDivineExplosion?.(this.headWorldPos.clone(), radius, this.combatPhase);
      this.cb.onAttackBroadcast?.({
        kind: ability,
        origin: [this.headWorldPos.x, this.headWorldPos.y, this.headWorldPos.z],
        radius,
        phase: this.combatPhase,
      });
    }
  }

  public dispose() {
    this.scene.remove(this.dragonRoot);
    this.scene.remove(this.orbitBallsGroup);
    this.scene.remove(this.summonPillar);
    this.scene.remove(this.portalGroup);
    for (const b of this.balls) this.scene.remove(b.group);
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.ballTextures) t.dispose();
    this.scaleTex?.dispose();
    this.bellyTex?.dispose();
    this.vortexTex?.dispose();
  }
}
