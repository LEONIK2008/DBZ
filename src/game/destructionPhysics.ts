import * as THREE from 'three';
import { MaterialKind } from './types';

export interface PhysicalImpact {
  point: THREE.Vector3;
  direction: THREE.Vector3;
  strength: number; // ~0.35 (light jab) to 2.2 (ultimate)
  radius: number;
  material: MaterialKind;
  attackKind: 'melee' | 'heavy' | 'blast' | 'beam' | 'ultimate' | 'slam' | 'collapse' | 'secondary';
  sourceId?: string;
}

export interface MaterialPhysicsDef {
  mass: number;
  restitution: number;
  friction: number;
  dustColor: string;
  chipColor: string;
  sparkColor: string;
  crackColor: string;
}

export const MATERIAL_PROPS: Record<MaterialKind, MaterialPhysicsDef> = {
  rock: {
    mass: 4.5,
    restitution: 0.28,
    friction: 0.72,
    dustColor: '#9c968b',
    chipColor: '#767a73',
    sparkColor: '#fde68a',
    crackColor: '#1f1d1a',
  },
  soil: {
    mass: 2.2,
    restitution: 0.14,
    friction: 0.86,
    dustColor: '#8d7355',
    chipColor: '#6b533b',
    sparkColor: '#d4b483',
    crackColor: '#3a2c1e',
  },
  mud: {
    mass: 2.6,
    restitution: 0.05,
    friction: 0.94,
    dustColor: '#5c4b3a',
    chipColor: '#453528',
    sparkColor: '#7a634d',
    crackColor: '#2d2219',
  },
  grass: {
    mass: 0.65,
    restitution: 0.22,
    friction: 0.68,
    dustColor: '#7c8d63',
    chipColor: '#4e8a38',
    sparkColor: '#a3e635',
    crackColor: '#4a3d2a',
  },
  wood: {
    mass: 1.5,
    restitution: 0.34,
    friction: 0.64,
    dustColor: '#9b7b56',
    chipColor: '#8f5d32',
    sparkColor: '#fbbf24',
    crackColor: '#3c2514',
  },
  water: {
    mass: 1.0,
    restitution: 0.08,
    friction: 0.12,
    dustColor: '#dbeafe',
    chipColor: '#93c5fd',
    sparkColor: '#f0f9ff',
    crackColor: '#bfdbfe',
  },
  metal: {
    mass: 6.0,
    restitution: 0.44,
    friction: 0.48,
    dustColor: '#94a3b8',
    chipColor: '#64748b',
    sparkColor: '#fef08a',
    crackColor: '#1e293b',
  },
};

export const MAX_ACTIVE_RIGID_BODIES = 64;
export const MAX_WATER_RIPPLES = 18;
export const MAX_CRACK_DECALS = 24;

export const LOD_NEAR_DIST = 75;
export const LOD_MED_DIST = 160;

export interface DestructionPhysicsStats {
  activeRigidBodies: number;
  settledDebris: number;
  waterRipples: number;
  crackDecals: number;
}

interface RigidBodySlot {
  active: boolean;
  settled: boolean;
  geoKind: 0 | 1 | 2 | 3; // 0 rock shard, 1 heavy slab, 2 wood splinter, 3 metal plate
  localIndex: number;
  lod: 0 | 1 | 2; // 0 near full, 1 med single bounce, 2 far skip
  material: MaterialKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  radius: number;
  mass: number;
  restitution: number;
  friction: number;
  bounces: number;
  age: number;
  maxAge: number;
  settledAge: number;
  color: THREE.Color;
  triggeredSecondary: boolean;
}

interface WaterRippleSlot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  startRadius: number;
  endRadius: number;
}

interface CrackDecalSlot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

function createCrackTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return new THREE.Texture();
  }
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.Texture();

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Subtle dark center bruise
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 92);
  grad.addColorStop(0, 'rgba(18, 15, 12, 0.72)');
  grad.addColorStop(0.35, 'rgba(26, 22, 18, 0.34)');
  grad.addColorStop(1, 'rgba(26, 22, 18, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 92, 0, Math.PI * 2);
  ctx.fill();

  // Branching fracture lines
  const rays = 9;
  for (let i = 0; i < rays; i++) {
    let ang = (i / rays) * Math.PI * 2 + (Math.sin(i * 4.3) * 0.25);
    let px = cx;
    let py = cy;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(14, 12, 10, 0.92)' : 'rgba(24, 20, 16, 0.76)';
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 2.1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    const segs = 5;
    for (let s = 1; s <= segs; s++) {
      ang += Math.sin(i * 11.7 + s * 3.9) * 0.34;
      const step = 18 + ((i * 7 + s * 13) % 12);
      px += Math.cos(ang) * step;
      py += Math.sin(ang) * step;
      ctx.lineTo(px, py);
      if (s === 2 || s === 3) {
        const bAng = ang + (s % 2 === 0 ? 0.62 : -0.65);
        const bx = px + Math.cos(bAng) * 24;
        const by = py + Math.sin(bAng) * 24;
        ctx.moveTo(px, py);
        ctx.lineTo(bx, by);
        ctx.moveTo(px, py);
      }
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createRippleTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return new THREE.Texture();
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.Texture();
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const drawRing = (r: number, w: number, a: number) => {
    ctx.strokeStyle = `rgba(224, 242, 254, ${a})`;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  };
  drawRing(52, 6, 0.85);
  drawRing(38, 4, 0.55);
  drawRing(24, 2.5, 0.32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function sculptIrregularRock(geo: THREE.BufferGeometry, seed: number, flattenY = 1.0) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.78 + Math.abs(Math.sin(x * 3.1 + y * 2.3 + z * 2.7 + seed)) * 0.42;
    pos.setXYZ(i, x * n, y * n * flattenY, z * n);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

const _dummyMat = new THREE.Matrix4();
const _dummyQuat = new THREE.Quaternion();
// Invertible off-screen parking matrix (NEVER use scale(0,0,0) — causes NaN normalMatrix on legacy GPUs/ANGLE!)
const _hideMat = new THREE.Matrix4().makeTranslation(0, -9999, 0);
const _upVec = new THREE.Vector3(0, 1, 0);
const _tmpNormal = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _tmpScale = new THREE.Vector3();

export class DestructionPhysicsSystem {
  private scene: THREE.Scene;
  private instancedMeshes: THREE.InstancedMesh[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private bodies: RigidBodySlot[] = [];
  private localCounts: [number, number, number, number] = [0, 0, 0, 0];
  private poolCapPerKind = 16; // 4 * 16 = 64 active rigid bodies max

  private ripples: WaterRippleSlot[] = [];
  private cracks: CrackDecalSlot[] = [];
  private rippleCursor = 0;
  private crackCursor = 0;
  private bodyCursor = 0;

  public onSecondaryImpact?: (pos: THREE.Vector3, mass: number, material: MaterialKind) => void;

  constructor(scene: THREE.Scene, onSecondaryImpact?: (pos: THREE.Vector3, mass: number, material: MaterialKind) => void) {
    this.scene = scene;
    this.onSecondaryImpact = onSecondaryImpact;

    // 4 distinct low-poly non-identical geometries for GT 610 instancing
    const shardGeo = new THREE.DodecahedronGeometry(0.55, 0);
    sculptIrregularRock(shardGeo, 1.7, 0.85);
    const slabGeo = new THREE.BoxGeometry(1.55, 0.72, 1.28, 2, 1, 2);
    sculptIrregularRock(slabGeo, 4.9, 0.78);
    const splinterGeo = new THREE.BoxGeometry(0.26, 0.16, 1.45);
    const plateGeo = new THREE.BoxGeometry(1.05, 0.14, 0.85);

    this.geometries.push(shardGeo, slabGeo, splinterGeo, plateGeo);

    const geoMats = [
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      new THREE.MeshLambertMaterial({ color: 0xe2e8f0, emissive: 0x1e293b, emissiveIntensity: 0.14 }),
    ];
    this.materials.push(...geoMats);

    for (let k = 0; k < 4; k++) {
      const im = new THREE.InstancedMesh(this.geometries[k], geoMats[k], this.poolCapPerKind);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.visible = false;
      im.count = this.poolCapPerKind;
      im.castShadow = false;
      im.receiveShadow = false;
      for (let i = 0; i < this.poolCapPerKind; i++) {
        im.setMatrixAt(i, _hideMat);
        im.setColorAt(i, new THREE.Color(0xffffff));
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.scene.add(im);
      this.instancedMeshes.push(im);
    }

    // Pre-allocate 64 rigid body slots (16 per geometry kind)
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < this.poolCapPerKind; i++) {
        this.bodies.push({
          active: false,
          settled: false,
          geoKind: k as 0 | 1 | 2 | 3,
          localIndex: i,
          lod: 0,
          material: 'rock',
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(),
          rot: new THREE.Euler(),
          angVel: new THREE.Vector3(),
          scale: new THREE.Vector3(1, 1, 1),
          radius: 0.5,
          mass: 2,
          restitution: 0.25,
          friction: 0.7,
          bounces: 0,
          age: 0,
          maxAge: 14,
          settledAge: 0,
          color: new THREE.Color(0x888888),
          triggeredSecondary: false,
        });
      }
    }

    // Pooled water ripples
    const rippleTex = createRippleTexture();
    this.textures.push(rippleTex);
    const rippleGeo = new THREE.PlaneGeometry(2, 2);
    rippleGeo.rotateX(-Math.PI / 2);
    this.geometries.push(rippleGeo);
    for (let i = 0; i < MAX_WATER_RIPPLES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: rippleTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        color: 0xe0f2fe,
      });
      this.materials.push(mat);
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = true;
      this.scene.add(mesh);
      this.ripples.push({ active: false, mesh, mat, age: 0, maxAge: 1.8, startRadius: 1, endRadius: 8 });
    }

    // Pooled directional crack decals
    const crackTex = createCrackTexture();
    this.textures.push(crackTex);
    const crackGeo = new THREE.PlaneGeometry(2, 2);
    this.geometries.push(crackGeo);
    for (let i = 0; i < MAX_CRACK_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: crackTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        color: 0x2a241d,
      });
      this.materials.push(mat);
      const mesh = new THREE.Mesh(crackGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = true;
      this.scene.add(mesh);
      this.cracks.push({ active: false, mesh, mat, age: 0, maxAge: 45 });
    }
  }

  private pickLod(pos: THREE.Vector3, playerPos: THREE.Vector3): 0 | 1 | 2 {
    const d2 = pos.distanceToSquared(playerPos);
    if (d2 <= LOD_NEAR_DIST * LOD_NEAR_DIST) return 0;
    if (d2 <= LOD_MED_DIST * LOD_MED_DIST) return 1;
    return 2;
  }

  private allocBody(geoKind: 0 | 1 | 2 | 3): RigidBodySlot | null {
    const base = geoKind * this.poolCapPerKind;
    // Prefer inactive slot
    for (let i = 0; i < this.poolCapPerKind; i++) {
      const b = this.bodies[base + i];
      if (!b.active) return b;
    }
    // Otherwise recycle oldest settled slot first
    let oldest: RigidBodySlot | null = null;
    for (let i = 0; i < this.poolCapPerKind; i++) {
      const b = this.bodies[base + i];
      if (b.settled && (!oldest || b.settledAge > oldest.settledAge)) oldest = b;
    }
    if (oldest) return oldest;
    // Fallback round-robin inside kind bucket
    const idx = base + (this.bodyCursor++ % this.poolCapPerKind);
    return this.bodies[idx];
  }

  public spawnMountainCollapse(
    center: THREE.Vector3,
    impactDir: THREE.Vector3,
    strength: number,
    playerPos: THREE.Vector3
  ): number {
    const lod = this.pickLod(center, playerPos);
    if (lod === 2) return 0;
    const count = lod === 0 ? 8 : 4;
    let spawned = 0;
    const dirX = Math.abs(impactDir.x) > 0.01 || Math.abs(impactDir.z) > 0.01 ? impactDir.x : 0.4;
    const dirZ = Math.abs(impactDir.x) > 0.01 || Math.abs(impactDir.z) > 0.01 ? impactDir.z : 0.9;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / dLen;
    const nz = dirZ / dLen;

    for (let i = 0; i < count; i++) {
      const isHeavySlab = i < Math.ceil(count * 0.55);
      const b = this.allocBody(isHeavySlab ? 1 : 0);
      if (!b) continue;

      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const spread = 1.6 + Math.random() * 5.2;
      b.active = true;
      b.settled = false;
      b.lod = lod;
      b.material = 'rock';
      b.age = 0;
      b.settledAge = 0;
      b.bounces = 0;
      b.triggeredSecondary = false;

      const sx = isHeavySlab ? 1.4 + Math.random() * 1.45 : 0.65 + Math.random() * 0.85;
      const sy = isHeavySlab ? 1.15 + Math.random() * 0.95 : 0.55 + Math.random() * 0.7;
      const sz = isHeavySlab ? 1.3 + Math.random() * 1.35 : 0.6 + Math.random() * 0.8;
      b.scale.set(sx, sy, sz);
      b.radius = Math.max(sx, sz) * (isHeavySlab ? 0.56 : 0.45);
      // Heavy slabs have higher mass so drag/gravity scaling makes them feel massive & fall slightly slower
      b.mass = isHeavySlab ? 8 + sx * 4.5 : 1.5 + sx * 1.2;
      b.restitution = isHeavySlab ? 0.2 : 0.34;
      b.friction = isHeavySlab ? 0.78 : 0.66;
      b.maxAge = isHeavySlab ? 22 : 13;

      b.pos.set(
        center.x + Math.cos(angle) * spread + nx * 1.2,
        center.y + 1.5 + Math.random() * 8.5,
        center.z + Math.sin(angle) * spread + nz * 1.2
      );
      const push = (isHeavySlab ? 5.5 : 11.5) * Math.max(0.75, Math.min(1.8, strength));
      b.vel.set(
        nx * push + (Math.cos(angle) * (isHeavySlab ? 4.5 : 9.5)),
        (isHeavySlab ? 3.5 : 8.5) + Math.random() * 5.0,
        nz * push + (Math.sin(angle) * (isHeavySlab ? 4.5 : 9.5))
      );
      b.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      const spin = isHeavySlab ? 1.8 : 6.2;
      b.angVel.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin);

      const shade = 0.78 + Math.random() * 0.32;
      b.color.set('#7a7e75').multiplyScalar(shade);
      const im = this.instancedMeshes[b.geoKind];
      im.visible = true;
      im.setColorAt(b.localIndex, b.color);
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.localCounts[b.geoKind]++;
      spawned++;
    }
    return spawned;
  }

  public spawnDebrisBurst(impact: PhysicalImpact, count: number, playerPos: THREE.Vector3): number {
    const lod = this.pickLod(impact.point, playerPos);
    if (lod === 2) return 0;
    const matDef = MATERIAL_PROPS[impact.material];
    const effCount = lod === 0 ? count : Math.max(1, Math.floor(count * 0.5));
    const geoKind: 0 | 1 | 2 | 3 =
      impact.material === 'wood' ? 2 : impact.material === 'metal' ? 3 : impact.material === 'rock' && impact.strength > 1.35 ? 1 : 0;

    let spawned = 0;
    for (let i = 0; i < effCount; i++) {
      const b = this.allocBody(geoKind);
      if (!b) continue;
      b.active = true;
      b.settled = false;
      b.lod = lod;
      b.material = impact.material;
      b.age = 0;
      b.settledAge = 0;
      b.bounces = 0;
      b.triggeredSecondary = true; // burst chips don't chain recursively

      const s =
        impact.material === 'grass'
          ? 0.25 + Math.random() * 0.35
          : impact.material === 'mud'
            ? 0.32 + Math.random() * 0.48
            : impact.material === 'wood'
              ? 0.6 + Math.random() * 0.75
              : impact.material === 'metal'
                ? 0.55 + Math.random() * 0.65
                : 0.4 + Math.random() * 0.75;
      b.scale.set(s, s * (impact.material === 'wood' ? 0.9 : 0.78), s * (impact.material === 'wood' ? 1.15 : 0.92));
      b.radius = s * 0.38;
      b.mass = matDef.mass * (0.65 + s * 0.7);
      b.restitution = matDef.restitution;
      b.friction = matDef.friction;
      b.maxAge = impact.material === 'grass' ? 5.5 : impact.material === 'mud' ? 6.5 : 12;

      const spread = Math.min(3.5, Math.max(0.4, impact.radius * 0.28));
      b.pos.set(
        impact.point.x + (Math.random() - 0.5) * spread,
        impact.point.y + 0.35 + Math.random() * 1.1,
        impact.point.z + (Math.random() - 0.5) * spread
      );
      const speed = (6.5 + Math.random() * 11) * Math.max(0.65, Math.min(1.6, impact.strength));
      const az = Math.random() * Math.PI * 2;
      b.vel.set(
        Math.cos(az) * speed * 0.65 + impact.direction.x * speed * 0.45,
        (impact.material === 'mud' ? 4.5 : 7.0) + Math.random() * 7.5,
        Math.sin(az) * speed * 0.65 + impact.direction.z * speed * 0.45
      );
      b.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      const spin = impact.material === 'metal' ? 9.0 : impact.material === 'wood' ? 7.5 : 5.0;
      b.angVel.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin);

      _tmpColor.set(matDef.chipColor).multiplyScalar(0.84 + Math.random() * 0.32);
      b.color.copy(_tmpColor);
      const im = this.instancedMeshes[b.geoKind];
      im.visible = true;
      im.setColorAt(b.localIndex, b.color);
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      spawned++;
    }
    return spawned;
  }

  public spawnWaterRipple(pos: THREE.Vector3, radius: number, _dir?: THREE.Vector3, strength = 1.0) {
    const slot = this.ripples[this.rippleCursor++ % MAX_WATER_RIPPLES];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 1.45 + Math.min(1.2, strength * 0.6);
    slot.startRadius = Math.max(0.8, radius * 0.35);
    slot.endRadius = Math.max(4.5, radius * 2.25 * Math.max(0.75, Math.min(1.8, strength)));
    slot.mesh.position.set(pos.x, pos.y + 0.08, pos.z);
    slot.mesh.scale.setScalar(slot.startRadius);
    slot.mat.opacity = Math.min(0.9, 0.58 + strength * 0.22);
    slot.mesh.visible = true;
  }

  public spawnCrackDecal(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    radius: number,
    material: MaterialKind,
    direction?: THREE.Vector3
  ) {
    if (material === 'water') return;
    const slot = this.cracks[this.crackCursor++ % MAX_CRACK_DECALS];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = material === 'rock' || material === 'metal' ? 95 : 55;
    _tmpNormal.copy(normal).normalize();
    if (_tmpNormal.lengthSq() < 0.01) _tmpNormal.set(0, 1, 0);
    slot.mesh.position.copy(pos).addScaledVector(_tmpNormal, 0.09);
    _dummyQuat.setFromUnitVectors(_upVec, _tmpNormal);
    slot.mesh.quaternion.copy(_dummyQuat);
    // Align orientation plane from XY into surface normal plane
    slot.mesh.rotateX(-Math.PI / 2);
    // Orient crack pattern along impact direction
    const yaw = direction ? Math.atan2(direction.x, direction.z) : Math.random() * Math.PI * 2;
    slot.mesh.rotateZ(yaw);
    slot.mesh.scale.setScalar(Math.max(1.2, Math.min(14, radius * 0.95)));
    slot.mat.color.set(MATERIAL_PROPS[material].crackColor);
    slot.mat.opacity = material === 'grass' ? 0.5 : 0.85;
    slot.mesh.visible = true;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    getHeight: (x: number, z: number) => number,
    getSurface: (x: number, z: number, y?: number) => 'grass' | 'mud' | 'dirt' | 'sand' | 'rock' | 'water'
  ) {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt <= 0) return;

    const dirtyKinds = [false, false, false, false];
    const activeKinds = [false, false, false, false];

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (!b.active) continue;
      b.age += safeDt;

      // Clean up settled/expired debris gracefully
      if (b.age >= b.maxAge || (b.settled && b.settledAge >= 9.0)) {
        b.active = false;
        b.settled = false;
        this.instancedMeshes[b.geoKind].setMatrixAt(b.localIndex, _hideMat);
        dirtyKinds[b.geoKind] = true;
        continue;
      }

      activeKinds[b.geoKind] = true;

      if (b.settled) {
        b.settledAge += safeDt;
        if (b.settledAge > 6.5) {
          const fade = Math.max(0.01, 1 - (b.settledAge - 6.5) / 2.5);
          _dummyQuat.setFromEuler(b.rot);
          _tmpScale.copy(b.scale).multiplyScalar(fade);
          _dummyMat.compose(b.pos, _dummyQuat, _tmpScale);
          this.instancedMeshes[b.geoKind].setMatrixAt(b.localIndex, _dummyMat);
          dirtyKinds[b.geoKind] = true;
        }
        continue;
      }

      // Heavier rock slabs experience slightly gentler effective gravity scaling for believable colossal weight
      const effGravity = b.mass >= 6 ? 15.8 : 22.4;
      // Sub-step fast moving bodies to prevent terrain tunneling!
      const speed = b.vel.length();
      const subSteps = speed * safeDt > Math.max(0.45, b.radius * 0.9) ? 3 : 1;
      const stepDt = safeDt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        b.vel.y -= effGravity * stepDt;
        b.pos.addScaledVector(b.vel, stepDt);
        b.rot.x += b.angVel.x * stepDt;
        b.rot.y += b.angVel.y * stepDt;
        b.rot.z += b.angVel.z * stepDt;

        const groundY = getHeight(b.pos.x, b.pos.z);
        const floorY = groundY + b.radius * 0.72;
        if (b.pos.y <= floorY) {
          b.pos.y = floorY;
          const impactVy = Math.abs(b.vel.y);
          const surface = getSurface(b.pos.x, b.pos.z, groundY);

          if (!b.triggeredSecondary && b.mass >= 5.0 && impactVy > 3.5 && b.lod === 0) {
            b.triggeredSecondary = true;
            this.onSecondaryImpact?.(b.pos.clone(), b.mass, surface === 'water' ? 'water' : b.material);
          } else if (surface === 'water' && b.bounces === 0 && b.lod <= 1) {
            this.spawnWaterRipple(new THREE.Vector3(b.pos.x, groundY, b.pos.z), b.radius * 2.2, undefined, Math.min(1.6, b.mass * 0.25));
          }

          if (b.lod === 1 || b.bounces >= 3 || impactVy < 1.85) {
            // Settle naturally on terrain
            b.vel.set(0, 0, 0);
            b.angVel.set(0, 0, 0);
            b.settled = true;
            b.settledAge = 0;
            break;
          } else {
            // Bounce with restitution + friction rolling
            b.vel.y = impactVy * (surface === 'water' ? 0.08 : surface === 'mud' ? 0.05 : b.restitution);
            const horizDamp = surface === 'water' ? 0.35 : Math.max(0.25, 1 - b.friction * 0.45);
            b.vel.x *= horizDamp;
            b.vel.z *= horizDamp;
            b.angVel.multiplyScalar(0.58);
            b.bounces++;
          }
        }
      }

      _dummyQuat.setFromEuler(b.rot);
      _dummyMat.compose(b.pos, _dummyQuat, b.scale);
      this.instancedMeshes[b.geoKind].setMatrixAt(b.localIndex, _dummyMat);
      dirtyKinds[b.geoKind] = true;
    }

    for (let k = 0; k < 4; k++) {
      if (dirtyKinds[k]) {
        this.instancedMeshes[k].instanceMatrix.needsUpdate = true;
      }
      this.instancedMeshes[k].visible = activeKinds[k];
    }

    // Update water ripples
    for (let i = 0; i < this.ripples.length; i++) {
      const r = this.ripples[i];
      if (!r.active) continue;
      r.age += safeDt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.maxAge;
      const ease = 1 - Math.pow(1 - t, 2.2);
      r.mesh.scale.setScalar(r.startRadius + (r.endRadius - r.startRadius) * ease);
      r.mat.opacity = (1 - t) * (1 - t) * 0.72;
    }

    // Fade old crack decals smoothly at end of lifetime
    for (let i = 0; i < this.cracks.length; i++) {
      const c = this.cracks[i];
      if (!c.active) continue;
      c.age += safeDt;
      if (c.age >= c.maxAge) {
        c.active = false;
        c.mesh.visible = false;
      } else if (c.age > c.maxAge - 8) {
        c.mat.opacity = ((c.maxAge - c.age) / 8) * 0.8;
      }
    }
  }

  public getStats(): DestructionPhysicsStats {
    let activeRigidBodies = 0;
    let settledDebris = 0;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (!b.active) continue;
      if (b.settled) settledDebris++;
      else activeRigidBodies++;
    }
    let waterRipples = 0;
    for (let i = 0; i < this.ripples.length; i++) {
      if (this.ripples[i].active) waterRipples++;
    }
    let crackDecals = 0;
    for (let i = 0; i < this.cracks.length; i++) {
      if (this.cracks[i].active) crackDecals++;
    }
    return { activeRigidBodies, settledDebris, waterRipples, crackDecals };
  }

  public reset() {
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.active = false;
      b.settled = false;
      b.age = 0;
      b.settledAge = 0;
      this.instancedMeshes[b.geoKind].setMatrixAt(b.localIndex, _hideMat);
    }
    for (let k = 0; k < 4; k++) {
      this.instancedMeshes[k].instanceMatrix.needsUpdate = true;
      this.instancedMeshes[k].visible = false;
    }
    for (let i = 0; i < this.ripples.length; i++) {
      this.ripples[i].active = false;
      this.ripples[i].mesh.visible = false;
    }
    for (let i = 0; i < this.cracks.length; i++) {
      this.cracks[i].active = false;
      this.cracks[i].mesh.visible = false;
    }
  }

  public dispose() {
    this.reset();
    for (const im of this.instancedMeshes) {
      this.scene.remove(im);
    }
    for (const r of this.ripples) this.scene.remove(r.mesh);
    for (const c of this.cracks) this.scene.remove(c.mesh);
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.instancedMeshes.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
  }
}
