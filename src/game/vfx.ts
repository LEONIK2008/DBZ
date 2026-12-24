import * as THREE from 'three';
import { DestructibleKind, SurfaceType } from './types';

/** Configurable upper-world altitude limit where upward-travelling energy projectiles terminate. */
export const PROJECTILE_UPPER_ALTITUDE_BOUNDARY = 600;

/**
 * Swept segment [a -> b] vs sphere intersection.
 * Returns normalized hit time t in [0, 1], or null if no intersection.
 */
export function segmentSphereHitT(
  a: THREE.Vector3,
  b: THREE.Vector3,
  center: THREE.Vector3,
  radius: number
): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const mx = a.x - center.x;
  const my = a.y - center.y;
  const mz = a.z - center.z;
  const c = mx * mx + my * my + mz * mz - radius * radius;
  if (c <= 0) return 0;
  const aa = dx * dx + dy * dy + dz * dz;
  if (aa < 1e-10) return null;
  const bb = mx * dx + my * dy + mz * dz;
  if (bb > 0) return null;
  const disc = bb * bb - aa * c;
  if (disc < 0) return null;
  const t = (-bb - Math.sqrt(disc)) / aa;
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * Swept segment [a -> b] vs upright finite cylinder intersection (base at cy, top at cy + height).
 * Returns normalized hit time t in [0, 1], or null if no intersection.
 */
export function segmentCylinderHitT(
  a: THREE.Vector3,
  b: THREE.Vector3,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  height: number
): number | null {
  const r2 = radius * radius;
  const topY = cy + height;
  const ox = a.x - cx;
  const oz = a.z - cz;
  if (ox * ox + oz * oz <= r2 && a.y >= cy && a.y <= topY) return 0;

  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const vz = b.z - a.z;
  let bestT = Infinity;

  // Curved cylindrical side
  const aa = vx * vx + vz * vz;
  if (aa > 1e-10) {
    const bb = ox * vx + oz * vz;
    const cc = ox * ox + oz * oz - r2;
    const disc = bb * bb - aa * cc;
    if (disc >= 0) {
      const t0 = (-bb - Math.sqrt(disc)) / aa;
      if (t0 >= 0 && t0 <= 1) {
        const hy = a.y + vy * t0;
        if (hy >= cy && hy <= topY && t0 < bestT) {
          bestT = t0;
        }
      }
    }
  }

  // Bottom and top caps
  if (Math.abs(vy) > 1e-10) {
    const tBot = (cy - a.y) / vy;
    if (tBot >= 0 && tBot <= 1 && tBot < bestT) {
      const hx = ox + vx * tBot;
      const hz = oz + vz * tBot;
      if (hx * hx + hz * hz <= r2) bestT = tBot;
    }
    const tTop = (topY - a.y) / vy;
    if (tTop >= 0 && tTop <= 1 && tTop < bestT) {
      const hx = ox + vx * tTop;
      const hz = oz + vz * tTop;
      if (hx * hx + hz * hz <= r2) bestT = tTop;
    }
  }

  return bestT <= 1 ? bestT : null;
}

/**
 * Swept segment [a -> b] vs axis-aligned bounding box (expanded by expandRadius).
 * Returns normalized hit time t in [0, 1], or null if no intersection.
 */
export function segmentBoxHitT(
  a: THREE.Vector3,
  b: THREE.Vector3,
  box: THREE.Box3,
  expandRadius = 0
): number | null {
  let tmin = 0;
  let tmax = 1;

  const minX = box.min.x - expandRadius;
  const maxX = box.max.x + expandRadius;
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1e-10) {
    if (a.x < minX || a.x > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - a.x) * inv;
    let t2 = (maxX - a.x) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  const minY = box.min.y - expandRadius;
  const maxY = box.max.y + expandRadius;
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1e-10) {
    if (a.y < minY || a.y > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - a.y) * inv;
    let t2 = (maxY - a.y) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  const minZ = box.min.z - expandRadius;
  const maxZ = box.max.z + expandRadius;
  const dz = b.z - a.z;
  if (Math.abs(dz) < 1e-10) {
    if (a.z < minZ || a.z > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - a.z) * inv;
    let t2 = (maxZ - a.z) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  return tmin >= 0 && tmin <= 1 ? tmin : null;
}

/**
 * Swept segment [a -> b] vs continuous terrain / mountain heightfield with binary surface refinement.
 * Prevents fast projectiles from tunneling through narrow mountain ridges.
 */
export function sweepTerrainHitT(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  sampleHeightFn: (x: number, z: number) => number,
  outHit?: THREE.Vector3
): number | null {
  const clearance = Math.max(0.45, radius * 0.55);
  const startGy = sampleHeightFn(a.x, a.z);
  if (a.y <= startGy + clearance) {
    if (outHit) outHit.copy(a);
    return 0;
  }

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const segLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (segLen < 1e-6) return null;

  const stepSize = Math.max(0.8, Math.min(2.0, radius * 0.6));
  const steps = Math.max(1, Math.ceil(segLen / stepSize));
  let prevT = 0;

  for (let s = 1; s <= steps; s++) {
    const curT = s / steps;
    const px = a.x + dx * curT;
    const py = a.y + dy * curT;
    const pz = a.z + dz * curT;
    if (py <= sampleHeightFn(px, pz) + clearance) {
      let lo = prevT;
      let hi = curT;
      for (let it = 0; it < 6; it++) {
        const mid = (lo + hi) * 0.5;
        const mx = a.x + dx * mid;
        const my = a.y + dy * mid;
        const mz = a.z + dz * mid;
        if (my <= sampleHeightFn(mx, mz) + clearance) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      if (outHit) {
        const hx = a.x + dx * hi;
        const hy = a.y + dy * hi;
        const hz = a.z + dz * hi;
        outHit.set(hx, Math.max(hy, sampleHeightFn(hx, hz) + 0.25), hz);
      }
      return hi;
    }
    prevT = curT;
  }
  return null;
}

export interface ActiveProjectile {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  prevPos: THREE.Vector3;
  /** Elapsed travel time used only for visual plasma pulse & halo animation (never despawns the projectile). */
  life: number;
  damage: number;
  radius: number;
  fromPlayer: boolean;
  color: string;
  trailTimer: number;
  orbitRings: THREE.Mesh[];
  halo: THREE.Sprite | null;
  materials: THREE.Material[];
}

export interface ActiveBeam {
  group: THREE.Group;
  outer: THREE.Mesh;
  corona: THREE.Mesh;
  core: THREE.Mesh;
  muzzle: THREE.Mesh;
  tipDome: THREE.Mesh;
  halo: THREE.Sprite;
  tipHalo: THREE.Sprite | null;
  rings: THREE.Mesh[];
  life: number;
  maxLife: number;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  radius: number;
  color: string;
  materials: THREE.Material[];
}

export interface ActiveShockwave {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxRadius: number;
  startScale: number;
  material: THREE.MeshBasicMaterial;
}

interface FlashDome {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxRadius: number;
  material: THREE.MeshBasicMaterial;
}

interface FlashPillar {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  baseRadius: number;
  height: number;
  material: THREE.MeshBasicMaterial;
}

interface LightningSegment {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  material: THREE.MeshBasicMaterial;
}

interface SparkSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  stretch: number;
  gravity: number;
  drag: number;
  color: THREE.Color;
}

interface DebrisSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  isDust: boolean;
  gravity: number;
  color: THREE.Color;
}

const SPARK_POOL_SIZE = 480;
const DEBRIS_POOL_SIZE = 180;
const MAX_GROUND_MARKS = 24;
const MAX_CRATER_SHELLS = 28;

interface CraterShell {
  group: THREE.Group;
  rimMat: THREE.MeshLambertMaterial;
  pitMat: THREE.MeshBasicMaterial;
  emberMat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  heat: number;
}

interface ContinuousBeamHandle {
  group: THREE.Group;
  outer: THREE.Mesh;
  corona: THREE.Mesh;
  core: THREE.Mesh;
  muzzle: THREE.Mesh;
  tipDome: THREE.Mesh;
  halo: THREE.Sprite;
  tipHalo: THREE.Sprite | null;
  rings: THREE.Mesh[];
  outerMat: THREE.MeshBasicMaterial;
  coronaMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  muzzleMat: THREE.MeshBasicMaterial;
  tipMat: THREE.MeshBasicMaterial;
  haloMat: THREE.SpriteMaterial;
  tipHaloMat: THREE.SpriteMaterial | null;
  ringMat: THREE.MeshBasicMaterial;
  ringMatAlt: THREE.MeshBasicMaterial;
  active: boolean;
  fade: number;
  time: number;
  radius: number;
  length: number;
  color: string;
}

interface GroundMark {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

const _dummy = new THREE.Object3D();
const _up = new THREE.Vector3(0, 1, 0);
const _vDir = new THREE.Vector3();
const _vTmp = new THREE.Vector3();
const _vEnd = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _col = new THREE.Color();
const _white = new THREE.Color(0xffffff);
const _tiltVec = new THREE.Vector3(0.45, 0.85, 0.28).normalize();
const _tiltVec2 = new THREE.Vector3(-0.62, 0.54, 0.56).normalize();
const _LOG_DUST_DRAG = Math.log(0.92) * 60;
const _LOG_DEBRIS_DRAG = Math.log(0.96) * 60;

function createGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.88)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.28)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Zero-GC pooled 3D anime VFX engine.
 * - Pre-allocated InstancedMesh pools for sparks/embers & dust/debris (2 draw calls total!)
 * - Shared unit geometries & cached glow halo sprite (zero material leaks!)
 * - Multi-layered beams with core, plasma sheath, helical pressure rings & muzzle flash
 * - Comet-trailing energy spheres, branching 3D lightning bolts, explosions & speed lines
 */
export class VfxSystem {
  private scene: THREE.Scene;

  // Shared immutable geometries (disposed only in VfxSystem.dispose)
  private sparkGeo = new THREE.OctahedronGeometry(0.18, 0);
  private debrisGeo = new THREE.DodecahedronGeometry(0.26, 0);
  private unitSphereGeo = new THREE.SphereGeometry(1, 14, 10);
  private unitLowSphereGeo = new THREE.SphereGeometry(1, 8, 6);
  private unitRingGeo = new THREE.RingGeometry(0.68, 1.0, 32);
  private unitTorusGeo = new THREE.TorusGeometry(1.0, 0.09, 8, 28);
  private unitCylGeo: THREE.CylinderGeometry;
  private unitCoreCylGeo: THREE.CylinderGeometry;
  private unitBoltGeo = new THREE.BoxGeometry(0.11, 1.0, 0.11);
  private glowTex: THREE.CanvasTexture | null;
  private veinTex: THREE.CanvasTexture | null = null;
  private curlTex: THREE.CanvasTexture | null = null;
  private effectsScale = 1.0;

  public setEnergyTextures(veinTex: THREE.CanvasTexture, curlTex: THREE.CanvasTexture) {
    this.veinTex = veinTex;
    this.curlTex = curlTex;
  }

  public setEffectsQuality(q: 'low' | 'medium' | 'high', densityMult?: number) {
    const base = q === 'low' ? 0.42 : q === 'medium' ? 0.72 : 1.0;
    this.effectsScale = densityMult !== undefined ? Math.max(0.2, Math.min(1.0, densityMult)) * (0.6 + base * 0.4) : base;
  }

  // InstancedMesh particle pools (zero per-burst Mesh/Material allocation!)
  private sparkMesh: THREE.InstancedMesh;
  private sparkMat: THREE.MeshBasicMaterial;
  private sparks: SparkSlot[] = [];
  private sparkCursor = 0;
  private activeSparkCount = 0;

  private debrisMesh: THREE.InstancedMesh;
  private debrisMat: THREE.MeshLambertMaterial;
  private debris: DebrisSlot[] = [];
  private debrisCursor = 0;
  private activeDebrisCount = 0;

  // Active layered effects
  public projectiles: ActiveProjectile[] = [];
  public beams: ActiveBeam[] = [];
  public shockwaves: ActiveShockwave[] = [];
  private domes: FlashDome[] = [];
  private pillars: FlashPillar[] = [];
  private bolts: LightningSegment[] = [];
  private continuousBeams = new Map<string, ContinuousBeamHandle>();
  private groundMarks: GroundMark[] = [];
  private groundMarkGeo = new THREE.CircleGeometry(1, 14);
  private craterShells: CraterShell[] = [];
  private craterRimGeo: THREE.TorusGeometry;
  private craterPitGeo = new THREE.CircleGeometry(0.92, 14);
  private craterEmberGeo = new THREE.RingGeometry(0.42, 0.78, 14);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.glowTex = createGlowTexture();

    // Sculpted jagged raised dirt/rock rim ring shared by all 3D blast craters
    this.craterRimGeo = new THREE.TorusGeometry(1.0, 0.24, 6, 16);
    this.craterRimGeo.rotateX(Math.PI / 2);
    const rPos = this.craterRimGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const rx = rPos.getX(i);
      const ry = rPos.getY(i);
      const rz = rPos.getZ(i);
      const ang = Math.atan2(rz, rx);
      const jag = 1 + Math.sin(ang * 5.0) * 0.14 + Math.cos(ang * 9.0) * 0.08;
      rPos.setXYZ(i, rx * jag, ry * 0.65 * (0.85 + Math.sin(ang * 7.0) * 0.25), rz * jag);
    }
    this.craterRimGeo.computeVertexNormals();
    this.craterPitGeo.rotateX(-Math.PI / 2);
    this.craterEmberGeo.rotateX(-Math.PI / 2);

    // Normalized beam cylinders along +Z of length 1, radius 1
    this.unitCylGeo = new THREE.CylinderGeometry(1.0, 0.86, 1.0, 14, 1, true);
    this.unitCylGeo.translate(0, 0.5, 0);
    this.unitCylGeo.rotateX(Math.PI / 2);

    this.unitCoreCylGeo = new THREE.CylinderGeometry(0.46, 0.4, 1.0, 10, 1, true);
    this.unitCoreCylGeo.translate(0, 0.5, 0);
    this.unitCoreCylGeo.rotateX(Math.PI / 2);

    // Spark / Plasma / Ember pool (additive, stretched along velocity)
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, this.sparkMat, SPARK_POOL_SIZE);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // Debris / Dust Puff pool (GT 610 friendly matte Lambert chunks & dust)
    this.debrisMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, DEBRIS_POOL_SIZE);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    _dummy.position.set(0, -9999, 0);
    _dummy.scale.setScalar(0.001);
    _dummy.updateMatrix();
    const white = new THREE.Color(0xffffff);

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        scale: 1,
        stretch: 2,
        gravity: 0,
        drag: 0.93,
        color: new THREE.Color(0xffffff),
      });
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
      this.sparkMesh.setColorAt(i, white);
    }

    for (let i = 0; i < DEBRIS_POOL_SIZE; i++) {
      this.debris.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.8,
        baseScale: 1,
        isDust: false,
        gravity: 24,
        color: new THREE.Color(0xffffff),
      });
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
      this.debrisMesh.setColorAt(i, white);
    }

    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

    this.scene.add(this.sparkMesh);
    this.scene.add(this.debrisMesh);
  }

  private allocSpark(): SparkSlot {
    const slot = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    if (!slot.active) {
      slot.active = true;
      this.activeSparkCount++;
    }
    return slot;
  }

  private allocDebris(): DebrisSlot {
    const slot = this.debris[this.debrisCursor];
    this.debrisCursor = (this.debrisCursor + 1) % DEBRIS_POOL_SIZE;
    if (!slot.active) {
      slot.active = true;
      this.activeDebrisCount++;
    }
    return slot;
  }

  /** Pooled spark & fiery ember burst (zero Mesh/Material allocation!) */
  public spawnBurst(pos: THREE.Vector3, color: string, count = 16, speed = 14, scale = 1.0) {
    const n = Math.max(2, Math.round(count * this.effectsScale));
    _col.set(color);
    for (let i = 0; i < n; i++) {
      const s = this.allocSpark();
      s.active = true;
      s.pos.copy(pos);
      const dx = Math.random() * 2 - 1;
      const dy = Math.random() * 1.85 - 0.35;
      const dz = Math.random() * 2 - 1;
      const invLen = 1 / (Math.hypot(dx, dy, dz) || 1);
      const spd = speed * (0.45 + Math.random() * 0.8);
      s.vel.set(dx * invLen * spd, dy * invLen * spd, dz * invLen * spd);
      s.life = 0;
      s.maxLife = 0.24 + Math.random() * 0.34;
      s.scale = (0.7 + Math.random() * 1.15) * scale;
      s.stretch = 1.6 + Math.random() * 2.8;
      s.gravity = -4 + Math.random() * 12;
      s.drag = 0.91;
      // Blend ~35% sparks toward hot white core for intense anime flash
      s.color.copy(_col);
      if (Math.random() < 0.35) s.color.lerp(_white, 0.72);
    }
  }

  /** Billowing ground dust ring & tumbling pebbles (zero allocation!) */
  public spawnGroundDust(pos: THREE.Vector3, color = '#cbd5e1', count = 14, speed = 10, scale = 1.0) {
    const n = Math.max(2, Math.round(count * this.effectsScale));
    _col.set(color);
    for (let i = 0; i < n; i++) {
      const d = this.allocDebris();
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const isDust = i % 3 !== 0;
      const spd = speed * (isDust ? 0.65 + Math.random() * 0.45 : 0.75 + Math.random() * 0.7);
      d.active = true;
      d.isDust = isDust;
      d.pos.set(pos.x + Math.cos(angle) * 0.8, pos.y + 0.18, pos.z + Math.sin(angle) * 0.8);
      d.vel.set(
        Math.cos(angle) * spd,
        isDust ? 2.2 + Math.random() * 3.8 : 7 + Math.random() * 9,
        Math.sin(angle) * spd
      );
      d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.rotVel.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
      d.life = 0;
      d.maxLife = isDust ? 0.55 + Math.random() * 0.38 : 0.68 + Math.random() * 0.42;
      d.baseScale = (isDust ? 1.55 + Math.random() * 1.15 : 0.42 + Math.random() * 0.55) * scale;
      d.gravity = isDust ? -2.5 : 28;
      d.color.copy(_col);
      if (!isDust) d.color.multiplyScalar(0.68);
    }
  }

  /** Terrain-aware splash/dust/grass/spark spray for Ground Rush & hard landings */
  public spawnSurfaceSplash(
    pos: THREE.Vector3,
    moveDir: THREE.Vector3,
    surface: SurfaceType,
    intensity = 1.0
  ) {
    const nBase = Math.max(2, Math.round(7 * intensity * this.effectsScale));
    const backX = -moveDir.x;
    const backZ = -moveDir.z;

    if (surface === 'mud') {
      // Rich dark wet mud globules + subtle earthy mist — ONLY on wet/muddy terrain!
      _col.set('#3f2e21');
      for (let i = 0; i < nBase + 3; i++) {
        const d = this.allocDebris();
        const spread = (Math.random() - 0.5) * 1.4;
        d.isDust = i % 4 === 0;
        d.pos.set(pos.x + (Math.random() - 0.5) * 1.0, pos.y + 0.16, pos.z + (Math.random() - 0.5) * 1.0);
        d.vel.set(
          (backX * 7 + spread * 6) * intensity,
          (4.5 + Math.random() * 6.5) * intensity,
          (backZ * 7 + (Math.random() - 0.5) * 6) * intensity
        );
        d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        d.rotVel.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
        d.life = 0;
        d.maxLife = d.isDust ? 0.42 : 0.62;
        d.baseScale = d.isDust ? 0.95 * intensity : (0.36 + Math.random() * 0.42) * intensity;
        d.gravity = d.isDust ? 1.5 : 26;
        d.color.copy(_col).multiplyScalar(0.8 + Math.random() * 0.35);
      }
      return;
    }

    if (surface === 'water') {
      _col.set('#bae6fd');
      for (let i = 0; i < nBase + 2; i++) {
        const d = this.allocDebris();
        d.isDust = i % 2 === 0;
        d.pos.set(pos.x + (Math.random() - 0.5) * 1.1, pos.y + 0.2, pos.z + (Math.random() - 0.5) * 1.1);
        d.vel.set(
          (backX * 6 + (Math.random() - 0.5) * 7) * intensity,
          (5.2 + Math.random() * 6.2) * intensity,
          (backZ * 6 + (Math.random() - 0.5) * 7) * intensity
        );
        d.rot.set(0, Math.random() * 6, 0);
        d.rotVel.set(2, 4, 2);
        d.life = 0;
        d.maxLife = 0.46;
        d.baseScale = (d.isDust ? 0.9 : 0.35) * intensity;
        d.gravity = d.isDust ? 2 : 22;
        d.color.copy(_col).lerp(_white, Math.random() * 0.45);
      }
      return;
    }

    if (surface === 'grass') {
      // Torn emerald grass blades + soft meadow breeze puff (zero mud!)
      for (let i = 0; i < nBase; i++) {
        const d = this.allocDebris();
        d.isDust = i % 3 === 0;
        d.pos.set(pos.x + (Math.random() - 0.5) * 1.2, pos.y + 0.14, pos.z + (Math.random() - 0.5) * 1.2);
        d.vel.set(
          (backX * 6 + (Math.random() - 0.5) * 6.5) * intensity,
          (3.2 + Math.random() * 4.5) * intensity,
          (backZ * 6 + (Math.random() - 0.5) * 6.5) * intensity
        );
        d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        d.rotVel.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
        d.life = 0;
        d.maxLife = d.isDust ? 0.42 : 0.55;
        d.baseScale = d.isDust ? 0.85 * intensity : 0.28 * intensity;
        d.gravity = d.isDust ? -1.2 : 16;
        d.color.set(d.isDust ? '#b7c9a6' : i % 2 === 0 ? '#4ade80' : '#2f852b');
      }
      return;
    }

    if (surface === 'sand') {
      this.spawnGroundDust(pos, '#d9c394', nBase + 2, 7.5 * intensity, 0.72 * intensity);
      return;
    }

    if (surface === 'rock') {
      this.spawnBurst(pos, '#fde68a', Math.max(2, Math.round(4 * intensity)), 11 * intensity, 0.48 * intensity);
      this.spawnGroundDust(pos, '#9ca3af', Math.max(2, Math.round(4 * intensity)), 6.5 * intensity, 0.65 * intensity);
      return;
    }

    // Default packed dirt trail dust
    this.spawnGroundDust(pos, '#a88c68', nBase, 7.5 * intensity, 0.78 * intensity);
  }

  /** Scattered leaves/twigs stirred by fast low-altitude flight */
  public spawnLeafScatter(pos: THREE.Vector3, dir: THREE.Vector3, count = 6) {
    const n = Math.max(2, Math.round(count * this.effectsScale));
    for (let i = 0; i < n; i++) {
      const d = this.allocDebris();
      d.isDust = false;
      d.pos.set(pos.x + (Math.random() - 0.5) * 6, pos.y + 0.3 + Math.random() * 2.5, pos.z + (Math.random() - 0.5) * 6);
      d.vel.set(
        dir.x * 0.28 + (Math.random() - 0.5) * 7,
        2.5 + Math.random() * 4.2,
        dir.z * 0.28 + (Math.random() - 0.5) * 7
      );
      d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.rotVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
      d.life = 0;
      d.maxLife = 0.8 + Math.random() * 0.45;
      d.baseScale = 0.26 + Math.random() * 0.2;
      d.gravity = 5.5;
      d.color.set(i % 2 === 0 ? '#4ca83e' : '#85d64a');
    }
  }

  /** Kind-appropriate destructible shatter debris */
  public spawnDebrisByKind(pos: THREE.Vector3, kind: DestructibleKind, scale = 1.0) {
    const color =
      kind === 'tree'
        ? '#7c5333'
        : kind === 'crate'
          ? '#b47b42'
          : kind === 'metal_prop'
            ? '#64748b'
            : kind === 'mountain_section'
              ? '#646b62'
              : '#80887e';
    this.spawnGroundDust(pos, color, kind === 'mountain_section' ? 24 : kind === 'metal_prop' ? 9 : 14, 13 * scale, 1.15 * scale);
    if (kind === 'tree') {
      this.spawnLeafScatter(pos, _up, 14);
    }
    this.spawnBurst(
      pos,
      kind === 'tree' ? '#86efac' : kind === 'metal_prop' ? '#fef08a' : '#fbbf24',
      kind === 'mountain_section' ? 22 : kind === 'metal_prop' ? 18 : 12,
      16 * scale,
      0.9 * scale
    );
  }

  /** Capped temporary ground crater / scorch / rush trail decal pool (zero leak!) */
  public spawnGroundMark(pos: THREE.Vector3, radius: number, color = '#1c1917', maxAge = 9.0) {
    let slot: GroundMark;
    if (this.groundMarks.length >= MAX_GROUND_MARKS) {
      slot = this.groundMarks.shift()!;
    } else {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.groundMarkGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      this.scene.add(mesh);
      slot = { mesh, mat, age: 0, maxAge };
    }
    slot.mesh.position.set(pos.x, pos.y + 0.08, pos.z);
    slot.mesh.scale.setScalar(radius);
    slot.mat.color.set(color);
    slot.mat.opacity = 0.52;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.mesh.visible = true;
    this.groundMarks.push(slot);
  }

  /** Rising Ki charge sparks spiraling upward around the warrior */
  public spawnAuraSparks(pos: THREE.Vector3, color: string, count = 4) {
    const n = Math.max(1, Math.round(count * this.effectsScale));
    _col.set(color);
    for (let i = 0; i < n; i++) {
      const s = this.allocSpark();
      const angle = Math.random() * Math.PI * 2;
      const r = 0.65 + Math.random() * 1.35;
      s.active = true;
      s.pos.set(pos.x + Math.cos(angle) * r, pos.y + Math.random() * 0.6, pos.z + Math.sin(angle) * r);
      s.vel.set(-Math.sin(angle) * 2.2, 11 + Math.random() * 11, Math.cos(angle) * 2.2);
      s.life = 0;
      s.maxLife = 0.32 + Math.random() * 0.24;
      s.scale = 0.65 + Math.random() * 0.7;
      s.stretch = 3.6;
      s.gravity = -6;
      s.drag = 0.96;
      s.color.copy(_col);
      if (Math.random() < 0.35) s.color.setHex(0xffffff);
    }
  }

  /** Crisp directional speed lines & sonic ring cone for Flash Step / Boost / Dodge */
  public spawnDashLines(pos: THREE.Vector3, dir: THREE.Vector3, color = '#e0f2fe', count = 10) {
    _vDir.copy(dir).normalize();
    _col.set(color);
    for (let i = 0; i < count; i++) {
      const s = this.allocSpark();
      s.active = true;
      s.pos.set(
        pos.x + (Math.random() - 0.5) * 2.1,
        pos.y + 0.4 + Math.random() * 1.9,
        pos.z + (Math.random() - 0.5) * 2.1
      );
      const spd = 22 + Math.random() * 18;
      s.vel.copy(_vDir).multiplyScalar(-spd);
      s.life = 0;
      s.maxLife = 0.18 + Math.random() * 0.1;
      s.scale = 0.55 + Math.random() * 0.35;
      s.stretch = 6.5;
      s.gravity = 0;
      s.drag = 0.88;
      s.color.copy(_col);
    }
    this.spawnShockwave(pos, 4.8, color, 0.26, _vDir);
  }

  /** Multi-stage plasma explosion: core flash dome + sky-piercing pillar + triple shockwaves + embers + debris + lightning */
  public spawnExplosion(pos: THREE.Vector3, color: string, scale = 1.0) {
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(this.unitSphereGeo, mat);
    dome.position.copy(pos);
    dome.scale.setScalar(0.9 * scale);
    this.scene.add(dome);
    this.domes.push({
      mesh: dome,
      life: 0,
      maxLife: 0.44 + scale * 0.16,
      maxRadius: 4.8 * scale,
      material: mat,
    });

    // Outer curling power-vein plasma shell around explosion core
    if (this.veinTex) {
      const veinMat = new THREE.MeshBasicMaterial({
        color,
        map: this.veinTex,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const veinDome = new THREE.Mesh(this.unitSphereGeo, veinMat);
      veinDome.position.copy(pos);
      veinDome.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      veinDome.scale.setScalar(1.15 * scale);
      this.scene.add(veinDome);
      this.domes.push({
        mesh: veinDome,
        life: 0,
        maxLife: 0.6 + scale * 0.2,
        maxRadius: 7.2 * scale,
        material: veinMat,
      });
    }

    // Sky-piercing vertical energy pillar flash for dramatic impact silhouette
    const pillarMat = new THREE.MeshBasicMaterial({
      color,
      ...(this.curlTex ? { map: this.curlTex } : {}),
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(this.unitCylGeo, pillarMat);
    pillar.position.set(pos.x, pos.y - 1.5, pos.z);
    pillar.rotation.x = -Math.PI / 2;
    const pRad = 1.9 * scale;
    const pHeight = 28 * scale;
    pillar.scale.set(pRad, pRad, pHeight);
    this.scene.add(pillar);
    this.pillars.push({
      mesh: pillar,
      life: 0,
      maxLife: 0.42 + scale * 0.12,
      baseRadius: pRad,
      height: pHeight,
      material: pillarMat,
    });

    this.spawnShockwave(pos, 12.2 * scale, color, 0.58);
    this.spawnShockwave(pos, 9.2 * scale, '#ffffff', 0.42, _tiltVec);
    this.spawnShockwave(pos, 8.2 * scale, color, 0.48, _tiltVec2);
    if (scale >= 1.8) {
      this.spawnShockwave(pos, 14.8 * scale, '#fef08a', 0.68);
      this.spawnLightningArc(pos, '#ffffff', 4, Math.min(28, 6.2 * scale));
    }
    this.spawnBurst(pos, color, Math.min(68, Math.round(32 * scale)), 26 * Math.sqrt(scale), Math.min(4.2, 1.25 * scale));
    this.spawnBurst(pos, '#fef08a', Math.min(36, Math.round(18 * scale)), 19 * Math.sqrt(scale), Math.min(3.2, 0.95 * scale));
    this.spawnGroundDust(pos, '#cbd5e1', Math.min(34, Math.round(16 * scale)), 14 * Math.sqrt(scale), Math.min(3.2, 1.08 * scale));
    this.spawnLightningArc(pos, color, Math.min(9, Math.max(3, Math.round(3.5 * scale))), Math.min(30, 4.8 * scale));
  }

  /** Jagged 3D branching electric bolts around transforms, clashes & explosions */
  public spawnLightningArc(origin: THREE.Vector3, color: string, bolts = 3, radius = 3.2) {
    const segs = 4;
    for (let b = 0; b < bolts; b++) {
      let px = origin.x + (Math.random() - 0.5) * 0.9;
      let py = origin.y + (Math.random() - 0.5) * 0.9;
      let pz = origin.z + (Math.random() - 0.5) * 0.9;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.3) * Math.PI * 0.8;
      const dirX = Math.cos(theta) * Math.cos(phi);
      const dirY = Math.sin(phi);
      const dirZ = Math.sin(theta) * Math.cos(phi);

      for (let s = 0; s < segs; s++) {
        const step = radius / segs;
        const nx = px + dirX * step + (Math.random() - 0.5) * step * 0.9;
        const ny = py + dirY * step + (Math.random() - 0.5) * step * 0.9;
        const nz = pz + dirZ * step + (Math.random() - 0.5) * step * 0.9;

        _vTmp.set(nx - px, ny - py, nz - pz);
        const len = Math.max(0.25, _vTmp.length());
        const mat = new THREE.MeshBasicMaterial({
          color: s % 2 === 0 ? '#ffffff' : color,
          transparent: true,
          opacity: 0.96,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(this.unitBoltGeo, mat);
        mesh.position.set((px + nx) * 0.5, (py + ny) * 0.5, (pz + nz) * 0.5);
        mesh.scale.set(1, len, 1);
        _vTmp.normalize();
        mesh.quaternion.setFromUnitVectors(_up, _vTmp);
        this.scene.add(mesh);

        this.bolts.push({
          mesh,
          life: 0,
          maxLife: 0.14 + Math.random() * 0.08,
          material: mat,
        });

        px = nx;
        py = ny;
        pz = nz;
      }
    }
  }

  /** Enhanced glowing plasma Ki sphere with orbiting plasma rings, corona halo & dense comet trail */
  public spawnProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    radius: number,
    color: string,
    damage: number,
    fromPlayer = true
  ) {
    const group = new THREE.Group();
    const materials: THREE.Material[] = [];
    const orbitRings: THREE.Mesh[] = [];
    let halo: THREE.Sprite | null = null;

    const outerMat = new THREE.MeshBasicMaterial({
      color,
      ...(this.veinTex ? { map: this.veinTex } : {}),
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(this.unitSphereGeo, outerMat);
    outer.scale.setScalar(radius);
    materials.push(outerMat);
    group.add(outer);

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const core = new THREE.Mesh(this.unitLowSphereGeo, coreMat);
    core.scale.setScalar(radius * 0.58);
    materials.push(coreMat);
    group.add(core);

    // Extra orbiting plasma rings on larger energy spheres for rich anime silhouette
    if (radius >= 0.9) {
      const auraMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const auraShell = new THREE.Mesh(this.unitLowSphereGeo, auraMat);
      auraShell.scale.setScalar(radius * 1.38);
      materials.push(auraMat);
      group.add(auraShell);

      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ringMat2 = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      materials.push(ringMat, ringMat2);

      const r1 = new THREE.Mesh(this.unitTorusGeo, ringMat);
      r1.scale.setScalar(radius * 1.35);
      r1.rotation.set(0.6, 0.3, 0.2);
      orbitRings.push(r1);
      group.add(r1);

      const r2 = new THREE.Mesh(this.unitTorusGeo, ringMat2);
      r2.scale.setScalar(radius * 1.62);
      r2.rotation.set(-0.85, 0.5, -0.4);
      orbitRings.push(r2);
      group.add(r2);

      if (radius >= 2.6) {
        const r3 = new THREE.Mesh(this.unitTorusGeo, ringMat);
        r3.scale.setScalar(radius * 1.92);
        r3.rotation.set(0.22, -0.9, 1.15);
        orbitRings.push(r3);
        group.add(r3);
      }
    }

    if (this.glowTex) {
      const spriteMat = new THREE.SpriteMaterial({
        map: this.glowTex,
        color,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      halo = new THREE.Sprite(spriteMat);
      halo.scale.setScalar(radius * 4.4);
      materials.push(spriteMat);
      group.add(halo);
    }

    group.position.copy(origin);
    this.scene.add(group);

    this.projectiles.push({
      mesh: group,
      vel: dir.clone().normalize().multiplyScalar(speed),
      prevPos: origin.clone(),
      life: 0,
      damage,
      radius,
      fromPlayer,
      color,
      trailTimer: 0,
      orbitRings,
      halo,
      materials,
    });
  }

  public removeProjectile(index: number) {
    const p = this.projectiles[index];
    if (!p) return;
    this.scene.remove(p.mesh);
    for (const m of p.materials) m.dispose();
    this.projectiles.splice(index, 1);
  }

  /** Triple-layer anime energy cannon: core, plasma mid-sheath, outer corona, 5 helical rings, muzzle/tip starbursts & shaft lightning */
  public spawnBeam(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    color: string,
    duration = 0.65
  ) {
    const group = new THREE.Group();
    const materials: THREE.Material[] = [];
    const normDir = dir.clone().normalize();

    const beamMap = this.curlTex ?? this.veinTex;
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      ...(beamMap ? { map: beamMap } : {}),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(this.unitCylGeo, outerMat);
    outer.scale.set(radius, radius, length);
    materials.push(outerMat);
    group.add(outer);

    // Wide counter-scrolling outer plasma corona
    const coronaMat = new THREE.MeshBasicMaterial({
      color,
      ...(this.veinTex ? { map: this.veinTex } : {}),
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const corona = new THREE.Mesh(this.unitCylGeo, coronaMat);
    corona.scale.set(radius * 1.48, radius * 1.48, length);
    materials.push(coronaMat);
    group.add(corona);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      side: THREE.DoubleSide,
    });
    const core = new THREE.Mesh(this.unitCoreCylGeo, coreMat);
    core.scale.set(radius, radius, length);
    materials.push(coreMat);
    group.add(core);

    const muzzleMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const muzzle = new THREE.Mesh(this.unitSphereGeo, muzzleMat);
    muzzle.scale.setScalar(radius * 2.15);
    materials.push(muzzleMat);
    group.add(muzzle);

    // Endpoint impact flash dome at beam tip
    const tipMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tipDome = new THREE.Mesh(this.unitSphereGeo, tipMat);
    tipDome.position.z = length * 0.96;
    tipDome.scale.setScalar(radius * 2.6);
    materials.push(tipMat);
    group.add(tipDome);

    const haloMat = new THREE.SpriteMaterial(
      this.glowTex
        ? {
            map: this.glowTex,
            color,
            transparent: true,
            opacity: 0.94,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }
        : {
            color,
            transparent: true,
            opacity: 0.58,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }
    );
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(radius * 6.2);
    materials.push(haloMat);
    group.add(halo);

    let tipHalo: THREE.Sprite | null = null;
    if (this.glowTex) {
      const tipHaloMat = new THREE.SpriteMaterial({
        map: this.glowTex,
        color,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      tipHalo = new THREE.Sprite(tipHaloMat);
      tipHalo.position.z = length * 0.96;
      tipHalo.scale.setScalar(radius * 7.2);
      materials.push(tipHaloMat);
      group.add(tipHalo);
    }

    // 5 traveling plasma pressure rings spiralling along the beam axis
    const rings: THREE.Mesh[] = [];
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMatAlt = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(ringMat, ringMatAlt);
    for (let r = 0; r < 5; r++) {
      const rm = new THREE.Mesh(this.unitTorusGeo, r % 2 === 0 ? ringMat : ringMatAlt);
      rm.position.z = (r / 5) * length * 0.85;
      rm.scale.setScalar(radius * (1.55 + (r % 2) * 0.35));
      rm.rotation.x = r % 2 === 0 ? 0.14 : -0.14;
      rings.push(rm);
      group.add(rm);
    }

    group.position.copy(origin);
    _vEnd.copy(origin).add(normDir);
    group.lookAt(_vEnd);
    this.scene.add(group);

    // Muzzle spark burst + shaft lightning arcs + end-of-beam shockwave detonation
    const arcLen = Math.min(28, Math.max(2.8, radius * 2.5));
    const endShockR = Math.min(130, radius * 6.4);
    this.spawnBurst(origin, color, Math.min(44, Math.round(22 + radius * 1.4)), 20 + radius * 0.9, Math.min(3.4, Math.max(0.95, radius * 0.85)));
    this.spawnLightningArc(origin, color, radius >= 3.2 ? 5 : 3, arcLen);
    _vTmp.copy(origin).addScaledVector(normDir, length * 0.3);
    this.spawnLightningArc(_vTmp, color, radius >= 3.2 ? 4 : 2, arcLen * 0.85);
    _vTmp.copy(origin).addScaledVector(normDir, length * 0.65);
    this.spawnLightningArc(_vTmp, '#ffffff', radius >= 3.2 ? 4 : 2, arcLen * 0.82);
    _vEnd.copy(origin).addScaledVector(normDir, length * 0.94);
    this.spawnShockwave(_vEnd, endShockR, color, duration * 0.92, normDir);
    this.spawnShockwave(_vEnd, endShockR * 0.72, '#ffffff', duration * 0.68, normDir);
    if (radius >= 3.2) {
      this.spawnShockwave(_vEnd, endShockR * 1.18, '#fef08a', duration * 1.05);
    }

    this.beams.push({
      group,
      outer,
      corona,
      core,
      muzzle,
      tipDome,
      halo,
      tipHalo,
      rings,
      life: 0,
      maxLife: duration,
      origin: origin.clone(),
      dir: normDir,
      length,
      radius,
      color,
      materials,
    });
  }

  /** Persistent zero-GC continuous energy beam handle (local player & remote players) */
  public updateContinuousBeam(
    key: string,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    color: string,
    power = 1.0
  ) {
    let h = this.continuousBeams.get(key);
    if (!h) {
      const group = new THREE.Group();
      const beamMap = this.curlTex ?? this.veinTex;
      const outerMat = new THREE.MeshBasicMaterial({
        color,
        ...(beamMap ? { map: beamMap } : {}),
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const outer = new THREE.Mesh(this.unitCylGeo, outerMat);
      group.add(outer);

      const coronaMat = new THREE.MeshBasicMaterial({
        color,
        ...(this.veinTex ? { map: this.veinTex } : {}),
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const corona = new THREE.Mesh(this.unitCylGeo, coronaMat);
      group.add(corona);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
      });
      const core = new THREE.Mesh(this.unitCoreCylGeo, coreMat);
      group.add(core);

      const muzzleMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const muzzle = new THREE.Mesh(this.unitSphereGeo, muzzleMat);
      group.add(muzzle);

      const tipMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const tipDome = new THREE.Mesh(this.unitSphereGeo, tipMat);
      group.add(tipDome);

      const haloMat = new THREE.SpriteMaterial(
        this.glowTex
          ? { map: this.glowTex, color, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }
          : { color, transparent: true, opacity: 0.56, blending: THREE.AdditiveBlending, depthWrite: false }
      );
      const halo = new THREE.Sprite(haloMat);
      group.add(halo);

      let tipHalo: THREE.Sprite | null = null;
      let tipHaloMat: THREE.SpriteMaterial | null = null;
      if (this.glowTex) {
        tipHaloMat = new THREE.SpriteMaterial({
          map: this.glowTex,
          color,
          transparent: true,
          opacity: 0.86,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        tipHalo = new THREE.Sprite(tipHaloMat);
        group.add(tipHalo);
      }

      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ringMatAlt = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const rings: THREE.Mesh[] = [];
      for (let r = 0; r < 5; r++) {
        const rm = new THREE.Mesh(this.unitTorusGeo, r % 2 === 0 ? ringMat : ringMatAlt);
        rings.push(rm);
        group.add(rm);
      }

      this.scene.add(group);
      h = {
        group, outer, corona, core, muzzle, tipDome, halo, tipHalo, rings,
        outerMat, coronaMat, coreMat, muzzleMat, tipMat, haloMat, tipHaloMat, ringMat, ringMatAlt,
        active: true, fade: 0.15, time: 0, radius, length, color,
      };
      this.continuousBeams.set(key, h);
    }

    h.active = true;
    h.radius = radius * Math.max(0.65, Math.min(1.85, power));
    h.length = Math.max(2, length);
    if (h.color !== color) {
      h.color = color;
      h.outerMat.color.set(color);
      h.coronaMat.color.set(color);
      h.haloMat.color.set(color);
      if (h.tipHaloMat) h.tipHaloMat.color.set(color);
      h.ringMatAlt.color.set(color);
    }
    h.group.visible = true;
    h.group.position.copy(origin);
    _vEnd.copy(origin).add(dir);
    h.group.lookAt(_vEnd);
  }

  public stopContinuousBeam(key: string) {
    const h = this.continuousBeams.get(key);
    if (h) h.active = false;
  }

  /** Expanding plasma shockwave ring oriented flat or along an optional normal axis */
  public spawnShockwave(
    pos: THREE.Vector3,
    maxRadius: number,
    color: string,
    duration = 0.52,
    normal?: THREE.Vector3
  ) {
    const material = new THREE.MeshBasicMaterial({
      color,
      ...(this.veinTex ? { map: this.veinTex } : {}),
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.unitRingGeo, material);
    mesh.position.copy(pos);
    if (normal) {
      _quat.setFromUnitVectors(_vDir.set(0, 0, 1), _vTmp.copy(normal).normalize());
      mesh.quaternion.copy(_quat);
    } else {
      mesh.rotation.x = -Math.PI / 2;
    }
    this.scene.add(mesh);
    this.shockwaves.push({
      mesh,
      life: 0,
      maxLife: duration,
      maxRadius,
      startScale: Math.max(0.6, maxRadius * 0.14),
      material,
    });
  }

  public update(dt: number) {
    // 1. Update pooled InstancedMesh plasma sparks (skip entirely when idle!)
    if (this.activeSparkCount > 0) {
      let sparkDirty = false;
      let sparkColDirty = false;
      let remaining = this.activeSparkCount;
      for (let i = 0; i < SPARK_POOL_SIZE && remaining > 0; i++) {
        const s = this.sparks[i];
        if (!s.active) continue;
        remaining--;
        sparkDirty = true;
        s.life += dt;
        if (s.life >= s.maxLife) {
          s.active = false;
          this.activeSparkCount--;
          _dummy.position.set(0, -9999, 0);
          _dummy.scale.setScalar(0.001);
          _dummy.updateMatrix();
          this.sparkMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        s.vel.y -= s.gravity * dt;
        s.pos.addScaledVector(s.vel, dt);
        const damp = Math.exp(Math.log(s.drag) * dt * 60);
        s.vel.multiplyScalar(damp);

        const t = 1 - s.life / s.maxLife;
        const spd = s.vel.length();
        _dummy.position.copy(s.pos);
        if (spd > 0.4) {
          _vDir.copy(s.vel).multiplyScalar(1 / spd);
          _dummy.quaternion.setFromUnitVectors(_up, _vDir);
          const w = Math.max(0.05, t * s.scale);
          _dummy.scale.set(w, w * Math.min(s.stretch, 1.1 + spd * 0.12), w);
        } else {
          _dummy.scale.setScalar(Math.max(0.04, t * s.scale));
        }
        _dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, _dummy.matrix);
        this.sparkMesh.setColorAt(i, s.color);
        sparkColDirty = true;
      }
      if (sparkDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (sparkColDirty && this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }

    // 2. Update pooled InstancedMesh dust & rock debris (skip entirely when idle!)
    if (this.activeDebrisCount > 0) {
      let debDirty = false;
      let debColDirty = false;
      let remaining = this.activeDebrisCount;
      const dustDamp = Math.exp(_LOG_DUST_DRAG * dt);
      const debDamp = Math.exp(_LOG_DEBRIS_DRAG * dt);
      for (let i = 0; i < DEBRIS_POOL_SIZE && remaining > 0; i++) {
        const d = this.debris[i];
        if (!d.active) continue;
        remaining--;
        debDirty = true;
        d.life += dt;
        if (d.life >= d.maxLife) {
          d.active = false;
          this.activeDebrisCount--;
          _dummy.position.set(0, -9999, 0);
          _dummy.scale.setScalar(0.001);
          _dummy.updateMatrix();
          this.debrisMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        d.vel.y -= d.gravity * dt;
        d.pos.addScaledVector(d.vel, dt);
        const damp = d.isDust ? dustDamp : debDamp;
        d.vel.x *= damp;
        d.vel.z *= damp;
        d.rot.addScaledVector(d.rotVel, dt);

        const u = d.life / d.maxLife;
        const sc = d.isDust
          ? d.baseScale * (0.55 + u * 1.15) * Math.sin(Math.min(1, u) * Math.PI)
          : d.baseScale * (1 - u * 0.72);
        _dummy.position.copy(d.pos);
        _dummy.rotation.set(d.rot.x, d.rot.y, d.rot.z);
        _dummy.scale.setScalar(Math.max(0.02, sc));
        _dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, _dummy.matrix);
        this.debrisMesh.setColorAt(i, d.color);
        debColDirty = true;
      }
      if (debDirty) this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (debColDirty && this.debrisMesh.instanceColor) {
        this.debrisMesh.instanceColor.needsUpdate = true;
      }
    }

    // 3. Emit denser comet spark trails & spin orbiting rings for flying projectiles
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      p.trailTimer += dt;
      if (p.trailTimer >= 0.02) {
        p.trailTimer = 0;
        const s = this.allocSpark();
        s.active = true;
        s.pos.set(
          p.mesh.position.x + (Math.random() - 0.5) * p.radius * 1.0,
          p.mesh.position.y + (Math.random() - 0.5) * p.radius * 1.0,
          p.mesh.position.z + (Math.random() - 0.5) * p.radius * 1.0
        );
        s.vel.copy(p.vel).multiplyScalar(-0.2);
        s.life = 0;
        s.maxLife = 0.25;
        s.scale = Math.max(0.48, p.radius * 0.98);
        s.stretch = 3.6;
        s.gravity = 0;
        s.drag = 0.9;
        s.color.set(p.color);
        if (Math.random() < 0.3) s.color.lerp(_white, 0.72);
      }
      // Subtle plasma pulse, curling vein spin & orbiting rings
      const pulse = 1 + Math.sin(p.life * 34) * 0.09;
      p.mesh.scale.setScalar(pulse);
      if (p.mesh.children[0]) {
        p.mesh.children[0].rotation.y += dt * 7.8;
        p.mesh.children[0].rotation.x += dt * 4.1;
      }
      for (let r = 0; r < p.orbitRings.length; r++) {
        const ring = p.orbitRings[r];
        ring.rotation.z += dt * (r % 2 === 0 ? 11.5 : -9.2);
        ring.rotation.y += dt * (r % 2 === 0 ? 6.0 : -7.4);
      }
      if (p.halo) {
        p.halo.scale.setScalar(p.radius * (4.2 + Math.sin(p.life * 28) * 0.55));
      }
    }

    // 4. Update triple-layer anime beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life += dt;
      if (b.life >= b.maxLife) {
        this.scene.remove(b.group);
        for (const m of b.materials) m.dispose();
        this.beams.splice(i, 1);
        continue;
      }
      const u = b.life / b.maxLife;
      const fade = 1 - u;
      const pulse = 1 + Math.sin(b.life * 58) * 0.17;
      const rad = b.radius * fade * pulse;
      b.outer.scale.set(rad, rad, b.length);
      b.outer.rotation.z += dt * 7.0;
      b.corona.scale.set(rad * 1.48, rad * 1.48, b.length);
      b.corona.rotation.z -= dt * 5.2;
      b.core.scale.set(rad * 1.06, rad * 1.06, b.length);
      b.muzzle.scale.setScalar(b.radius * (2.0 + Math.sin(b.life * 44) * 0.42) * fade);
      b.tipDome.scale.setScalar(b.radius * (2.3 + Math.sin(b.life * 38) * 0.5) * fade);
      b.halo.scale.setScalar(b.radius * 6.2 * (0.68 + fade * 0.65));
      if (b.tipHalo) {
        b.tipHalo.scale.setScalar(b.radius * 7.0 * (0.62 + fade * 0.72));
      }
      (b.outer.material as THREE.MeshBasicMaterial).opacity = fade * 0.86;
      (b.corona.material as THREE.MeshBasicMaterial).opacity = fade * 0.36;
      (b.core.material as THREE.MeshBasicMaterial).opacity = Math.min(1, fade * 1.2);
      (b.tipDome.material as THREE.MeshBasicMaterial).opacity = fade * 0.92;

      for (let r = 0; r < b.rings.length; r++) {
        const rm = b.rings[r];
        const phase = (b.life * 2.8 + r / b.rings.length) % 1;
        rm.position.z = phase * b.length;
        rm.rotation.z += dt * (r % 2 === 0 ? 12 : -10);
        rm.scale.setScalar(b.radius * (1.25 + Math.sin(phase * Math.PI) * 1.05) * fade);
      }
    }

    // 5. Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.scene.remove(s.mesh);
        s.material.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = s.life / s.maxLife;
      const easeOut = 1 - Math.pow(1 - t, 3);
      s.mesh.scale.setScalar(s.startScale + easeOut * s.maxRadius);
      s.material.opacity = (1 - t) * 0.88;
    }

    // 6. Update explosion flash domes
    for (let i = this.domes.length - 1; i >= 0; i--) {
      const d = this.domes[i];
      d.life += dt;
      if (d.life >= d.maxLife) {
        this.scene.remove(d.mesh);
        d.material.dispose();
        this.domes.splice(i, 1);
        continue;
      }
      const t = d.life / d.maxLife;
      const ease = 1 - Math.pow(1 - t, 2.6);
      d.mesh.scale.setScalar(0.8 + ease * d.maxRadius);
      d.mesh.rotation.y += dt * 2.2;
      d.material.opacity = (1 - t) * 0.9;
    }

    // 7. Update vertical sky-piercing explosion pillars
    for (let i = this.pillars.length - 1; i >= 0; i--) {
      const p = this.pillars[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        p.material.dispose();
        this.pillars.splice(i, 1);
        continue;
      }
      const t = p.life / p.maxLife;
      const narrow = Math.max(0.05, 1 - t * 0.88);
      p.mesh.scale.set(p.baseRadius * narrow * 1.45, p.baseRadius * narrow * 1.45, p.height * (0.9 + t * 0.35));
      p.mesh.rotation.z += dt * 6.5;
      p.material.opacity = (1 - t) * 0.82;
    }

    // 8. Update 3D lightning bolt segments
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const l = this.bolts[i];
      l.life += dt;
      if (l.life >= l.maxLife) {
        this.scene.remove(l.mesh);
        l.material.dispose();
        this.bolts.splice(i, 1);
        continue;
      }
      l.material.opacity = (1 - l.life / l.maxLife) * 0.96;
    }

    // 9. Update persistent continuous beams (smooth ramp in & fade out)
    for (const h of this.continuousBeams.values()) {
      if (!h.group.visible && !h.active) continue;
      h.time += dt;
      if (h.active) {
        h.fade = Math.min(1, h.fade + dt * 9.5);
      } else {
        h.fade = Math.max(0, h.fade - dt * 5.2);
        if (h.fade <= 0.005) {
          h.group.visible = false;
          continue;
        }
      }
      const pulse = 1 + Math.sin(h.time * 52) * 0.14;
      const rad = h.radius * h.fade * pulse;
      h.outer.scale.set(rad, rad, h.length);
      h.outer.rotation.z += dt * 8.5;
      h.corona.scale.set(rad * 1.48, rad * 1.48, h.length);
      h.corona.rotation.z -= dt * 6.0;
      h.core.scale.set(rad * 1.04, rad * 1.04, h.length);
      h.muzzle.scale.setScalar(h.radius * (2.15 + Math.sin(h.time * 40) * 0.35) * h.fade);
      h.tipDome.position.z = h.length;
      h.tipDome.scale.setScalar(h.radius * (2.6 + Math.sin(h.time * 36) * 0.5) * h.fade);
      h.halo.scale.setScalar(h.radius * 6.2 * (0.7 + h.fade * 0.5));
      if (h.tipHalo) {
        h.tipHalo.position.z = h.length;
        h.tipHalo.scale.setScalar(h.radius * 7.6 * (0.7 + h.fade * 0.6));
      }
      h.outerMat.opacity = h.fade * 0.88;
      h.coronaMat.opacity = h.fade * 0.38;
      h.coreMat.opacity = Math.min(1, h.fade * 1.15);
      h.muzzleMat.opacity = h.fade * 0.96;
      h.tipMat.opacity = h.fade * 0.94;
      h.ringMat.opacity = h.fade * 0.82;
      h.ringMatAlt.opacity = h.fade * 0.78;
      for (let r = 0; r < h.rings.length; r++) {
        const rm = h.rings[r];
        const phase = (h.time * 3.1 + r / h.rings.length) % 1;
        rm.position.z = phase * h.length;
        rm.rotation.z += dt * (r % 2 === 0 ? 12 : -10);
        rm.scale.setScalar(h.radius * (1.28 + Math.sin(phase * Math.PI) * 0.9) * h.fade);
      }
    }

    // 10. Fade out temporary ground scorch / crater decals
    for (let i = 0; i < this.groundMarks.length; i++) {
      const m = this.groundMarks[i];
      if (!m.mesh.visible) continue;
      m.age += dt;
      if (m.age >= m.maxAge) {
        m.mesh.visible = false;
      } else {
        const t = m.age / m.maxAge;
        m.mat.opacity = 0.52 * (1 - t * t);
      }
    }

    // 11. Cool glowing magma ember rings inside 3D blast craters & keep pool bounded
    for (let i = 0; i < this.craterShells.length; i++) {
      const cs = this.craterShells[i];
      if (!cs.group.visible) continue;
      cs.age += dt;
      cs.heat = Math.max(0, cs.heat - dt * 0.28);
      cs.emberMat.opacity = cs.heat * 0.78;
      if (cs.age >= cs.maxAge) {
        cs.group.visible = false;
      } else if (cs.age > cs.maxAge - 8) {
        const f = Math.max(0, (cs.maxAge - cs.age) / 8);
        cs.rimMat.opacity = 0.92 * f;
        cs.pitMat.opacity = 0.86 * f;
      }
    }
  }

  /**
   * Spawns a sculpted 3D blast crater (jagged raised rock rim + scorched inner bowl + cooling molten ember ring)
   * flush on the terrain so even small/medium blasts carve unmistakable damage between terrain vertices.
   */
  public spawnCraterShell(pos: THREE.Vector3, radius: number, color = '#fb923c', maxAge = 95) {
    let slot: CraterShell | undefined = this.craterShells.find((s) => !s.group.visible);
    if (!slot && this.craterShells.length >= MAX_CRATER_SHELLS) {
      slot = this.craterShells.shift()!;
    }
    if (!slot) {
      const group = new THREE.Group();
      const rimMat = new THREE.MeshLambertMaterial({ color: '#5c4c3c', transparent: true, opacity: 0.92 });
      const pitMat = new THREE.MeshBasicMaterial({ color: '#1a1512', transparent: true, opacity: 0.86, depthWrite: false });
      const emberMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const rim = new THREE.Mesh(this.craterRimGeo, rimMat);
      rim.receiveShadow = true;
      const pit = new THREE.Mesh(this.craterPitGeo, pitMat);
      pit.position.y = 0.05;
      const ember = new THREE.Mesh(this.craterEmberGeo, emberMat);
      ember.position.y = 0.09;
      group.add(rim, pit, ember);
      this.scene.add(group);
      slot = { group, rimMat, pitMat, emberMat, age: 0, maxAge, heat: 1.0 };
    }
    slot.group.position.set(pos.x, pos.y + 0.06, pos.z);
    slot.group.rotation.y = Math.random() * Math.PI * 2;
    const scaleY = Math.max(0.45, Math.min(2.4, radius * 0.14));
    slot.group.scale.set(radius, scaleY, radius);
    slot.rimMat.opacity = 0.92;
    slot.pitMat.opacity = 0.86;
    slot.emberMat.color.set(color);
    slot.emberMat.opacity = 0.78;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.heat = 1.0;
    slot.group.visible = true;
    this.craterShells.push(slot);
  }

  public dispose() {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      this.removeProjectile(i);
    }
    for (const b of this.beams) {
      this.scene.remove(b.group);
      for (const m of b.materials) m.dispose();
    }
    this.beams = [];
    for (const s of this.shockwaves) {
      this.scene.remove(s.mesh);
      s.material.dispose();
    }
    this.shockwaves = [];
    for (const d of this.domes) {
      this.scene.remove(d.mesh);
      d.material.dispose();
    }
    this.domes = [];
    for (const p of this.pillars) {
      this.scene.remove(p.mesh);
      p.material.dispose();
    }
    this.pillars = [];
    for (const l of this.bolts) {
      this.scene.remove(l.mesh);
      l.material.dispose();
    }
    this.bolts = [];

    for (const h of this.continuousBeams.values()) {
      this.scene.remove(h.group);
      h.outerMat.dispose();
      h.coronaMat.dispose();
      h.coreMat.dispose();
      h.muzzleMat.dispose();
      h.tipMat.dispose();
      h.haloMat.dispose();
      if (h.tipHaloMat) h.tipHaloMat.dispose();
      h.ringMat.dispose();
      h.ringMatAlt.dispose();
    }
    this.continuousBeams.clear();
    for (const m of this.groundMarks) {
      this.scene.remove(m.mesh);
      m.mat.dispose();
    }
    this.groundMarks = [];
    this.groundMarkGeo.dispose();

    for (const cs of this.craterShells) {
      this.scene.remove(cs.group);
      cs.rimMat.dispose();
      cs.pitMat.dispose();
      cs.emberMat.dispose();
    }
    this.craterShells = [];
    this.craterRimGeo.dispose();
    this.craterPitGeo.dispose();
    this.craterEmberGeo.dispose();

    this.scene.remove(this.sparkMesh);
    this.scene.remove(this.debrisMesh);
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.unitSphereGeo.dispose();
    this.unitLowSphereGeo.dispose();
    this.unitRingGeo.dispose();
    this.unitTorusGeo.dispose();
    this.unitCylGeo.dispose();
    this.unitCoreCylGeo.dispose();
    this.unitBoltGeo.dispose();
    if (this.glowTex) this.glowTex.dispose();
  }
}
