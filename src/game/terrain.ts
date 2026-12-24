import { BiomeId } from './types';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm(x: number, y: number, octaves = 5): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    norm += amp;
    freq *= 2.04;
    amp *= 0.49;
  }
  return val / Math.max(0.0001, norm);
}

// Sharp ridged multifractal noise for dramatic realistic mountains & mossy cliff ridges
export function ridgedFbm(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    let n = valueNoise(x * freq, y * freq);
    n = 1 - Math.abs(n * 2 - 1);
    n = n * n * weight;
    weight = Math.min(1, Math.max(0.15, n * 1.8));
    sum += n * amp;
    freq *= 2.09;
    amp *= 0.48;
  }
  return sum;
}

// Single massive continuous grassland & forest open world (3.2 km × 3.2 km)
export const WORLD_SIZE = 3200;
export const WORLD_HALF = WORLD_SIZE / 2;
export const WATER_LEVEL = 0.5;

export const VILLAGE_CENTER = { x: 64, z: 42 };
export const DOJO_CENTER = { x: 54, z: 54 };
// Northern Mirror Lake (reuses exported constant name for save/module compatibility)
export const FROST_LAKE_CENTER = { x: 0, z: -520 };
export const MIRROR_LAKE_CENTER = FROST_LAKE_CENTER;
export const MIRROR_LAKE_LEVEL = 12.2;
// Second forest lake nestled in the southwest oak meadow
export const EMERALD_POND_CENTER = { x: -260, z: 140 };
export const EMERALD_POND_LEVEL = 5.4;
// Western overgrown stone ruins glade & eastern giant oak ridge
export const RUINS_CENTER = { x: -460, z: -60 };
export const OAK_RIDGE_CENTER = { x: 440, z: -24 };
export const HIGHLAND_CENTER = { x: 0, z: 420 };
export const BRIDGE_Z = 22;

export function getRiverCenterX(z: number): number {
  return -72 + Math.sin(z * 0.0072) * 68 + Math.cos(z * 0.0038) * 34;
}

export function getRiverWidth(z: number): number {
  return 20 + Math.sin(z * 0.013 + 1.1) * 5.0;
}

// Single unified lush grassland & forest biome across the entire playable world
export function getBiomeAt(_x: number, _z: number): BiomeId {
  return 'verdant';
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Winding packed-dirt trails connecting village, bridge, ruins, oak woods, Mirror Lake & overlook
export function getPathFactor(x: number, z: number): number {
  const bridgeX = getRiverCenterX(BRIDGE_Z);
  let minD = 999;

  // East-west road from village across the wooden bridge toward the western mossy ruins
  if (x >= RUINS_CENTER.x - 10 && x <= VILLAGE_CENTER.x + 80) {
    const tWest = smoothstep(bridgeX, RUINS_CENTER.x, x);
    const tEast = smoothstep(bridgeX, VILLAGE_CENTER.x, x);
    const targetZ =
      x >= bridgeX
        ? BRIDGE_Z + Math.sin((x - bridgeX) * 0.022) * 14 + tEast * (VILLAGE_CENTER.z - BRIDGE_Z)
        : BRIDGE_Z + Math.sin((x - bridgeX) * 0.014) * 28 + tWest * (RUINS_CENTER.z - BRIDGE_Z);
    minD = Math.min(minD, Math.abs(z - targetZ));
  }

  // Northern forest trail from village to Mirror Lake & cliffside waterfall
  if (z <= VILLAGE_CENTER.z + 25 && z >= MIRROR_LAKE_CENTER.z + 40) {
    const targetX =
      VILLAGE_CENTER.x - smoothstep(VILLAGE_CENTER.z, MIRROR_LAKE_CENTER.z + 40, z) * 52 + Math.sin(z * 0.015) * 22;
    minD = Math.min(minD, Math.abs(x - targetX));
  }

  // Eastern woodland trail from village into Whispering Oak Woods
  if (x >= VILLAGE_CENTER.x - 10 && x <= OAK_RIDGE_CENTER.x + 30) {
    const t = smoothstep(VILLAGE_CENTER.x, OAK_RIDGE_CENTER.x, x);
    const targetZ = VILLAGE_CENTER.z + Math.sin(x * 0.016) * 24 + t * (OAK_RIDGE_CENTER.z - VILLAGE_CENTER.z);
    minD = Math.min(minD, Math.abs(z - targetZ));
  }

  // Southern trail climbing toward Highland Overlook
  if (z >= VILLAGE_CENTER.z - 10 && z <= HIGHLAND_CENTER.z + 20) {
    const t = smoothstep(VILLAGE_CENTER.z, HIGHLAND_CENTER.z, z);
    const targetX = VILLAGE_CENTER.x + Math.sin(z * 0.012) * 28 + t * (HIGHLAND_CENTER.x - VILLAGE_CENTER.x);
    minD = Math.min(minD, Math.abs(x - targetX));
  }

  // Circular path hugging the Dojo training plaza
  const dDojo = Math.abs(Math.hypot(x - DOJO_CENTER.x, z - DOJO_CENTER.z) - 18);
  minD = Math.min(minD, dDojo + 1.2);

  return 1 - smoothstep(2.8, 8.2, minD);
}

export function groundHeightAt(x: number, z: number): number {
  const distFromCenter = Math.hypot(x, z);

  // Broad rolling green meadows and forested valleys across the entire 3200m map
  const macro = fbm(x * 0.0022 + 12.7, z * 0.0022 + 4.3, 4);
  const mid = fbm(x * 0.0068 - 3.1, z * 0.0068 + 9.4, 4);
  const micro = (fbm(x * 0.024 + 1.7, z * 0.024 - 2.2, 3) - 0.5) * 3.4;

  let h = (macro - 0.36) * 48 + (mid - 0.46) * 22 + micro;

  // Scenic flanking valley hills framing foreground, mid-ground, and horizon
  const ridgeNoise = ridgedFbm(x * 0.0046 + 2.0, z * 0.0046 - 1.5, 4);
  const eastHillBand = smoothstep(180, 380, x) * (1 - smoothstep(540, 760, x));
  const westHillBand = smoothstep(-210, -400, x) * (1 - smoothstep(-580, -820, x));
  h += (eastHillBand * 0.38 + westHillBand * 0.35) * ridgeNoise * 42;

  // Dramatic mossy cliff plateau behind Mirror Lake for the cascading waterfall & cave archway
  if (z < -560 && z > -790 && Math.abs(x) < 260) {
    const cliffZ = smoothstep(-565, -620, z) * (1 - smoothstep(-725, -790, z));
    const cliffX = 1 - smoothstep(105, 250, Math.abs(x));
    const crag = fbm(x * 0.015 + 3.1, z * 0.015 - 1.4, 3);
    h += cliffZ * cliffX * (46 + crag * 22);
  }

  // Rolling forest foothills beyond Mirror Lake & northern horizon
  if (z < -260 && Math.abs(x) < 760) {
    const northRise = smoothstep(-260, -900, z);
    const northPeak = ridgedFbm(x * 0.0044 + 7.2, z * 0.0044 + 3.4, 5);
    // Keep a gentle basin around Mirror Lake
    const lakeGuard = smoothstep(75, 165, Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z));
    h += northRise * lakeGuard * (24 + northPeak * 120);
  }

  // Flat village & training dojo meadow plateau
  const villageDist = Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z);
  if (villageDist < 105) {
    const smooth = smoothstep(38, 105, villageDist);
    h = (8.8 + (mid - 0.5) * 1.4) * (1 - smooth) + h * smooth;
  }

  // Gentle overlook hill south of spawn so the initial vista sweeps over the entire emerald valley
  const spawnRidge = Math.hypot(x + 8, z - 115);
  if (spawnRidge < 120) {
    const st = 1 - smoothstep(25, 120, spawnRidge);
    h += st * 22;
  }

  // Southern Highland Overlook mossy plateau around (0, 420)
  const highlandDist = Math.hypot(x - HIGHLAND_CENTER.x, z - HIGHLAND_CENTER.z);
  if (highlandDist < 190) {
    const ht = 1 - smoothstep(65, 190, highlandDist);
    h = h * (1 - ht) + (34 + (mid - 0.5) * 6) * ht;
  }

  // Western mossy stone ruins clearing plateau around (-460, -60)
  const ruinsDist = Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z);
  if (ruinsDist < 115) {
    const rt = smoothstep(48, 115, ruinsDist);
    h = (12.5 + (mid - 0.5) * 2.0) * (1 - rt) + h * rt;
  }

  // Eastern Whispering Oak Woods gently undulating glade around (440, -24)
  const oakDist = Math.hypot(x - OAK_RIDGE_CENTER.x, z - OAK_RIDGE_CENTER.z);
  if (oakDist < 145) {
    const ot = smoothstep(55, 145, oakDist);
    h = (16.5 + (mid - 0.5) * 4.2) * (1 - ot) + h * ot;
  }

  // Winding turquoise river running north-south through the heart of the valley
  if (z > -465 && z < 660 && Math.abs(x) < 340) {
    const rx = getRiverCenterX(z);
    const rw = getRiverWidth(z);
    const rd = Math.abs(x - rx);
    if (rd < rw + 28) {
      const bankT = smoothstep(rw * 0.55, rw + 28, rd);
      const bedH = -3.6 + (rd / (rw + 28)) * 2.3;
      h = bedH * (1 - bankT) + h * bankT;
    }
  }

  // Northern Mirror Lake basin (fed by the mossy cliffside waterfall)
  const mirrorDist = Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z);
  if (mirrorDist < 135) {
    const lt = smoothstep(66, 135, mirrorDist);
    const basinH = mirrorDist < 58 ? MIRROR_LAKE_LEVEL - 4.2 : MIRROR_LAKE_LEVEL - 1.5;
    h = basinH * (1 - lt) + h * lt;
  }

  // Southwest Emerald Pond basin tucked inside dense meadow forest
  const pondDist = Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z);
  if (pondDist < 96) {
    const pt = smoothstep(42, 96, pondDist);
    const pondBed = EMERALD_POND_LEVEL - 3.6 + (pondDist / 96) * 2.0;
    h = pondBed * (1 - pt) + h * pt;
  }

  // Gentle organic mossy mesa hill bumps framing far meadow views
  const farHillMask = smoothstep(420, 740, distFromCenter) * (1 - smoothstep(980, 1280, distFromCenter));
  if (farHillMask > 0.001) {
    h += farHillMask * Math.max(0, ridgedFbm(x * 0.0041 - 4.2, z * 0.0041 + 6.1, 4) - 0.18) * 68;
  }

  // Colossal forested surrounding mountain range ring (eliminates world edges in all 360°!)
  if (distFromCenter > 980) {
    const edge = smoothstep(980, 1540, distFromCenter);
    const mtn = ridgedFbm(x * 0.0032 + 15.2, z * 0.0032 - 8.7, 5);
    h += edge * (95 + mtn * 310);
  }

  // Apply real-time blasted terrain craters (zero overhead when no craters exist)
  if (terrainCraters.length > 0) {
    h += craterOffsetAt(x, z);
  }

  return h;
}

export interface TerrainCrater {
  x: number;
  z: number;
  radius: number;
  depth: number;
  stage?: number;
  material?: string;
}

const MAX_TERRAIN_CRATERS = 40;
const terrainCraters: TerrainCrater[] = [];

export function getTerrainCraters(): readonly TerrainCrater[] {
  return terrainCraters;
}

export function clearTerrainCraters() {
  terrainCraters.length = 0;
}

export function registerTerrainCrater(
  x: number,
  z: number,
  radius: number,
  depth: number,
  stage?: number,
  material?: string
): TerrainCrater {
  const safeRadius = Math.max(2.5, Math.min(34, radius));
  const safeDepth = Math.max(0.4, Math.min(9.5, depth));
  // Merge if almost directly on top of an existing crater so blasts deepen & widen naturally
  for (let i = 0; i < terrainCraters.length; i++) {
    const c = terrainCraters[i];
    const d = Math.hypot(x - c.x, z - c.z);
    if (d < Math.min(c.radius, safeRadius) * 0.45) {
      c.radius = Math.min(34, Math.max(c.radius, safeRadius) + safeRadius * 0.12);
      c.depth = Math.min(9.5, c.depth + safeDepth * 0.45);
      if (stage !== undefined) c.stage = Math.max(c.stage ?? 1, stage);
      if (material) c.material = material;
      return c;
    }
  }
  const entry: TerrainCrater = { x, z, radius: safeRadius, depth: safeDepth, stage: stage ?? 1, material };
  terrainCraters.push(entry);
  if (terrainCraters.length > MAX_TERRAIN_CRATERS) {
    terrainCraters.shift();
  }
  return entry;
}

/** Parabolic blast crater bowl with a raised shattered earth rim */
export function craterOffsetAt(x: number, z: number): number {
  let delta = 0;
  for (let i = 0; i < terrainCraters.length; i++) {
    const c = terrainCraters[i];
    const outerR = c.radius * 1.12;
    const dx = x - c.x;
    const dz = z - c.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= outerR * outerR) continue;
    const r = Math.sqrt(d2) / c.radius;
    if (r < 0.72) {
      const k = 1 - (r / 0.72) * (r / 0.72);
      delta -= c.depth * k;
    } else if (r < 1.12) {
      const rimT = (r - 0.72) / 0.4;
      delta += c.depth * 0.24 * Math.sin(rimT * Math.PI);
    }
  }
  return delta;
}

export function getSlopeAt(x: number, z: number, step = 4): number {
  const hL = groundHeightAt(x - step, z);
  const hR = groundHeightAt(x + step, z);
  const hD = groundHeightAt(x, z - step);
  const hU = groundHeightAt(x, z + step);
  const dx = (hR - hL) / (step * 2);
  const dz = (hU - hD) / (step * 2);
  return Math.hypot(dx, dz);
}

export function getNormalAt(x: number, z: number, step = 2): [number, number, number] {
  const hL = groundHeightAt(x - step, z);
  const hR = groundHeightAt(x + step, z);
  const hD = groundHeightAt(x, z - step);
  const hU = groundHeightAt(x, z + step);
  const nx = hL - hR;
  const ny = step * 2;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function getSurfaceTypeAt(x: number, z: number, y?: number): 'grass' | 'mud' | 'dirt' | 'sand' | 'rock' | 'water' {
  const groundY = y ?? groundHeightAt(x, z);

  // Mirror Lake
  const mirrorDist = Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z);
  if (mirrorDist < 72 && groundY < MIRROR_LAKE_LEVEL + 0.35) {
    return mirrorDist > 58 && groundY > MIRROR_LAKE_LEVEL - 0.35 ? 'mud' : 'water';
  }
  if (mirrorDist < 84 && groundY < MIRROR_LAKE_LEVEL + 1.45) {
    return 'mud';
  }

  // Emerald Pond
  const pondDist = Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z);
  if (pondDist < 48 && groundY < EMERALD_POND_LEVEL + 0.3) {
    return pondDist > 38 && groundY > EMERALD_POND_LEVEL - 0.3 ? 'mud' : 'water';
  }
  if (pondDist < 60 && groundY < EMERALD_POND_LEVEL + 1.25) {
    return 'mud';
  }

  // Winding river corridor
  if (z > -470 && z < 665 && Math.abs(x) < 350) {
    const rx = getRiverCenterX(z);
    const rw = getRiverWidth(z);
    const rd = Math.abs(x - rx);
    if (rd < rw * 0.72 && groundY <= WATER_LEVEL + 0.25) {
      return 'water';
    }
    if (rd < rw + 6.5 && groundY < WATER_LEVEL + 1.4) {
      // Wet inner edge is mud; drier outer bank mixes sand
      return rd < rw + 1.5 ? 'mud' : 'sand';
    }
  }

  // Low shoreline sand
  if (groundY < WATER_LEVEL + 0.65) {
    return 'sand';
  }

  // Packed dirt trails and dojo plaza
  if (getPathFactor(x, z) > 0.34) {
    return 'dirt';
  }

  // Steep cliffs & high mountain ridges
  const slope = getSlopeAt(x, z, 3);
  if (slope > 0.56 || groundY > 56) {
    return 'rock';
  }

  return 'grass';
}

export function getMaterialAt(
  x: number,
  z: number,
  y?: number
): 'rock' | 'soil' | 'mud' | 'grass' | 'wood' | 'water' | 'metal' {
  const surface = getSurfaceTypeAt(x, z, y);
  if (surface === 'water') return 'water';
  if (surface === 'mud') return 'mud';
  if (surface === 'sand' || surface === 'dirt') return 'soil';
  if (surface === 'rock') return 'rock';
  return 'grass';
}
