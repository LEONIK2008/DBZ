import * as THREE from 'three';
import {
  BRIDGE_Z,
  DOJO_CENTER,
  EMERALD_POND_CENTER,
  EMERALD_POND_LEVEL,
  HIGHLAND_CENTER,
  MIRROR_LAKE_CENTER,
  MIRROR_LAKE_LEVEL,
  OAK_RIDGE_CENTER,
  RUINS_CENTER,
  VILLAGE_CENTER,
  WATER_LEVEL,
  WORLD_SIZE,
  fbm,
  getPathFactor,
  getRiverCenterX,
  getRiverWidth,
  groundHeightAt,
  registerTerrainCrater,
} from './terrain';
import { ProceduralTextures } from './textures';
import { ForestSystem, buildDetailedForests } from './treeBuilder';

import { DestructibleKind, MaterialKind } from './types';

export interface SolidCylinderCollider {
  x: number;
  y: number; // base Y
  z: number;
  r: number;
  h: number;
  enabled: boolean;
  tag?: string;
}

export interface DestructibleProp {
  id: string;
  kind: DestructibleKind;
  material: MaterialKind;
  mesh: THREE.Object3D;
  hp: number;
  maxHp: number;
  stage: number; // 0 undamaged, 1 slightly damaged, 2 heavily damaged, 3 destroyed
  pos: THREE.Vector3;
  baseY: number;
  baseRotX: number;
  baseRotZ: number;
  radius: number;
  height: number;
  colliderIndex: number;
  alive: boolean;
  respawnTimer: number;
  hitFlash: number;
  hitWarp?: number;
  deformCount?: number;
  uniqueGeo?: boolean;
  origPositions?: Float32Array;
  fallProgress: number;
  fallDir: number;
  fallVel?: number;
  fallAngle?: number;
  hasLanded?: boolean;
  lastImpactDir?: [number, number, number];
  detachmentStage?: number;
  crackMat?: THREE.MeshBasicMaterial;
  bodyMat?: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  stumpMesh?: THREE.Object3D;
  rubbleMesh?: THREE.Object3D;
}

/** Physically dents, crunches, and warps a destructible object's geometry at the blast impact point */
export function deformDestructibleMesh(d: DestructibleProp, impactPos: THREE.Vector3, intensity = 1.0) {
  d.hitFlash = 0.28;
  d.hitWarp = Math.min(1.0, (d.hitWarp || 0) + 0.65 * intensity);
  const count = (d.deformCount || 0) + 1;
  d.deformCount = count;

  // Trees twist, squash canopy, and tilt dramatically at impact angle
  if (d.kind === 'tree') {
    const pushAngle = Math.atan2(d.pos.x - impactPos.x, d.pos.z - impactPos.z);
    d.fallDir = pushAngle;
    d.mesh.rotation.z = d.baseRotZ + Math.sin(pushAngle) * Math.min(0.45, 0.1 * count);
    d.mesh.rotation.x = d.baseRotX + Math.cos(pushAngle) * Math.min(0.35, 0.08 * count);
    if (d.mesh instanceof THREE.Group) {
      d.mesh.children.forEach((child, idx) => {
        if (idx === 1 || idx === 2) {
          const shrink = Math.max(0.55, 1 - count * 0.09);
          child.scale.set(shrink * (1 + (Math.random() - 0.5) * 0.16), shrink, shrink * (1 + (Math.random() - 0.5) * 0.16));
        }
      });
    }
    return;
  }

  // Solid rock/cliff/crate/pillar meshes: lazily clone geometry once, then sculpt a jagged dent!
  if (!(d.mesh instanceof THREE.Mesh) || count > 6) return;
  if (!d.uniqueGeo) {
    d.mesh.geometry = d.mesh.geometry.clone();
    const orig = (d.mesh.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute | undefined;
    if (orig) d.origPositions = new Float32Array(orig.array as Float32Array);
    d.uniqueGeo = true;
  }
  const geo = d.mesh.geometry as THREE.BufferGeometry;
  const posAttr = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (!posAttr) return;

  // Impact point converted into true local mesh space (respects rotation & scale!)
  d.mesh.updateMatrixWorld();
  const localHit = d.mesh.worldToLocal(impactPos.clone());
  geo.computeBoundingSphere();
  const localR = geo.boundingSphere?.radius || Math.max(1.5, d.radius);
  const dentR = localR * 1.45;
  const dentStrength = Math.min(0.45, 0.18 * intensity);

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);
    const dist = Math.hypot(vx - localHit.x, vy - localHit.y, vz - localHit.z);
    if (dist < dentR) {
      const t = 1 - dist / dentR;
      const crunch = 1 - t * dentStrength * (0.75 + Math.sin(i * 12.7 + count * 3.1) * 0.35);
      // Inward cave + slight downward sag so blasted rocks visibly mishape
      posAttr.setXYZ(i, vx * crunch, vy * (1 - t * dentStrength * 0.35) - t * localR * 0.08 * intensity, vz * crunch);
    }
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
  // Subtle permanent lean away from the blast
  d.mesh.rotation.z += Math.sin(d.fallDir) * 0.04 * intensity;
  d.mesh.rotation.x += Math.cos(d.fallDir) * 0.04 * intensity;
}

export function applyDestructibleVisualStage(d: DestructibleProp, stage: number) {
  d.stage = stage;
  d.alive = stage < 3;
  if (stage === 0) {
    d.mesh.visible = true;
    d.mesh.position.y = d.baseY;
    d.mesh.rotation.x = d.baseRotX;
    d.mesh.rotation.z = d.baseRotZ;
    d.fallProgress = 0;
    d.fallVel = 0;
    d.fallAngle = 0;
    d.hasLanded = false;
    d.detachmentStage = 0;
    d.deformCount = 0;
    d.hitWarp = 0;
    d.mesh.scale.set(1, 1, 1);
    if (d.kind === 'tree' && d.mesh instanceof THREE.Group) {
      d.mesh.children.forEach((child, idx) => {
        if (idx === 1 || idx === 2) {
          child.scale.set(1, 1, 1);
          child.visible = true;
        }
      });
    } else if (d.uniqueGeo && d.origPositions && d.mesh instanceof THREE.Mesh) {
      const p = (d.mesh.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute | undefined;
      if (p && p.array.length === d.origPositions.length) {
        (p.array as Float32Array).set(d.origPositions);
        p.needsUpdate = true;
        (d.mesh.geometry as THREE.BufferGeometry).computeVertexNormals();
      }
    }
    if (d.crackMat) d.crackMat.opacity = 0;
    if (d.bodyMat) {
      d.bodyMat.emissive.setHex(
        d.kind === 'mountain_section' ? 0x3b352c : d.kind === 'tree' ? 0x000000 : d.kind === 'metal_prop' ? 0x1e293b : 0x16a34a
      );
      d.bodyMat.emissiveIntensity = d.kind === 'tree' ? 0 : d.kind === 'metal_prop' ? 0.06 : 0.1;
    }
    if (d.stumpMesh) d.stumpMesh.visible = false;
    if (d.rubbleMesh) d.rubbleMesh.visible = false;
  } else if (stage === 1) {
    d.mesh.visible = true;
    if (d.crackMat) d.crackMat.opacity = 0.52;
    if (d.bodyMat) {
      d.bodyMat.emissive.setHex(d.kind === 'metal_prop' ? 0x94a3b8 : 0xd97706);
      d.bodyMat.emissiveIntensity = 0.22;
    }
    d.mesh.rotation.z = d.baseRotZ + Math.sin(d.fallDir) * (d.kind === 'tree' ? 0.08 : 0.04);
  } else if (stage === 2) {
    d.mesh.visible = true;
    if (d.crackMat) d.crackMat.opacity = 0.92;
    if (d.bodyMat) {
      d.bodyMat.emissive.setHex(d.kind === 'metal_prop' ? 0xf59e0b : 0xea580c);
      d.bodyMat.emissiveIntensity = 0.36;
    }
    if (d.kind === 'tree') {
      d.mesh.rotation.z = d.baseRotZ + Math.sin(d.fallDir) * 0.24;
      d.mesh.rotation.x = d.baseRotX + Math.cos(d.fallDir) * 0.18;
      // Progressive branch/crown detachment on severe damage
      if (d.mesh instanceof THREE.Group && d.mesh.children[2] && (d.detachmentStage || 0) < 2) {
        d.detachmentStage = 2;
        d.mesh.children[2].scale.set(0.68, 0.72, 0.68);
      }
    } else if (d.kind === 'mountain_section') {
      d.mesh.position.y = d.baseY - d.height * 0.14;
      d.mesh.rotation.z = d.baseRotZ + Math.sin(d.fallDir) * 0.1;
    } else {
      d.mesh.position.y = d.baseY - d.height * 0.1;
      d.mesh.rotation.x = d.baseRotX + 0.14;
    }
  } else {
    // Stage 3: Destroyed! Trees initiate real pendulum fall around trunk base; others collapse to rubble
    if (d.kind === 'tree') {
      if ((d.fallAngle || 0) <= 0.01 && !d.hasLanded) {
        d.fallAngle = 0.08;
        d.fallVel = 0.55;
      }
      d.fallProgress = Math.max(d.fallProgress, 0.01);
      if (d.stumpMesh) d.stumpMesh.visible = true;
    } else {
      d.mesh.visible = false;
      if (d.rubbleMesh) d.rubbleMesh.visible = true;
    }
    if (d.crackMat) d.crackMat.opacity = 0;
  }
}

export function restoreAllDestructibles(world: WorldRefs) {
  for (let i = 0; i < world.destructibles.length; i++) {
    const d = world.destructibles[i];
    d.hp = d.maxHp;
    d.respawnTimer = 0;
    d.lastImpactDir = undefined;
    applyDestructibleVisualStage(d, 0);
    const col = world.solidCylinders[d.colliderIndex];
    if (col) col.enabled = true;
  }
}

export interface WorldRefs {
  skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
  };
  sunDisc: THREE.Mesh;
  cloudSprites: THREE.Sprite[];
  windmillBlades: THREE.Group;
  riverMat: THREE.MeshStandardMaterial;
  waterfallTex: THREE.MeshBasicMaterial;
  hoverCars: Array<{ mesh: THREE.Group; axis: 'x' | 'z'; basePos: number; lane: number; height: number; speed: number; range: number }>;
  destructibles: DestructibleProp[];
  solidCylinders: SolidCylinderCollider[];
  weatherParticles: THREE.Points;
  weatherMat: THREE.PointsMaterial;
  floatingIslands: THREE.Group[];
  forest: ForestSystem;
  cameraColliders: THREE.Box3[];
  terrainChunks: THREE.Mesh[];
  terrainMat: THREE.MeshStandardMaterial;
  waterMeshes: THREE.Mesh[];
}

function buildTerrainChunk(
  cx: number,
  cz: number,
  chunkSize: number,
  segs: number,
  isInnerX0: boolean,
  isInnerX1: boolean,
  isInnerZ0: boolean,
  isInnerZ1: boolean,
  mat: THREE.MeshStandardMaterial
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(chunkSize, chunkSize, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const stride = segs + 1;

  // Store world heights first so inner→outer T-junction seams can be stitched watertight
  const heights = new Float32Array(posAttr.count);
  for (let i = 0; i < posAttr.count; i++) {
    const wx = cx + posAttr.getX(i);
    const wz = cz + posAttr.getZ(i);
    heights[i] = groundHeightAt(wx, wz);
  }

  // Stitch odd vertices on any edge bordering a half-resolution outer chunk
  if (segs % 2 === 0) {
    if (isInnerZ0) {
      for (let ix = 1; ix < segs; ix += 2) {
        heights[ix] = 0.5 * (heights[ix - 1] + heights[ix + 1]);
      }
    }
    if (isInnerZ1) {
      const row = segs * stride;
      for (let ix = 1; ix < segs; ix += 2) {
        heights[row + ix] = 0.5 * (heights[row + ix - 1] + heights[row + ix + 1]);
      }
    }
    if (isInnerX0) {
      for (let iz = 1; iz < segs; iz += 2) {
        heights[iz * stride] = 0.5 * (heights[(iz - 1) * stride] + heights[(iz + 1) * stride]);
      }
    }
    if (isInnerX1) {
      for (let iz = 1; iz < segs; iz += 2) {
        heights[iz * stride + segs] = 0.5 * (heights[(iz - 1) * stride + segs] + heights[(iz + 1) * stride + segs]);
      }
    }
  }

  const colors = new Float32Array(posAttr.count * 3);
  const c = new THREE.Color();
  const cLush = new THREE.Color('#348f2a');
  const cMeadow = new THREE.Color('#5ec738');
  const cGoldenGrass = new THREE.Color('#80cc3b');
  const cMoss = new THREE.Color('#2a6e29');
  const cLoam = new THREE.Color('#4e5a32');
  const cRockWarm = new THREE.Color('#83877a');
  const cRockCrevice = new THREE.Color('#505851');
  const cMossLedge = new THREE.Color('#438933');
  const cSlate = new THREE.Color('#586c75');
  const cAlpineRidge = new THREE.Color('#7a8c94');
  const cPath = new THREE.Color('#d4b178');
  const cPathEdge = new THREE.Color('#b7945e');
  const cSand = new THREE.Color('#e2c997');
  const cWetBank = new THREE.Color('#5a4b38');
  const cMud = new THREE.Color('#5e513e');
  const rockMix = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const wx = cx + posAttr.getX(i);
    const wz = cz + posAttr.getZ(i);
    const y = heights[i];
    posAttr.setY(i, y);

    const hx = groundHeightAt(wx + 6, wz);
    const hxn = groundHeightAt(wx - 6, wz);
    const hz = groundHeightAt(wx, wz + 6);
    const hzn = groundHeightAt(wx, wz - 6);
    const slope = Math.hypot((hx - hxn) / 12, (hz - hzn) / 12);
    const avgNeigh = (hx + hxn + hz + hzn) * 0.25;
    const ao = THREE.MathUtils.clamp(1.0 - Math.max(0, avgNeigh - y) * 0.044, 0.66, 1.06);

    // Multi-scale organic meadow shading: emerald, sunlit meadow, warm golden patches & forest loam
    const n = fbm(wx * 0.011, wz * 0.011, 3);
    const n2 = fbm(wx * 0.035, wz * 0.035, 2);
    const n3 = fbm(wx * 0.0045 + 17, wz * 0.0045 - 11, 2);
    c.copy(cLush).lerp(cMeadow, THREE.MathUtils.clamp(n * 0.8 + n2 * 0.35, 0, 1));
    if (n3 > 0.52 && slope < 0.28) {
      c.lerp(cGoldenGrass, THREE.MathUtils.smoothstep(n3, 0.52, 0.82) * 0.48);
    }
    // Richer forest floor loam/moss on gentle slopes & elevated hillsides
    if (y > 38) {
      c.lerp(cMoss, THREE.MathUtils.smoothstep(y, 38, 92) * 0.48);
    }
    if (slope > 0.2 && slope < 0.55) {
      c.lerp(cLoam, THREE.MathUtils.smoothstep(slope, 0.2, 0.42) * n2 * 0.4);
    }

    // Riverbank wet darkened margin, warm river sand/pebbles & submerged bed
    if (wz > -465 && wz < 660 && Math.abs(wx) < 340) {
      const rx = getRiverCenterX(wz);
      const rw = getRiverWidth(wz);
      const rd = Math.abs(wx - rx);
      if (rd < rw + 18 && y < WATER_LEVEL + 7.2) {
        const bank = 1 - THREE.MathUtils.smoothstep(rd, rw * 0.64, rw + 18);
        if (y < WATER_LEVEL + 0.55) {
          c.lerp(cMud, bank * 0.92);
        } else if (y < WATER_LEVEL + 1.85) {
          c.lerp(cWetBank, bank * 0.82);
        } else {
          c.lerp(cSand, bank * 0.88);
        }
      }
    }

    // Mirror Lake & Emerald Pond wet shoreline rim + pale pebble beaches
    const mirrorD = Math.hypot(wx - MIRROR_LAKE_CENTER.x, wz - MIRROR_LAKE_CENTER.z);
    if (mirrorD < 86) {
      const shore = 1 - THREE.MathUtils.smoothstep(mirrorD, 56, 86);
      const rim =
        y < MIRROR_LAKE_LEVEL - 0.5
          ? cMud
          : y < MIRROR_LAKE_LEVEL + 1.15
          ? cWetBank
          : cSand;
      c.lerp(rim, shore * 0.78);
    }
    const pondD = Math.hypot(wx - EMERALD_POND_CENTER.x, wz - EMERALD_POND_CENTER.z);
    if (pondD < 58) {
      const shore = 1 - THREE.MathUtils.smoothstep(pondD, 35, 58);
      const rim =
        y < EMERALD_POND_LEVEL - 0.35
          ? cMud
          : y < EMERALD_POND_LEVEL + 1.05
          ? cWetBank
          : cSand;
      c.lerp(rim, shore * 0.78);
    }

    // Stratified cliff rock bands with dark crevices & mossy ledge caps
    if (slope > 0.32) {
      const strata = Math.sin(y * 0.52 + n * 4.2) * 0.5 + 0.5;
      rockMix.copy(cRockCrevice).lerp(cRockWarm, strata * 0.78 + n2 * 0.22);
      if (slope < 0.62 && n2 > 0.44) {
        rockMix.lerp(cMossLedge, (1 - THREE.MathUtils.smoothstep(slope, 0.32, 0.62)) * 0.65);
      }
      c.lerp(rockMix, THREE.MathUtils.smoothstep(slope, 0.32, 0.78));
    }

    // Distant mountain slate-green tint & cool rocky ridge crests
    const dist = Math.hypot(wx, wz);
    if (y > 95) {
      c.lerp(slope > 0.52 ? cSlate : cMoss, THREE.MathUtils.smoothstep(y, 95, 195) * 0.74);
    }
    if (y > 125 && slope > 0.38) {
      c.lerp(cAlpineRidge, THREE.MathUtils.smoothstep(y, 125, 225) * 0.42);
    }
    if (dist > 1050 && slope > 0.45) {
      c.lerp(cSlate, 0.56);
    }

    // Warm dirt trails with darker pebbled edge shoulders
    const pf = getPathFactor(wx, wz);
    if (pf > 0.01) {
      c.lerp(cPathEdge, THREE.MathUtils.smoothstep(pf, 0.01, 0.42) * 0.62);
      c.lerp(cPath, THREE.MathUtils.smoothstep(pf, 0.32, 0.92) * 0.92);
    }

    colors[i * 3] = c.r * ao;
    colors[i * 3 + 1] = c.g * ao;
    colors[i * 3 + 2] = c.b * ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, 0, cz);
  mesh.receiveShadow = true;
  mesh.frustumCulled = true;
  mesh.userData = { cx, cz, chunkSize, segs };
  return mesh;
}

const _scorchCoreColor = new THREE.Color('#1c1815');
const _scorchWallColor = new THREE.Color('#4a3525');
const _scorchRimColor = new THREE.Color('#786047');

/**
 * Sculpts a real 3D blast crater (concave pit + raised earth lip + charred vertex colors)
 * directly into only the overlapping terrain chunk meshes — fast enough for GT 610!
 */
export function deformTerrainCrater(
  world: WorldRefs,
  x: number,
  z: number,
  radius: number,
  depth: number,
  registerHeight = true
) {
  const crater = registerHeight
    ? registerTerrainCrater(x, z, radius, depth)
    : { x, z, radius: Math.max(2.5, Math.min(34, radius)), depth: Math.max(0.4, Math.min(9.5, depth)) };

  const outerR = crater.radius * 1.25;
  const chunks = world.terrainChunks;

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx];
    const meta = chunk.userData as {
      cx: number;
      cz: number;
      chunkSize: number;
      segs: number;
      origY?: Float32Array;
      origCol?: Float32Array;
      deformed?: boolean;
    } | undefined;
    if (!meta) continue;
    const half = meta.chunkSize * 0.5;
    if (
      crater.x + outerR < meta.cx - half ||
      crater.x - outerR > meta.cx + half ||
      crater.z + outerR < meta.cz - half ||
      crater.z - outerR > meta.cz + half
    ) {
      continue;
    }

    const geo = chunk.geometry as THREE.BufferGeometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colAttr = geo.attributes.color as THREE.BufferAttribute;
    if (!meta.origY) {
      meta.origY = new Float32Array(posAttr.count);
      for (let i = 0; i < posAttr.count; i++) meta.origY[i] = posAttr.getY(i);
    }
    if (!meta.origCol) {
      meta.origCol = new Float32Array(colAttr.array as Float32Array);
    }
    const segs = meta.segs;
    const stride = segs + 1;
    const step = meta.chunkSize / segs;

    const minIx = Math.max(0, Math.floor(((crater.x - outerR) - (meta.cx - half)) / step));
    const maxIx = Math.min(segs, Math.ceil(((crater.x + outerR) - (meta.cx - half)) / step));
    const minIz = Math.max(0, Math.floor(((crater.z - outerR) - (meta.cz - half)) / step));
    const maxIz = Math.min(segs, Math.ceil(((crater.z + outerR) - (meta.cz - half)) / step));

    let dirty = false;
    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const vi = iz * stride + ix;
        const wx = meta.cx + posAttr.getX(vi);
        const wz = meta.cz + posAttr.getZ(vi);
        const r = Math.hypot(wx - crater.x, wz - crater.z) / crater.radius;
        if (r > 1.18) continue;

        let dy = 0;
        let cr = colAttr.getX(vi);
        let cg = colAttr.getY(vi);
        let cb = colAttr.getZ(vi);

        if (r < 0.72) {
          const k = 1 - (r / 0.72) * (r / 0.72);
          dy = -crater.depth * k;
          const scorch = THREE.MathUtils.clamp(0.42 + k * 0.52, 0, 0.9);
          cr = THREE.MathUtils.lerp(cr, _scorchCoreColor.r, scorch);
          cg = THREE.MathUtils.lerp(cg, _scorchCoreColor.g, scorch);
          cb = THREE.MathUtils.lerp(cb, _scorchCoreColor.b, scorch);
        } else if (r < 1.12) {
          const rimT = (r - 0.72) / 0.4;
          const wave = Math.sin(rimT * Math.PI);
          dy = crater.depth * 0.24 * wave;
          const mixCol = rimT < 0.45 ? _scorchWallColor : _scorchRimColor;
          const scorch = wave * 0.72;
          cr = THREE.MathUtils.lerp(cr, mixCol.r, scorch);
          cg = THREE.MathUtils.lerp(cg, mixCol.g, scorch);
          cb = THREE.MathUtils.lerp(cb, mixCol.b, scorch);
        }

        if (dy !== 0) {
          posAttr.setY(vi, posAttr.getY(vi) + dy);
          colAttr.setXYZ(vi, cr, cg, cb);
          dirty = true;
        }
      }
    }

    if (dirty) {
      meta.deformed = true;
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      geo.computeVertexNormals();
    }
  }
}

export function restoreTerrainChunks(world: WorldRefs) {
  for (let i = 0; i < world.terrainChunks.length; i++) {
    const chunk = world.terrainChunks[i];
    const meta = chunk.userData as { origY?: Float32Array; origCol?: Float32Array; deformed?: boolean } | undefined;
    if (!meta || !meta.deformed) continue;
    const geo = chunk.geometry as THREE.BufferGeometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colAttr = geo.attributes.color as THREE.BufferAttribute;
    if (meta.origY && meta.origY.length === posAttr.count) {
      for (let v = 0; v < posAttr.count; v++) posAttr.setY(v, meta.origY[v]);
      posAttr.needsUpdate = true;
    }
    if (meta.origCol && meta.origCol.length === colAttr.array.length) {
      (colAttr.array as Float32Array).set(meta.origCol);
      colAttr.needsUpdate = true;
    }
    geo.computeVertexNormals();
    meta.deformed = false;
  }
}

export function buildOpenWorld(scene: THREE.Scene, tex: ProceduralTextures, vegetationDensity = 0.9): WorldRefs {
  const cameraColliders: THREE.Box3[] = [];

  // === 1. VIBRANT ANIME SKY DOME WITH MIE SUN SCATTERING ===
  const skyUniforms = {
    uTopColor: { value: new THREE.Color('#1e88f5') },
    uHorizonColor: { value: new THREE.Color('#cceeff') },
    uBottomColor: { value: new THREE.Color('#99d1f5') },
    uSunDir: { value: new THREE.Vector3(-0.36, 0.54, -0.76).normalize() },
    uSunColor: { value: new THREE.Color('#fff9dc') },
  };
  const skyGeo = new THREE.SphereGeometry(3800, 32, 22);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 sky = h >= 0.0
          ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.48))
          : mix(uHorizonColor, uBottomColor, clamp(-h * 3.5, 0.0, 1.0));
        float band = exp(-abs(h) * 8.0);
        sky = mix(sky, uHorizonColor * 1.05, band * 0.42);
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        sky += uSunColor * pow(sunAmt, 10.0) * 0.22;
        sky += uSunColor * pow(sunAmt, 120.0) * 0.68;
        sky += uSunColor * pow(sunAmt, 640.0) * 1.05;
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(58, 14, 14),
    new THREE.MeshBasicMaterial({ color: 0xfffbeb, fog: false })
  );
  sunDisc.position.copy(skyUniforms.uSunDir.value).multiplyScalar(3050);
  scene.add(sunDisc);

  // Layered drifting puffy cumulus clouds
  const cloudSprites: THREE.Sprite[] = [];
  for (let i = 0; i < 64; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex.cloudPuff,
      transparent: true,
      opacity: 0.72 + Math.random() * 0.22,
      depthWrite: false,
      fog: true,
    });
    const sp = new THREE.Sprite(mat);
    const angle = (i / 64) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const rad = 320 + Math.random() * 1750;
    sp.position.set(Math.cos(angle) * rad, 300 + Math.random() * 310, Math.sin(angle) * rad);
    const s = 210 + Math.random() * 290;
    sp.scale.set(s * 2.15, s * 0.86, 1);
    scene.add(sp);
    cloudSprites.push(sp);
  }

  // === 2. 4x4 FRUSTUM-CULLED CHUNKED LOD TERRAIN (3200m x 3200m) ===
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.12,
    map: tex.grassMap,
    normalMap: tex.grassNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
  });
  const gridN = 4;
  const chunkSize = WORLD_SIZE / gridN; // 800m per chunk
  const halfWorld = WORLD_SIZE / 2;
  const terrainChunks: THREE.Mesh[] = [];

  for (let gz = 0; gz < gridN; gz++) {
    for (let gx = 0; gx < gridN; gx++) {
      const isCenter = (gx === 1 || gx === 2) && (gz === 1 || gz === 2);
      const segs = isCenter ? 88 : 44;
      const cx = -halfWorld + (gx + 0.5) * chunkSize;
      const cz = -halfWorld + (gz + 0.5) * chunkSize;
      const chunk = buildTerrainChunk(
        cx,
        cz,
        chunkSize,
        segs,
        isCenter && gx === 1,
        isCenter && gx === 2,
        isCenter && gz === 1,
        isCenter && gz === 2,
        terrainMat
      );
      scene.add(chunk);
      terrainChunks.push(chunk);
    }
  }

  // === 3. TURQUOISE RIVER, MIRROR LAKE, EMERALD POND & CLIFFSIDE WATERFALL ===
  const riverMat = new THREE.MeshStandardMaterial({
    color: 0x28b6e6,
    roughness: 0.18,
    metalness: 0.12,
    envMapIntensity: 0.35,
    normalMap: tex.waterNormal,
    normalScale: new THREE.Vector2(0.62, 0.62),
    transparent: true,
    opacity: 0.88,
  });
  const riverGeo = new THREE.PlaneGeometry(580, 1180, 1, 1);
  riverGeo.rotateX(-Math.PI / 2);
  const river = new THREE.Mesh(riverGeo, riverMat);
  river.position.set(-48, WATER_LEVEL, 80);
  river.receiveShadow = true;
  scene.add(river);

  const mirrorLake = new THREE.Mesh(new THREE.CircleGeometry(74, 36), riverMat);
  mirrorLake.rotation.x = -Math.PI / 2;
  mirrorLake.position.set(MIRROR_LAKE_CENTER.x, MIRROR_LAKE_LEVEL, MIRROR_LAKE_CENTER.z);
  mirrorLake.receiveShadow = true;
  scene.add(mirrorLake);

  const emeraldPond = new THREE.Mesh(new THREE.CircleGeometry(46, 30), riverMat);
  emeraldPond.rotation.x = -Math.PI / 2;
  emeraldPond.position.set(EMERALD_POND_CENTER.x, EMERALD_POND_LEVEL, EMERALD_POND_CENTER.z);
  emeraldPond.receiveShadow = true;
  scene.add(emeraldPond);

  const waterfallTex = new THREE.MeshBasicMaterial({
    color: 0xade8ff,
    transparent: true,
    opacity: 0.68,
    side: THREE.DoubleSide,
  });
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0xeaf8ff,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const shoreFoamMat = new THREE.MeshBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Crisp subtle shoreline ripple foam rings for natural water-to-land contact
  const mirrorShoreFoam = new THREE.Mesh(new THREE.RingGeometry(64, 73.5, 42), shoreFoamMat);
  mirrorShoreFoam.rotation.x = -Math.PI / 2;
  mirrorShoreFoam.position.set(MIRROR_LAKE_CENTER.x, MIRROR_LAKE_LEVEL + 0.08, MIRROR_LAKE_CENTER.z);
  scene.add(mirrorShoreFoam);

  const pondShoreFoam = new THREE.Mesh(new THREE.RingGeometry(39, 45.8, 36), shoreFoamMat);
  pondShoreFoam.rotation.x = -Math.PI / 2;
  pondShoreFoam.position.set(EMERALD_POND_CENTER.x, EMERALD_POND_LEVEL + 0.08, EMERALD_POND_CENTER.z);
  scene.add(pondShoreFoam);

  // Dramatic cascading mossy cliffside waterfall pouring into Mirror Lake
  const wfGroup = new THREE.Group();
  const wfSheet = new THREE.Mesh(new THREE.PlaneGeometry(24, 52), waterfallTex);
  wfSheet.position.set(0, MIRROR_LAKE_LEVEL + 25, MIRROR_LAKE_CENTER.z - 64);
  wfGroup.add(wfSheet);
  const wfSide = new THREE.Mesh(new THREE.PlaneGeometry(11, 44), waterfallTex);
  wfSide.position.set(-22, MIRROR_LAKE_LEVEL + 21, MIRROR_LAKE_CENTER.z - 60);
  wfSide.rotation.y = 0.25;
  wfGroup.add(wfSide);
  const wfFoam = new THREE.Mesh(new THREE.CircleGeometry(18, 22), foamMat);
  wfFoam.rotation.x = -Math.PI / 2;
  wfFoam.position.set(-3, MIRROR_LAKE_LEVEL + 0.16, MIRROR_LAKE_CENTER.z - 54);
  wfGroup.add(wfFoam);
  const wfRipple = new THREE.Mesh(new THREE.RingGeometry(20, 29, 28), shoreFoamMat);
  wfRipple.rotation.x = -Math.PI / 2;
  wfRipple.position.set(-3, MIRROR_LAKE_LEVEL + 0.12, MIRROR_LAKE_CENTER.z - 54);
  wfGroup.add(wfRipple);
  scene.add(wfGroup);

  // === 4. MASSIVE ROUNDED MOSSY ROCK MESAS & NATURAL STONE ARCHES ===
  const archMat = new THREE.MeshLambertMaterial({
    color: 0x828c7f,
    map: tex.rockMap,
  });
  const mossCapMat = new THREE.MeshLambertMaterial({
    color: 0x4cb93c,
    map: tex.grassMap,
  });

  // Deterministic organic rock displacement (replaces primitive cylinder/box shapes!)
  const displaceRockGeo = (geo: THREE.BufferGeometry, seed: number, amp = 0.22, strataAmp = 0.08) => {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n = fbm(vx * 0.09 + seed, vz * 0.09 - seed * 0.7, 3) - 0.5;
      const strata = Math.sin(vy * 0.42 + n * 3.1 + seed) * strataAmp;
      const factor = 1 + n * amp + strata;
      pos.setXYZ(i, vx * factor, vy, vz * factor);
    }
    geo.computeVertexNormals();
  };

  const buildMossyMesa = (mx: number, mz: number, radX: number, radZ: number, height: number, ry = 0) => {
    const g = new THREE.Group();
    const seed = mx * 0.017 + mz * 0.031;
    const my = groundHeightAt(mx, mz) - 4.5;

    // Multi-tiered craggy rock spire (base buttress + sculpted cliff column)
    const baseGeo = new THREE.CylinderGeometry(radX * 0.86, radX * 1.24, height, 14, 6);
    displaceRockGeo(baseGeo, seed, 0.34, 0.09);
    const base = new THREE.Mesh(baseGeo, archMat);
    base.scale.set(1, 1, radZ / radX);
    base.position.y = height * 0.5;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    // Side rock buttress shoulder for asymmetric natural silhouette
    const spurGeo = new THREE.DodecahedronGeometry(radX * 0.62, 1);
    displaceRockGeo(spurGeo, seed + 4.3, 0.28, 0.06);
    const spur = new THREE.Mesh(spurGeo, archMat);
    spur.scale.set(1.1, height * 0.025, 0.9);
    spur.position.set(radX * 0.58, height * 0.24, radZ * 0.32);
    spur.receiveShadow = true;
    g.add(spur);

    // Irregular mossy crown hugging the cliff plateau
    const capGeo = new THREE.SphereGeometry(radX * 0.92, 14, 7, 0, Math.PI * 2, 0, Math.PI * 0.5);
    displaceRockGeo(capGeo, seed + 9.1, 0.22, 0.04);
    const cap = new THREE.Mesh(capGeo, mossCapMat);
    cap.scale.set(1, 0.32, radZ / radX);
    cap.position.y = height - 1.4;
    cap.receiveShadow = true;
    g.add(cap);

    g.position.set(mx, my, mz);
    g.rotation.y = ry;
    scene.add(g);
    cameraColliders.push(new THREE.Box3().setFromObject(base));
  };

  // Sculpted mossy rock formations framing valleys & waterfall
  buildMossyMesa(-185, -185, 22, 16, 36, 0.4);
  buildMossyMesa(-265, -24, 18, 22, 28, -0.2);
  buildMossyMesa(195, -165, 26, 20, 42, 0.8);
  buildMossyMesa(-58, MIRROR_LAKE_CENTER.z - 68, 28, 22, 58, 0.15);
  buildMossyMesa(62, MIRROR_LAKE_CENTER.z - 64, 30, 24, 56, -0.3);
  buildMossyMesa(-320, 250, 28, 22, 44, 0.5);
  buildMossyMesa(340, 210, 32, 24, 48, -0.4);
  buildMossyMesa(-540, 120, 36, 26, 54, 0.3);
  buildMossyMesa(560, -185, 34, 26, 52, -0.6);

  // Curved natural sculpted stone arches spanning the winding river
  const buildStoneArch = (ax: number, az: number, scale = 1, ry = 0) => {
    const g = new THREE.Group();
    const seed = ax * 0.023 + az * 0.019;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-24 * scale, -2 * scale, 0),
      new THREE.Vector3(-20 * scale, 22 * scale, 0.8 * scale),
      new THREE.Vector3(-8 * scale, 35 * scale, -0.6 * scale),
      new THREE.Vector3(8 * scale, 36 * scale, 0.5 * scale),
      new THREE.Vector3(20 * scale, 22 * scale, -0.7 * scale),
      new THREE.Vector3(24 * scale, -2 * scale, 0),
    ]);
    const archGeo = new THREE.TubeGeometry(curve, 22, 6.2 * scale, 10, false);
    displaceRockGeo(archGeo, seed, 0.28, 0.07);
    const archMesh = new THREE.Mesh(archGeo, archMat);
    archMesh.castShadow = true;
    archMesh.receiveShadow = true;
    g.add(archMesh);

    // Wide rooted rock footings on both riverbanks
    for (const side of [-1, 1]) {
      const footGeo = new THREE.DodecahedronGeometry(9.2 * scale, 1);
      displaceRockGeo(footGeo, seed + side * 3.7, 0.26, 0.05);
      const foot = new THREE.Mesh(footGeo, archMat);
      foot.scale.set(1.15, 1.35, 1.0);
      foot.position.set(side * 23 * scale, 4.5 * scale, 0);
      foot.receiveShadow = true;
      g.add(foot);
    }

    // Lush mossy crown draping along top of arch
    const mossCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-12 * scale, 37.8 * scale, -0.3 * scale),
      new THREE.Vector3(0, 41.2 * scale, 0.2 * scale),
      new THREE.Vector3(12 * scale, 38.2 * scale, 0.3 * scale),
    ]);
    const mossGeo = new THREE.TubeGeometry(mossCurve, 10, 3.4 * scale, 7, false);
    displaceRockGeo(mossGeo, seed + 12.1, 0.2, 0.03);
    const mossTop = new THREE.Mesh(mossGeo, mossCapMat);
    mossTop.scale.y = 0.55;
    mossTop.position.y = 18 * scale;
    mossTop.receiveShadow = true;
    g.add(mossTop);

    const ay = groundHeightAt(ax, az) - 3;
    g.position.set(ax, ay, az);
    g.rotation.y = ry;
    scene.add(g);
    cameraColliders.push(new THREE.Box3().setFromObject(archMesh));
  };
  buildStoneArch(-118, -38, 1.25, 0.35);
  buildStoneArch(-74, -148, 1.45, 0.12);
  buildStoneArch(-145, 58, 1.05, 0.78);

  // Hidden forest cave archway sculpted with displaced cliff rock & mossy crown
  const caveGroup = new THREE.Group();
  const caveX = 36;
  const caveZ = MIRROR_LAKE_CENTER.z - 52;
  const caveY = groundHeightAt(caveX, caveZ) - 1.5;
  const caveCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-12.5, -1.0, 0),
    new THREE.Vector3(-11.0, 9.5, 0.6),
    new THREE.Vector3(-4.2, 15.2, -0.4),
    new THREE.Vector3(4.2, 15.4, 0.5),
    new THREE.Vector3(11.2, 9.2, -0.3),
    new THREE.Vector3(12.5, -1.0, 0),
  ]);
  const caveArchGeo = new THREE.TubeGeometry(caveCurve, 18, 4.1, 8, false);
  displaceRockGeo(caveArchGeo, 74.2, 0.34, 0.08);
  const caveArch = new THREE.Mesh(caveArchGeo, archMat);
  caveArch.castShadow = true;
  caveArch.receiveShadow = true;
  caveGroup.add(caveArch);

  const caveMossGeo = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-7.5, 17.5, 0.2),
      new THREE.Vector3(0, 19.2, 0),
      new THREE.Vector3(7.5, 17.2, -0.2),
    ]),
    10,
    2.8,
    7,
    false
  );
  displaceRockGeo(caveMossGeo, 89.5, 0.24, 0.04);
  const caveMoss = new THREE.Mesh(caveMossGeo, mossCapMat);
  caveMoss.scale.y = 0.48;
  caveGroup.add(caveMoss);

  const caveBackGeo = new THREE.DodecahedronGeometry(11.2, 1);
  displaceRockGeo(caveBackGeo, 93.1, 0.2, 0.05);
  const caveBack = new THREE.Mesh(caveBackGeo, archMat);
  caveBack.scale.set(1.22, 1.05, 0.55);
  caveBack.position.set(0, 6.2, -6.2);
  caveGroup.add(caveBack);

  const caveInterior = new THREE.Mesh(
    new THREE.CircleGeometry(9.4, 14),
    new THREE.MeshBasicMaterial({ color: 0x0b1210 })
  );
  caveInterior.position.set(0, 5.2, -1.8);
  caveGroup.add(caveInterior);
  caveGroup.position.set(caveX, caveY, caveZ);
  caveGroup.rotation.y = -0.35;
  scene.add(caveGroup);

  // === 5. SCENIC VALLEY LANDMARKS: HILLSIDE WINDMILL, TRAINING DOJO & WOODEN BRIDGE ===
  const woodMat = new THREE.MeshLambertMaterial({ map: tex.woodPlank, color: 0xd4b28a });
  const roofMat = new THREE.MeshLambertMaterial({ color: 0xb6422c });
  const plasterMat = new THREE.MeshLambertMaterial({ color: 0xf1ebde });
  const stoneMat = new THREE.MeshLambertMaterial({ map: tex.rockMap, color: 0x9aa294 });

  const vmX = VILLAGE_CENTER.x + 12;
  const vmZ = VILLAGE_CENTER.z - 18;
  const windmill = new THREE.Group();
  windmill.position.set(vmX, groundHeightAt(vmX, vmZ), vmZ);
  const vmBase = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.8, 6.5, 12), stoneMat);
  vmBase.position.y = 3.25;
  vmBase.castShadow = true;
  vmBase.receiveShadow = true;
  windmill.add(vmBase);
  const vmTower = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.6, 17, 12), plasterMat);
  vmTower.position.y = 14.5;
  vmTower.castShadow = true;
  vmTower.receiveShadow = true;
  windmill.add(vmTower);
  const vmCap = new THREE.Mesh(new THREE.ConeGeometry(3.4, 5.0, 12), roofMat);
  vmCap.position.y = 25.0;
  vmCap.castShadow = true;
  windmill.add(vmCap);

  const windmillBlades = new THREE.Group();
  windmillBlades.position.set(0, 21.0, 3.6);
  const sailMat = new THREE.MeshLambertMaterial({ color: 0xf5efe2, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Group();
    blade.rotation.z = (i * Math.PI) / 2;
    const spar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 12.2, 0.26), woodMat);
    spar.position.y = 6.1;
    blade.add(spar);
    const sail = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 9.6), sailMat);
    sail.position.set(1.25, 6.8, 0.14);
    blade.add(sail);
    windmillBlades.add(blade);
  }
  windmill.add(windmillBlades);
  scene.add(windmill);
  cameraColliders.push(new THREE.Box3().setFromObject(vmTower));

  // Training Dojo Stone Plaza
  const dojoY = groundHeightAt(DOJO_CENTER.x, DOJO_CENTER.z);
  const dojoRing = new THREE.Mesh(new THREE.CylinderGeometry(16, 17.2, 0.8, 28), plasterMat);
  dojoRing.position.set(DOJO_CENTER.x, dojoY + 0.2, DOJO_CENTER.z);
  dojoRing.receiveShadow = true;
  scene.add(dojoRing);
  const dojoBorder = new THREE.Mesh(
    new THREE.TorusGeometry(15.8, 0.38, 8, 36),
    new THREE.MeshLambertMaterial({ color: 0xb93c18 })
  );
  dojoBorder.rotation.x = Math.PI / 2;
  dojoBorder.position.set(DOJO_CENTER.x, dojoY + 0.56, DOJO_CENTER.z);
  scene.add(dojoBorder);

  // Wide Wooden Bridge over River with stone riverbank abutments
  const bridgeX = getRiverCenterX(BRIDGE_Z);
  const bridgeLen = getRiverWidth(BRIDGE_Z) * 2 + 26;
  const bridge = new THREE.Group();
  bridge.position.set(bridgeX, WATER_LEVEL + 4.2, BRIDGE_Z);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(bridgeLen, 0.9, 8.5), woodMat);
  deck.castShadow = true;
  deck.receiveShadow = true;
  bridge.add(deck);
  for (const side of [-1, 1]) {
    const abutmentGeo = new THREE.DodecahedronGeometry(5.6, 1);
    displaceRockGeo(abutmentGeo, 14.2 + side * 6.5, 0.22, 0.06);
    const abutment = new THREE.Mesh(abutmentGeo, stoneMat);
    abutment.scale.set(0.95, 0.85, 1.3);
    abutment.position.set(side * (bridgeLen * 0.48), -2.2, 0);
    bridge.add(abutment);
  }
  for (const side of [-3.9, 3.9]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(bridgeLen, 0.32, 0.32), woodMat);
    rail.position.set(0, 1.65, side);
    bridge.add(rail);
    for (let px = -bridgeLen * 0.45; px <= bridgeLen * 0.45; px += 9) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.1, 0.42), woodMat);
      post.position.set(px, 0.85, side);
      bridge.add(post);
    }
  }
  scene.add(bridge);

  // Warm lantern accents framing the Dojo & Bridge
  const villageDetails = new THREE.Group();
  const lanternGlowMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
  const addLanternPost = (lx: number, lz: number) => {
    const g = new THREE.Group();
    g.position.set(lx, groundHeightAt(lx, lz), lz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 3.8, 6), woodMat);
    pole.position.y = 1.9;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.12), woodMat);
    arm.position.set(0.35, 3.6, 0);
    g.add(arm);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.34), lanternGlowMat);
    lamp.position.set(0.7, 3.28, 0);
    g.add(lamp);
    villageDetails.add(g);
  };
  const lanternCoords: Array<[number, number]> = [
    [DOJO_CENTER.x - 16, DOJO_CENTER.z - 6],
    [DOJO_CENTER.x + 16, DOJO_CENTER.z - 6],
    [DOJO_CENTER.x - 12, DOJO_CENTER.z + 14],
    [DOJO_CENTER.x + 12, DOJO_CENTER.z + 14],
    [bridgeX + getRiverWidth(BRIDGE_Z) + 12, BRIDGE_Z + 5.2],
    [bridgeX - getRiverWidth(BRIDGE_Z) - 12, BRIDGE_Z + 5.2],
    [bridgeX + getRiverWidth(BRIDGE_Z) + 12, BRIDGE_Z - 5.2],
    [bridgeX - getRiverWidth(BRIDGE_Z) - 12, BRIDGE_Z - 5.2],
  ];
  for (const [lx, lz] of lanternCoords) addLanternPost(lx, lz);
  scene.add(villageDetails);

  // === 6. ANCIENT MOSSY STONE RUINS GLADE (at RUINS_CENTER -460, -60) ===
  const ruinsGroup = new THREE.Group();
  const ruinsY = groundHeightAt(RUINS_CENTER.x, RUINS_CENTER.z);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ox = RUINS_CENTER.x + Math.cos(a) * 38;
    const oz = RUINS_CENTER.z + Math.sin(a) * 38;
    const ph = 12 + (i % 3) * 8;
    const pillarGeo = new THREE.CylinderGeometry(1.75, 2.85, ph, 9, 4);
    displaceRockGeo(pillarGeo, 120 + i * 7.3, 0.28, 0.08);
    const pillar = new THREE.Mesh(pillarGeo, archMat);
    pillar.position.set(ox, groundHeightAt(ox, oz) + ph * 0.44, oz);
    pillar.rotation.set((i % 2 === 0 ? 1 : -1) * 0.06, a, (i % 3 === 0 ? 1 : -1) * 0.05);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    ruinsGroup.add(pillar);
    cameraColliders.push(new THREE.Box3().setFromObject(pillar));

    if (i % 2 === 0) {
      const capGeo = new THREE.DodecahedronGeometry(2.3, 1);
      displaceRockGeo(capGeo, 200 + i * 5.1, 0.24, 0.04);
      const mossCap = new THREE.Mesh(capGeo, mossCapMat);
      mossCap.scale.set(1.18, 0.38, 1.12);
      mossCap.position.set(ox, groundHeightAt(ox, oz) + ph * 0.89, oz);
      ruinsGroup.add(mossCap);
    }
  }
  const altarGeo = new THREE.CylinderGeometry(6.5, 7.8, 1.8, 12, 2);
  displaceRockGeo(altarGeo, 311.4, 0.14, 0.05);
  const ruinAltar = new THREE.Mesh(altarGeo, stoneMat);
  ruinAltar.position.set(RUINS_CENTER.x, ruinsY + 0.55, RUINS_CENTER.z);
  ruinAltar.receiveShadow = true;
  ruinsGroup.add(ruinAltar);
  scene.add(ruinsGroup);

  // Subtle weathered shrine arch overlooking Mirror Lake shoreline
  const shrineArch = new THREE.Group();
  const sX = 0;
  const sZ = MIRROR_LAKE_CENTER.z + 76;
  const sY = groundHeightAt(sX, sZ);
  for (const side of [-1, 1]) {
    const pGeo = new THREE.CylinderGeometry(0.95, 1.45, 16.4, 9, 5);
    displaceRockGeo(pGeo, 31.4 + side * 4.2, 0.22, 0.06);
    const pillar = new THREE.Mesh(pGeo, stoneMat);
    pillar.position.set(side * 7.8, sY + 7.6, sZ);
    shrineArch.add(pillar);

    const baseGeo = new THREE.DodecahedronGeometry(2.2, 1);
    displaceRockGeo(baseGeo, 42.1 + side * 2.9, 0.28, 0.05);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.scale.set(1.25, 0.65, 1.15);
    base.position.set(side * 7.9, sY + 0.55, sZ);
    shrineArch.add(base);
  }
  const shrineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-11.4, 0.7, 0),
    new THREE.Vector3(-5.8, -0.3, 0),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(5.8, -0.3, 0),
    new THREE.Vector3(11.4, 0.7, 0),
  ]);
  const shrineBeamGeo = new THREE.TubeGeometry(shrineCurve, 18, 1.45, 8, false);
  displaceRockGeo(shrineBeamGeo, 55.8, 0.16, 0.04);
  const shrineBeam = new THREE.Mesh(shrineBeamGeo, archMat);
  shrineBeam.scale.set(1, 0.85, 1.12);
  shrineBeam.position.set(0, sY + 15.4, sZ);
  shrineArch.add(shrineBeam);

  const shrineMossGeo = new THREE.TubeGeometry(shrineCurve, 14, 1.15, 7, false);
  displaceRockGeo(shrineMossGeo, 68.3, 0.18, 0.03);
  const shrineMoss = new THREE.Mesh(shrineMossGeo, mossCapMat);
  shrineMoss.scale.set(0.96, 0.42, 1.04);
  shrineMoss.position.set(0, sY + 16.45, sZ);
  shrineArch.add(shrineMoss);
  scene.add(shrineArch);

  // === 7. MULTI-SPECIES FORESTS, 3D GRASS, WILDFLOWERS & BUSHES ===
  const forest = buildDetailedForests(scene, tex, vegetationDensity);

  // === 8. MOSSY GRANITE BOULDERS (Instanced, natural shading) ===
  const rockCount = 620;
  const rockGeo = new THREE.DodecahedronGeometry(3.2, 1);
  const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    const vx = rPos.getX(i);
    const vy = rPos.getY(i);
    const vz = rPos.getZ(i);
    const disp = 0.78 + 0.36 * Math.sin(vx * 1.4 + vz * 1.1) * Math.cos(vy * 1.7);
    rPos.setXYZ(i, vx * disp, vy * disp * 0.72, vz * disp);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: tex.rockMap,
  });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const solidCylinders: SolidCylinderCollider[] = [];
  let rPlaced = 0;
  for (let i = 0; i < rockCount * 2 && rPlaced < rockCount; i++) {
    const x = (Math.random() - 0.5) * 1950;
    const z = (Math.random() - 0.5) * 1950;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 52) continue;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 62) continue;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 42) continue;
    if (getPathFactor(x, z) > 0.38) continue;
    const y = groundHeightAt(x, z);
    const sc = 0.55 + Math.random() * 2.9;
    dummy.position.set(x, y + sc * 0.35, z);
    dummy.rotation.set(Math.random() * 0.6, Math.random() * Math.PI * 2, Math.random() * 0.6);
    dummy.scale.set(sc * (0.9 + Math.random() * 0.5), sc * (0.55 + Math.random() * 0.45), sc);
    dummy.updateMatrix();
    rocks.setMatrixAt(rPlaced, dummy.matrix);
    col.set('#848d80').lerp(new THREE.Color('#4c8244'), Math.random() * 0.55);
    rocks.setColorAt(rPlaced, col);
    if (sc >= 1.15) {
      solidCylinders.push({ x, y: y - 1, z, r: sc * 2.55, h: sc * 3.1 + 1.5, enabled: true, tag: 'rock' });
    }
    rPlaced++;
  }
  rocks.count = rPlaced;
  rocks.computeBoundingSphere();
  scene.add(rocks);

  // Floating lily pads on Emerald Pond & Mirror Lake margins
  const lilyGeo = new THREE.CircleGeometry(0.95, 10, 0.25, Math.PI * 1.85);
  lilyGeo.rotateX(-Math.PI / 2);
  const lilyMat = new THREE.MeshLambertMaterial({ color: 0x38943a, side: THREE.DoubleSide });
  const lilyCount = 64;
  const lilies = new THREE.InstancedMesh(lilyGeo, lilyMat, lilyCount);
  let liPlaced = 0;
  for (let i = 0; i < lilyCount; i++) {
    const isPond = i < 36;
    const cx = isPond ? EMERALD_POND_CENTER.x : MIRROR_LAKE_CENTER.x;
    const cz = isPond ? EMERALD_POND_CENTER.z : MIRROR_LAKE_CENTER.z;
    const wy = isPond ? EMERALD_POND_LEVEL : MIRROR_LAKE_LEVEL;
    const maxR = isPond ? 34 : 56;
    const a = Math.random() * Math.PI * 2;
    const r = (isPond ? 10 : 28) + Math.random() * (maxR - (isPond ? 10 : 28));
    const s = 0.65 + Math.random() * 0.95;
    dummy.position.set(cx + Math.cos(a) * r, wy + 0.06, cz + Math.sin(a) * r);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    lilies.setMatrixAt(liPlaced++, dummy.matrix);
  }
  lilies.count = liPlaced;
  lilies.computeBoundingSphere();
  scene.add(lilies);

  // Shoreline reeds/cattails along riverbanks, Mirror Lake & Emerald Pond
  const reedGeo = new THREE.ConeGeometry(0.14, 2.2, 4);
  reedGeo.translate(0, 1.0, 0);
  const reedMat = new THREE.MeshLambertMaterial({ color: 0x3a8430 });
  const reedCount = 280;
  const reeds = new THREE.InstancedMesh(reedGeo, reedMat, reedCount);
  let rdPlaced = 0;
  for (let i = 0; i < reedCount; i++) {
    let rx = 0;
    let rz = 0;
    if (i < 160) {
      rz = -420 + Math.random() * 920;
      const side = Math.random() > 0.5 ? 1 : -1;
      rx = getRiverCenterX(rz) + side * (getRiverWidth(rz) * 0.85 + Math.random() * 6.0);
    } else if (i < 220) {
      const a = Math.random() * Math.PI * 2;
      const r = 42 + Math.random() * 7;
      rx = EMERALD_POND_CENTER.x + Math.cos(a) * r;
      rz = EMERALD_POND_CENTER.z + Math.sin(a) * r;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = 64 + Math.random() * 8;
      rx = MIRROR_LAKE_CENTER.x + Math.cos(a) * r;
      rz = MIRROR_LAKE_CENTER.z + Math.sin(a) * r;
    }
    const ry = groundHeightAt(rx, rz);
    const s = 0.72 + Math.random() * 0.85;
    dummy.position.set(rx, ry - 0.12, rz);
    dummy.rotation.set((Math.random() - 0.5) * 0.18, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.18);
    dummy.scale.set(s, s * (0.85 + Math.random() * 0.55), s);
    dummy.updateMatrix();
    reeds.setMatrixAt(rdPlaced++, dummy.matrix);
  }
  reeds.count = rdPlaced;
  reeds.computeBoundingSphere();
  scene.add(reeds);

  // === 9. PROGRESSIVE DESTRUCTIBLE WORLD (Boulders, Mountain Cliff Sections, Trees, Ruin Props) ===
  const destructibles: DestructibleProp[] = [];
  const dGeo = new THREE.DodecahedronGeometry(3.1, 1);
  displaceRockGeo(dGeo, 405.2, 0.28, 0.06);
  const rubbleGeo = new THREE.DodecahedronGeometry(1.15, 0);
  const rubbleMat = new THREE.MeshLambertMaterial({ color: 0x676f65, map: tex.rockMap });

  const makeRubbleCluster = (x: number, groundY: number, z: number, spread: number, count: number) => {
    const g = new THREE.Group();
    g.position.set(x, groundY, z);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + i * 0.7;
      const r = (0.25 + (i % 3) * 0.32) * spread;
      const s = 0.65 + (i % 4) * 0.35;
      const m = new THREE.Mesh(rubbleGeo, rubbleMat);
      m.position.set(Math.cos(a) * r, s * 0.32, Math.sin(a) * r);
      m.rotation.set(i * 0.8, a, i * 0.5);
      m.scale.set(s * 1.25, s * 0.55, s);
      g.add(m);
    }
    g.visible = false;
    scene.add(g);
    return g;
  };

  // 9a. 10 Destructible mossy boulders
  const dPositions = [
    [-26, -32], [18, -56], [-48, -74], [34, -88],
    [RUINS_CENTER.x + 38, RUINS_CENTER.z + 15], [RUINS_CENTER.x - 28, RUINS_CENTER.z - 26],
    [OAK_RIDGE_CENTER.x - 35, OAK_RIDGE_CENTER.z + 14], [OAK_RIDGE_CENTER.x + 28, OAK_RIDGE_CENTER.z - 34],
    [-32, MIRROR_LAKE_CENTER.z + 92], [HIGHLAND_CENTER.x + 32, HIGHLAND_CENTER.z - 22],
  ];
  dPositions.forEach(([dx, dz], idx) => {
    const bodyMat = new THREE.MeshLambertMaterial({
      color: 0x869082,
      map: tex.rockMap,
      emissive: 0x16a34a,
      emissiveIntensity: 0.1,
    });
    const mesh = new THREE.Mesh(dGeo, bodyMat);
    const groundY = groundHeightAt(dx, dz);
    const dy = groundY + 1.55;
    mesh.position.set(dx, dy, dz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const crackMat = new THREE.MeshBasicMaterial({ color: 0xf97316, wireframe: true, transparent: true, opacity: 0, depthWrite: false });
    const crackOverlay = new THREE.Mesh(dGeo, crackMat);
    crackOverlay.scale.setScalar(1.03);
    mesh.add(crackOverlay);
    scene.add(mesh);

    const colliderIndex = solidCylinders.length;
    solidCylinders.push({ x: dx, y: groundY - 0.5, z: dz, r: 2.95, h: 4.8, enabled: true, tag: `dest_${idx}` });

    destructibles.push({
      id: `dest_${idx}`,
      kind: 'boulder',
      material: 'rock',
      mesh,
      hp: 140,
      maxHp: 140,
      stage: 0,
      pos: mesh.position.clone(),
      baseY: dy,
      baseRotX: 0,
      baseRotZ: 0,
      radius: 3.1,
      height: 4.8,
      colliderIndex,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
      fallProgress: 0,
      fallDir: idx * 1.17,
      crackMat,
      bodyMat,
      rubbleMesh: makeRubbleCluster(dx, groundY, dz, 3.0, 6),
    });
  });

  // 9b. 8 Destructible Mountain Cliff Sections anchored on valley ridges & waterfall flank
  const mtnGeo = new THREE.DodecahedronGeometry(9.2, 1);
  displaceRockGeo(mtnGeo, 712.4, 0.34, 0.08);
  const mtnPositions = [
    [-82, MIRROR_LAKE_CENTER.z - 55],
    [82, MIRROR_LAKE_CENTER.z - 55],
    [-195, -180],
    [220, -160],
    [HIGHLAND_CENTER.x - 95, HIGHLAND_CENTER.z + 55],
    [HIGHLAND_CENTER.x + 95, HIGHLAND_CENTER.z + 55],
    [-250, 260],
    [285, 220],
  ];
  mtnPositions.forEach(([mx, mz], idx) => {
    const bodyMat = new THREE.MeshLambertMaterial({
      color: 0x767c72,
      map: tex.rockMap,
      emissive: 0x3b352c,
      emissiveIntensity: 0.08,
    });
    const mesh = new THREE.Mesh(mtnGeo, bodyMat);
    const groundY = groundHeightAt(mx, mz);
    const dy = groundY + 6.8;
    mesh.position.set(mx, dy, mz);
    mesh.scale.set(1.25, 1.45, 0.95);
    mesh.rotation.y = idx * 0.85;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const crackMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, wireframe: true, transparent: true, opacity: 0, depthWrite: false });
    const crackOverlay = new THREE.Mesh(mtnGeo, crackMat);
    crackOverlay.scale.setScalar(1.025);
    mesh.add(crackOverlay);
    scene.add(mesh);

    const colliderIndex = solidCylinders.length;
    solidCylinders.push({ x: mx, y: groundY - 2, z: mz, r: 9.8, h: 22, enabled: true, tag: `mtn_${idx}` });

    destructibles.push({
      id: `mtn_${idx}`,
      kind: 'mountain_section',
      material: 'rock',
      mesh,
      hp: 420,
      maxHp: 420,
      stage: 0,
      pos: new THREE.Vector3(mx, dy, mz),
      baseY: dy,
      baseRotX: 0,
      baseRotZ: 0,
      radius: 10.5,
      height: 20,
      colliderIndex,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
      fallProgress: 0,
      fallDir: idx * 0.92 + 0.4,
      crackMat,
      bodyMat,
      rubbleMesh: makeRubbleCluster(mx, groundY, mz, 9.0, 9),
    });
  });

  // 9c. 8 Destructible Hero Trees (bend, crack, tilt & topple leaving a cut stump)
  const dtPositions = [
    [-18, 20], [28, 12], [-34, -12], [14, -30],
    [VILLAGE_CENTER.x - 42, VILLAGE_CENTER.z + 18],
    [OAK_RIDGE_CENTER.x - 18, OAK_RIDGE_CENTER.z + 24],
    [RUINS_CENTER.x + 18, RUINS_CENTER.z - 22],
    [12, MIRROR_LAKE_CENTER.z + 108],
  ];
  const trunkGeoD = new THREE.CylinderGeometry(0.65, 1.15, 9.2, 7);
  trunkGeoD.translate(0, 4.6, 0);
  const crownGeoD = new THREE.ConeGeometry(4.2, 8.8, 7);
  crownGeoD.translate(0, 11.4, 0);
  const crownGeoD2 = new THREE.ConeGeometry(3.2, 6.4, 7);
  crownGeoD2.translate(0, 14.5, 0);
  const stumpGeoD = new THREE.CylinderGeometry(0.85, 1.18, 1.3, 7);
  stumpGeoD.translate(0, 0.55, 0);

  dtPositions.forEach(([tx, tz], idx) => {
    const groundY = groundHeightAt(tx, tz);
    const treeGroup = new THREE.Group();
    treeGroup.position.set(tx, groundY - 0.15, tz);

    const trunkMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex.barkOak });
    const leafMat = new THREE.MeshLambertMaterial({ color: idx % 2 === 0 ? 0x3b9e34 : 0x4ca83e, map: tex.leafOak, alphaTest: 0.25, side: THREE.DoubleSide });
    const trunkMesh = new THREE.Mesh(trunkGeoD, trunkMat);
    const crown1 = new THREE.Mesh(crownGeoD, leafMat);
    const crown2 = new THREE.Mesh(crownGeoD2, leafMat);
    trunkMesh.castShadow = true;
    crown1.castShadow = true;
    treeGroup.add(trunkMesh, crown1, crown2);

    const crackMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true, transparent: true, opacity: 0, depthWrite: false });
    const crackRing = new THREE.Mesh(trunkGeoD, crackMat);
    crackRing.scale.set(1.08, 0.45, 1.08);
    crackRing.position.y = 1.2;
    treeGroup.add(crackRing);
    scene.add(treeGroup);

    const stump = new THREE.Mesh(stumpGeoD, trunkMat);
    stump.position.set(tx, groundY - 0.1, tz);
    stump.visible = false;
    scene.add(stump);

    const colliderIndex = solidCylinders.length;
    solidCylinders.push({ x: tx, y: groundY - 0.5, z: tz, r: 1.35, h: 14.5, enabled: true, tag: `dtree_${idx}` });

    destructibles.push({
      id: `dtree_${idx}`,
      kind: 'tree',
      material: 'wood',
      mesh: treeGroup,
      hp: 120,
      maxHp: 120,
      stage: 0,
      pos: new THREE.Vector3(tx, groundY + 4.5, tz),
      baseY: groundY - 0.15,
      baseRotX: 0,
      baseRotZ: 0,
      radius: 2.2,
      height: 15.0,
      colliderIndex,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
      fallProgress: 0,
      fallDir: idx * 1.35 + 0.6,
      crackMat,
      bodyMat: trunkMat,
      stumpMesh: stump,
    });
  });

  // 9d. 6 Destructible wooden crates / ancient ruin props
  const propPositions = [
    [DOJO_CENTER.x + 14, DOJO_CENTER.z - 8, 'crate'],
    [DOJO_CENTER.x + 17, DOJO_CENTER.z - 6, 'crate'],
    [DOJO_CENTER.x - 16, DOJO_CENTER.z + 10, 'crate'],
    [RUINS_CENTER.x + 10, RUINS_CENTER.z + 8, 'ruin_prop'],
    [RUINS_CENTER.x - 12, RUINS_CENTER.z - 6, 'ruin_prop'],
    [VILLAGE_CENTER.x + 24, VILLAGE_CENTER.z + 12, 'crate'],
  ] as const;
  const crateGeo = new THREE.BoxGeometry(2.2, 2.2, 2.2);
  const propPillarGeo = new THREE.CylinderGeometry(0.95, 1.25, 4.6, 8);
  propPositions.forEach(([px, pz, kind], idx) => {
    const groundY = groundHeightAt(px, pz);
    const isCrate = kind === 'crate';
    const bodyMat = new THREE.MeshLambertMaterial({
      color: isCrate ? 0xb47b42 : 0x9ca3af,
      map: isCrate ? tex.woodPlank : tex.rockMap,
    });
    const mesh = new THREE.Mesh(isCrate ? crateGeo : propPillarGeo, bodyMat);
    const dy = groundY + (isCrate ? 1.1 : 2.3);
    mesh.position.set(px, dy, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const crackMat = new THREE.MeshBasicMaterial({ color: 0xf97316, wireframe: true, transparent: true, opacity: 0, depthWrite: false });
    const crackOverlay = new THREE.Mesh(isCrate ? crateGeo : propPillarGeo, crackMat);
    crackOverlay.scale.setScalar(1.04);
    mesh.add(crackOverlay);
    scene.add(mesh);

    const colliderIndex = solidCylinders.length;
    solidCylinders.push({ x: px, y: groundY - 0.5, z: pz, r: isCrate ? 1.45 : 1.35, h: isCrate ? 2.6 : 5.0, enabled: true, tag: `prop_${idx}` });

    destructibles.push({
      id: `prop_${idx}`,
      kind,
      material: isCrate ? 'wood' : 'rock',
      mesh,
      hp: isCrate ? 75 : 110,
      maxHp: isCrate ? 75 : 110,
      stage: 0,
      pos: new THREE.Vector3(px, dy, pz),
      baseY: dy,
      baseRotX: 0,
      baseRotZ: 0,
      radius: isCrate ? 1.6 : 1.5,
      height: isCrate ? 2.2 : 4.6,
      colliderIndex,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
      fallProgress: 0,
      fallDir: idx * 2.1,
      crackMat,
      bodyMat,
      rubbleMesh: makeRubbleCluster(px, groundY, pz, 1.8, 4),
    });
  });

  // 9e. 3 Destructible Metallic Relay Pylons (so all 7 materials including 'metal' are interactive in world)
  const metalPositions: Array<[number, number]> = [
    [DOJO_CENTER.x + 28, DOJO_CENTER.z + 18],
    [VILLAGE_CENTER.x + 38, VILLAGE_CENTER.z - 22],
    [-46, 56],
  ];
  const metalGeo = new THREE.BoxGeometry(2.1, 6.2, 2.1);
  metalPositions.forEach(([mx, mz], idx) => {
    const groundY = groundHeightAt(mx, mz);
    const bodyMat = new THREE.MeshLambertMaterial({
      color: 0x7c8ea6,
      emissive: 0x1e293b,
      emissiveIntensity: 0.12,
    });
    const mesh = new THREE.Mesh(metalGeo, bodyMat);
    const dy = groundY + 3.1;
    mesh.position.set(mx, dy, mz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const crackMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, wireframe: true, transparent: true, opacity: 0, depthWrite: false });
    const crackOverlay = new THREE.Mesh(metalGeo, crackMat);
    crackOverlay.scale.setScalar(1.03);
    mesh.add(crackOverlay);
    scene.add(mesh);

    const colliderIndex = solidCylinders.length;
    solidCylinders.push({ x: mx, y: groundY - 0.5, z: mz, r: 1.55, h: 6.4, enabled: true, tag: `metal_${idx}` });

    destructibles.push({
      id: `metal_${idx}`,
      kind: 'metal_prop',
      material: 'metal',
      mesh,
      hp: 190,
      maxHp: 190,
      stage: 0,
      pos: new THREE.Vector3(mx, dy, mz),
      baseY: dy,
      baseRotX: 0,
      baseRotZ: 0,
      radius: 1.85,
      height: 6.2,
      colliderIndex,
      alive: true,
      respawnTimer: 0,
      hitFlash: 0,
      fallProgress: 0,
      fallDir: idx * 1.65 + 0.5,
      crackMat,
      bodyMat,
      rubbleMesh: makeRubbleCluster(mx, groundY, mz, 2.2, 5),
    });
  });

  // === 10. OPTIONAL LIGHT RAIN / MIST WEATHER FIELD (clear by default) ===
  const wpCount = 700;
  const wpArr = new Float32Array(wpCount * 3);
  for (let i = 0; i < wpCount; i++) {
    wpArr[i * 3] = (Math.random() - 0.5) * 180;
    wpArr[i * 3 + 1] = Math.random() * 110;
    wpArr[i * 3 + 2] = (Math.random() - 0.5) * 180;
  }
  const wpGeo = new THREE.BufferGeometry();
  wpGeo.setAttribute('position', new THREE.BufferAttribute(wpArr, 3));
  const weatherMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.75, transparent: true, opacity: 0.0, depthWrite: false });
  const weatherParticles = new THREE.Points(wpGeo, weatherMat);
  weatherParticles.frustumCulled = false;
  scene.add(weatherParticles);

  return {
    skyUniforms,
    sunDisc,
    cloudSprites,
    windmillBlades,
    riverMat,
    waterfallTex,
    hoverCars: [],
    destructibles,
    solidCylinders,
    weatherParticles,
    weatherMat,
    floatingIslands: [],
    forest,
    cameraColliders,
    terrainChunks,
    terrainMat,
    waterMeshes: [river, mirrorLake, emeraldPond],
  };
}
