import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ProceduralTextures } from './textures';
import {
  EMERALD_POND_CENTER,
  HIGHLAND_CENTER,
  MIRROR_LAKE_CENTER,
  RUINS_CENTER,
  VILLAGE_CENTER,
  WATER_LEVEL,
  getPathFactor,
  getRiverCenterX,
  getRiverWidth,
  groundHeightAt,
} from './terrain';

export type TreeSpecies = 'oak' | 'pine' | 'tropical' | 'birch' | 'ancient' | 'sapling';

export interface TreeCollider {
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
}

export interface WindUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
  uPlayerPos: { value: THREE.Vector3 };
  uPlayerVel: { value: THREE.Vector3 };
  uAirPower: { value: number };
}

export interface ForestSystem {
  group: THREE.Group;
  windUniforms: WindUniforms;
  totalTrees: number;
  speciesCounts: Record<TreeSpecies, number>;
  understoryCount: number;
  treeColliders: TreeCollider[];
  setDensity: (density: number) => void;
  setGrassDensity: (density: number) => void;
  setDrawDistance: (dist: number) => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Create a curved, tapered, organically displaced tube along a 3D Catmull-Rom curve
function makeBranchGeo(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs: number,
  tubularSegs: number,
  grooveAmp = 0.08,
  grooveFreq = 5,
  aoDarkBottom = 0.62
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, p);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const rootFlare = t < 0.14 ? (1 - t / 0.14) ** 2 * 0.45 : 0;
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85)) * (1 + rootFlare);
    const ao = THREE.MathUtils.lerp(aoDarkBottom, 1.0, Math.min(1, t * 2.2));

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      const buttress = t < 0.22 ? Math.abs(Math.sin(theta * 2.5 + t * 2.0)) * (1 - t / 0.22) * 0.35 : 0;
      const groove = Math.sin(theta * grooveFreq + t * 9.0) * grooveAmp * baseR;
      const r = Math.max(0.02, baseR * (1 + buttress) + groove);

      n.copy(N).multiplyScalar(cos).addScaledVector(B, sin);
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      uvs.push(u, t * 2.4);
      colors.push(ao, ao, ao);
    }
  }

  const row = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + (j + 1);
      const d = i * row + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Create a curved crossed botanical foliage cluster card
function makeLeafClusterGeo(
  center: THREE.Vector3,
  width: number,
  height: number,
  yaw: number,
  pitch: number,
  roll: number,
  aoBrightness: number,
  crossed = true
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const planes = crossed ? 2 : 1;

  for (let pIdx = 0; pIdx < planes; pIdx++) {
    const plane = new THREE.PlaneGeometry(width * 1.16, height * 1.16, 1, 1);
    const pos = plane.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const vy = pos.getY(i);
      const b = Math.min(1.18, aoBrightness * (vy > 0 ? 1.08 : 0.84));
      cols[i * 3] = b;
      cols[i * 3 + 1] = b;
      cols[i * 3 + 2] = b * 0.94;
    }
    plane.setAttribute('color', new THREE.BufferAttribute(cols, 3));

    const mat = new THREE.Matrix4();
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(pitch, yaw + pIdx * (Math.PI / 2.2), roll, 'YXZ')
    );
    mat.compose(center, quat, new THREE.Vector3(1, 1, 1));
    plane.applyMatrix4(mat);
    plane.computeVertexNormals();
    parts.push(plane);
  }
  return parts;
}

function normalizeForMerge(raw: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepped = raw.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(prepped, false);
  raw.forEach((g) => g.dispose());
  prepped.forEach((g) => {
    if (g !== raw[0]) g.dispose();
  });
  return merged;
}

// Build a crisp multi-blade curved 3D grass tuft (4 wide sunlit blades, 12 tris total)
function buildGrassTuftGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bladeCount = 4;
  for (let i = 0; i < bladeCount; i++) {
    const a = (i / bladeCount) * Math.PI * 2 + (i % 2) * 0.35;
    const h = 0.78 + (i % 2) * 0.26;
    const w = 0.19 + (i % 2) * 0.04;
    const bend = 0.26 + (i % 2) * 0.1;
    const r = 0.14 + (i % 2) * 0.1;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const tx = -sin;
    const tz = cos;

    const p0x = cos * r;
    const p0z = sin * r;
    const p1x = p0x + cos * bend * 0.4;
    const p1z = p0z + sin * bend * 0.4;
    const p2x = p0x + cos * bend;
    const p2z = p0z + sin * bend;

    const positions = new Float32Array([
      p0x - tx * w, 0.0, p0z - tz * w,
      p0x + tx * w, 0.0, p0z + tz * w,
      p1x + tx * w * 0.6, h * 0.55, p1z + tz * w * 0.6,
      p0x - tx * w, 0.0, p0z - tz * w,
      p1x + tx * w * 0.6, h * 0.55, p1z + tz * w * 0.6,
      p1x - tx * w * 0.6, h * 0.55, p1z - tz * w * 0.6,
      p1x - tx * w * 0.6, h * 0.55, p1z - tz * w * 0.6,
      p1x + tx * w * 0.6, h * 0.55, p1z + tz * w * 0.6,
      p2x, h, p2z,
    ]);
    // Rich sunlit anime green gradient from base to bright tip
    const colors = new Float32Array([
      0.34, 0.58, 0.22,
      0.34, 0.58, 0.22,
      0.62, 0.88, 0.34,
      0.34, 0.58, 0.22,
      0.62, 0.88, 0.34,
      0.62, 0.88, 0.34,
      0.62, 0.88, 0.34,
      0.62, 0.88, 0.34,
      0.92, 1.05, 0.46,
    ]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  return normalizeForMerge(parts);
}

// Build a lightweight 3-bloom wildflower cluster (24 tris total vs 108!)
function buildWildflowerGeo(): { stemGeo: THREE.BufferGeometry; bloomGeo: THREE.BufferGeometry } {
  const stems: THREE.BufferGeometry[] = [];
  const blooms: THREE.BufferGeometry[] = [];
  const offsets: Array<[number, number, number]> = [
    [0, 0.5, 0],
    [0.28, 0.4, 0.16],
    [-0.24, 0.44, -0.18],
  ];
  for (const [ox, h, oz] of offsets) {
    const stem = new THREE.CylinderGeometry(0.022, 0.028, h, 3, 1);
    stem.translate(ox, h * 0.5, oz);
    stems.push(stem);
    const bloom = new THREE.OctahedronGeometry(0.145, 0);
    bloom.scale(1.18, 0.55, 1.18);
    bloom.translate(ox, h + 0.03, oz);
    blooms.push(bloom);
  }
  return {
    stemGeo: normalizeForMerge(stems),
    bloomGeo: normalizeForMerge(blooms),
  };
}

function buildSpeciesPrototype(species: TreeSpecies): { woodGeo: THREE.BufferGeometry; leafGeo: THREE.BufferGeometry } {
  const rng = seededRand(
    species === 'oak' ? 101 : species === 'pine' ? 202 : species === 'tropical' ? 303 : species === 'birch' ? 404 : species === 'ancient' ? 505 : 606
  );
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  if (species === 'oak') {
    const trunkPts = [
      new THREE.Vector3(0, -0.6, 0),
      new THREE.Vector3(0.25, 2.2, -0.15),
      new THREE.Vector3(-0.35, 5.4, 0.2),
      new THREE.Vector3(0.18, 8.6, -0.18),
      new THREE.Vector3(-0.1, 11.4, 0.1),
    ];
    woodParts.push(makeBranchGeo(trunkPts, 1.05, 0.42, 6, 5, 0.11, 5, 0.64));

    for (let r = 0; r < 3; r++) {
      const a = (r / 3) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      woodParts.push(
        makeBranchGeo(
          [
            new THREE.Vector3(Math.cos(a) * 0.4, 1.5, Math.sin(a) * 0.4),
            new THREE.Vector3(Math.cos(a) * 2.5, -0.45, Math.sin(a) * 2.5),
          ],
          0.42,
          0.11,
          4,
          2,
          0.06,
          3,
          0.56
        )
      );
    }

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rng() * 0.35;
      const startY = 6.2 + (i % 3) * 1.45;
      const reach = 4.6 + rng() * 2.8;
      const endY = startY + 3.8 + rng() * 2.8;
      const mid = new THREE.Vector3(Math.cos(a) * reach * 0.55, (startY + endY) * 0.5 + 0.6, Math.sin(a) * reach * 0.55);
      const end = new THREE.Vector3(Math.cos(a) * reach, endY, Math.sin(a) * reach);
      woodParts.push(makeBranchGeo([new THREE.Vector3(0, startY, 0), mid, end], 0.36, 0.11, 4, 2, 0.05, 3));

      for (let f = 0; f < 2; f++) {
        const fa = a + (f - 0.5) * 0.85;
        const fReach = 2.4 + rng() * 1.8;
        const fEnd = mid.clone().lerp(end, 0.55 + f * 0.25).add(
          new THREE.Vector3(Math.cos(fa) * fReach, 1.5 + rng() * 1.8, Math.sin(fa) * fReach)
        );
        woodParts.push(makeBranchGeo([mid.clone().lerp(end, 0.5), fEnd], 0.15, 0.05, 3, 1, 0.03, 2));

        for (let l = 0; l < 3; l++) {
          const offset = new THREE.Vector3((rng() - 0.5) * 2.6, (rng() - 0.3) * 1.8, (rng() - 0.5) * 2.6);
          const sz = 4.1 + rng() * 2.0;
          leafParts.push(...makeLeafClusterGeo(fEnd.clone().add(offset), sz, sz * 0.9, rng() * 6.28, (rng() - 0.5) * 0.9, (rng() - 0.5) * 0.6, 0.9 + rng() * 0.22, true));
        }
      }
      for (let l = 0; l < 2; l++) {
        const sz = 4.4 + rng() * 1.8;
        leafParts.push(...makeLeafClusterGeo(end.clone().add(new THREE.Vector3((rng() - 0.5) * 2.0, rng() * 1.4, (rng() - 0.5) * 2.0)), sz, sz * 0.88, rng() * 6.28, (rng() - 0.5) * 0.8, 0, 0.98 + rng() * 0.18, true));
      }
    }
    for (let l = 0; l < 4; l++) {
      const a = (l / 4) * Math.PI * 2;
      const pos = new THREE.Vector3(Math.cos(a) * (1.2 + rng() * 2.2), 14.0 + rng() * 2.8, Math.sin(a) * (1.2 + rng() * 2.2));
      const sz = 4.8 + rng() * 1.8;
      leafParts.push(...makeLeafClusterGeo(pos, sz, sz * 0.88, rng() * 6.28, -0.3 + rng() * 0.5, 0, 1.05 + rng() * 0.12, true));
    }
  } else if (species === 'pine') {
    const h = 27.5;
    woodParts.push(
      makeBranchGeo(
        [
          new THREE.Vector3(0, -0.7, 0),
          new THREE.Vector3(0.18, h * 0.35, -0.1),
          new THREE.Vector3(-0.15, h * 0.72, 0.12),
          new THREE.Vector3(0.0, h, 0.0),
        ],
        0.72,
        0.09,
        5,
        5,
        0.07,
        4,
        0.6
      )
    );
    for (let r = 0; r < 3; r++) {
      const a = (r / 3) * Math.PI * 2 + rng() * 0.3;
      woodParts.push(
        makeBranchGeo(
          [new THREE.Vector3(Math.cos(a) * 0.35, 1.2, Math.sin(a) * 0.35), new THREE.Vector3(Math.cos(a) * 1.75, -0.45, Math.sin(a) * 1.75)],
          0.26,
          0.08,
          3,
          1
        )
      );
    }

    const tiers = 6;
    for (let tIdx = 0; tIdx < tiers; tIdx++) {
      const frac = tIdx / (tiers - 1);
      const y = 7.4 + frac * (h - 9.2);
      const maxSpan = (1 - frac * 0.76) * 7.2 + 1.2;
      const boughCount = Math.max(3, Math.round(4.6 - frac * 1.8));
      for (let b = 0; b < boughCount; b++) {
        const a = (b / boughCount) * Math.PI * 2 + tIdx * 1.15 + (rng() - 0.5) * 0.4;
        const len = maxSpan * (0.8 + rng() * 0.36);
        const tip = new THREE.Vector3(Math.cos(a) * len, y - 0.8 + frac * 1.2, Math.sin(a) * len);
        woodParts.push(makeBranchGeo([new THREE.Vector3(0, y, 0), tip], 0.16 * (1 - frac * 0.55), 0.04, 3, 1, 0.02, 2));

        const sprayCount = frac > 0.65 ? 1 : 2;
        for (let s = 0; s < sprayCount; s++) {
          const sp = new THREE.Vector3(0, y, 0).lerp(tip, 0.45 + s * 0.45);
          sp.y += (rng() - 0.4) * 0.45;
          const cw = (3.6 + (1 - frac) * 2.5) * (0.88 + rng() * 0.28);
          leafParts.push(...makeLeafClusterGeo(sp, cw, cw * 0.88, a + Math.PI / 2 + (rng() - 0.5) * 0.6, -1.05 + frac * 0.35, (rng() - 0.5) * 0.25, 0.86 + frac * 0.28, true));
        }
      }
    }
    for (let k = 0; k < 2; k++) {
      leafParts.push(...makeLeafClusterGeo(new THREE.Vector3(0, h - 0.8 + k * 1.1, 0), 3.1 - k * 0.6, 3.2 - k * 0.5, k * 1.2, -0.35, 0, 1.08, true));
    }
  } else if (species === 'tropical') {
    woodParts.push(
      makeBranchGeo(
        [new THREE.Vector3(0, -0.6, 0), new THREE.Vector3(-0.4, 3.5, 0.3), new THREE.Vector3(0.2, 7.6, -0.2)],
        0.92,
        0.48,
        7,
        6,
        0.14,
        5,
        0.55
      )
    );
    for (let r = 0; r < 5; r++) {
      const a = (r / 5) * Math.PI * 2;
      woodParts.push(
        makeBranchGeo(
          [
            new THREE.Vector3(Math.cos(a) * 0.55, 2.6, Math.sin(a) * 0.55),
            new THREE.Vector3(Math.cos(a) * 2.1, 0.9, Math.sin(a) * 2.1),
            new THREE.Vector3(Math.cos(a) * 3.1, -0.5, Math.sin(a) * 3.1),
          ],
          0.32,
          0.11,
          4,
          3
        )
      );
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rng() * 0.35;
      const reach = 5.5 + rng() * 2.6;
      const end = new THREE.Vector3(Math.cos(a) * reach, 11.2 + rng() * 3.0, Math.sin(a) * reach);
      const mid = new THREE.Vector3(Math.cos(a) * reach * 0.5, 9.6 + rng() * 1.4, Math.sin(a) * reach * 0.5);
      woodParts.push(makeBranchGeo([new THREE.Vector3(0, 6.8, 0), mid, end], 0.32, 0.09, 5, 4));
      for (let l = 0; l < 5; l++) {
        const pos = end.clone().add(new THREE.Vector3((rng() - 0.5) * 3.4, (rng() - 0.3) * 1.8, (rng() - 0.5) * 3.4));
        const sz = 4.0 + rng() * 1.8;
        leafParts.push(...makeLeafClusterGeo(pos, sz, sz * 0.85, rng() * 6.28, -0.65 + rng() * 0.55, 0, 0.92 + rng() * 0.24, true));
      }
    }
  } else if (species === 'birch') {
    const trunkPts = [
      new THREE.Vector3(0, -0.5, 0),
      new THREE.Vector3(0.28, 4.5, 0.15),
      new THREE.Vector3(-0.22, 10.2, -0.2),
      new THREE.Vector3(0.12, 15.8, 0.15),
      new THREE.Vector3(0, 18.2, 0),
    ];
    woodParts.push(makeBranchGeo(trunkPts, 0.36, 0.08, 6, 7, 0.03, 4, 0.68));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rng() * 0.5;
      const startY = 6.2 + i * 1.35;
      const reach = (3.4 - i * 0.22) * (0.85 + rng() * 0.3);
      const end = new THREE.Vector3(Math.cos(a) * reach, startY + 2.8 + rng() * 1.4, Math.sin(a) * reach);
      woodParts.push(makeBranchGeo([new THREE.Vector3(0, startY, 0), end], 0.11, 0.035, 4, 3));
      for (let l = 0; l < 4; l++) {
        const pos = end.clone().add(new THREE.Vector3((rng() - 0.5) * 2.1, (rng() - 0.5) * 1.9, (rng() - 0.5) * 2.1));
        const sz = 2.8 + rng() * 1.4;
        leafParts.push(...makeLeafClusterGeo(pos, sz, sz * 1.12, rng() * 6.28, (rng() - 0.5) * 0.5, 0, 0.96 + rng() * 0.2, true));
      }
    }
  } else if (species === 'ancient') {
    const trunkPts = [
      new THREE.Vector3(0, -1.0, 0),
      new THREE.Vector3(0.8, 4.2, -0.5),
      new THREE.Vector3(-0.7, 9.8, 0.6),
      new THREE.Vector3(0.45, 15.2, -0.35),
      new THREE.Vector3(-0.2, 20.5, 0.2),
    ];
    woodParts.push(makeBranchGeo(trunkPts, 2.05, 0.68, 7, 6, 0.16, 5, 0.58));

    for (let r = 0; r < 4; r++) {
      const a = (r / 4) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      woodParts.push(
        makeBranchGeo(
          [
            new THREE.Vector3(Math.cos(a) * 0.85, 3.2, Math.sin(a) * 0.85),
            new THREE.Vector3(Math.cos(a + 0.25) * 5.4, -0.75, Math.sin(a + 0.25) * 5.4),
          ],
          0.78,
          0.16,
          4,
          2,
          0.1,
          4,
          0.54
        )
      );
    }

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rng() * 0.3;
      const sy = 10.5 + (i % 3) * 2.8;
      const reach = 7.8 + rng() * 4.2;
      const ey = sy + 5.2 + rng() * 4.2;
      const mid = new THREE.Vector3(Math.cos(a) * reach * 0.52, (sy + ey) * 0.5 + 1.1, Math.sin(a) * reach * 0.52);
      const end = new THREE.Vector3(Math.cos(a) * reach, ey, Math.sin(a) * reach);
      woodParts.push(makeBranchGeo([new THREE.Vector3(0, sy, 0), mid, end], 0.62, 0.16, 4, 2, 0.08, 4));

      for (let f = 0; f < 2; f++) {
        const fa = a + (f - 0.5) * 0.85;
        const fEnd = mid.clone().lerp(end, 0.52 + f * 0.26).add(
          new THREE.Vector3(Math.cos(fa) * (3.6 + rng() * 2.4), 2.4 + rng() * 2.2, Math.sin(fa) * (3.6 + rng() * 2.4))
        );
        woodParts.push(makeBranchGeo([mid.clone().lerp(end, 0.44), fEnd], 0.24, 0.07, 3, 1));
        for (let l = 0; l < 3; l++) {
          const sz = 5.6 + rng() * 2.5;
          leafParts.push(...makeLeafClusterGeo(fEnd.clone().add(new THREE.Vector3((rng() - 0.5) * 3.8, (rng() - 0.3) * 2.2, (rng() - 0.5) * 3.8)), sz, sz * 0.88, rng() * 6.28, (rng() - 0.5) * 0.85, 0, 0.9 + rng() * 0.22, true));
        }
      }
    }
    for (let l = 0; l < 6; l++) {
      const a = (l / 6) * Math.PI * 2;
      const sz = 6.2 + rng() * 2.5;
      leafParts.push(...makeLeafClusterGeo(new THREE.Vector3(Math.cos(a) * (1.8 + rng() * 3.8), 24.5 + rng() * 4.8, Math.sin(a) * (1.8 + rng() * 3.8)), sz, sz * 0.86, rng() * 6.28, -0.35 + rng() * 0.5, 0, 1.02 + rng() * 0.14, true));
    }
  } else {
    woodParts.push(
      makeBranchGeo(
        [new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0.2, 2.2, -0.1), new THREE.Vector3(-0.15, 4.8, 0.15)],
        0.24,
        0.07,
        5,
        5,
        0.05,
        4
      )
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rng() * 0.6;
      const end = new THREE.Vector3(Math.cos(a) * (1.8 + rng() * 1.1), 5.1 + rng() * 2.0, Math.sin(a) * (1.8 + rng() * 1.1));
      woodParts.push(makeBranchGeo([new THREE.Vector3(0, 3.1 + i * 0.35, 0), end], 0.09, 0.03, 4, 3));
      for (let l = 0; l < 3; l++) {
        const sz = 2.4 + rng() * 1.2;
        leafParts.push(...makeLeafClusterGeo(end.clone().add(new THREE.Vector3((rng() - 0.5) * 1.2, (rng() - 0.3) * 1.1, (rng() - 0.5) * 1.2)), sz, sz * 0.92, rng() * 6.28, (rng() - 0.5) * 0.7, 0, 0.88 + rng() * 0.25, true));
      }
    }
  }

  return {
    woodGeo: normalizeForMerge(woodParts),
    leafGeo: normalizeForMerge(leafParts),
  };
}

function attachWindShader(mat: THREE.MeshLambertMaterial, windUniforms: WindUniforms, swayAmp: number, isLeaf: boolean) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.uPlayerPos = windUniforms.uPlayerPos;
    shader.uniforms.uPlayerVel = windUniforms.uPlayerVel;
    shader.uniforms.uAirPower = windUniforms.uAirPower;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uPlayerPos;
        uniform vec3 uPlayerVel;
        uniform float uAirPower;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hMask = clamp((transformed.y - ${isLeaf ? '0.1' : '1.5'}) / ${isLeaf ? '2.5' : '14.0'}, 0.0, 1.0);
        float instPhase = 0.0;
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          instPhase = instOrigin.x * 0.07 + instOrigin.z * 0.05;
        #endif
        float gust = sin(uTime * ${isLeaf ? '2.1' : '0.85'} + instPhase + transformed.y * 0.18 + transformed.x * 0.25);
        float flutter = ${isLeaf ? 'cos(uTime * 3.8 + instPhase * 1.7 + transformed.z * 0.5) * 0.35' : '0.0'};
        transformed.x += (gust + flutter) * ${swayAmp.toFixed(3)} * hMask * uWindStrength;
        transformed.z += (gust * 0.6 - flutter * 0.5) * ${swayAmp.toFixed(3)} * hMask * uWindStrength;
        // Local flight slipstream & ground downwash deflection (GT 610 friendly, zero CPU loop)
        if (uAirPower > 0.01) {
          vec3 wDelta = instOrigin - uPlayerPos;
          float dXZ = length(wDelta.xz);
          float dY = abs(wDelta.y);
          float zone = smoothstep(26.0, 2.5, dXZ) * smoothstep(22.0, 1.0, dY);
          if (zone > 0.001) {
            vec2 pushDir = dXZ > 0.25 ? (wDelta.xz / dXZ) : vec2(1.0, 0.0);
            vec2 velXZ = uPlayerVel.xz * 0.025;
            float bend = zone * uAirPower * hMask * ${isLeaf ? '1.35' : '0.45'};
            transformed.x += (pushDir.x + velXZ.x) * bend;
            transformed.z += (pushDir.y + velXZ.y) * bend;
            transformed.y -= zone * uAirPower * hMask * ${isLeaf ? '0.32' : '0.06'};
          }
        }`
      );
  };
}

export function buildDetailedForests(
  scene: THREE.Scene,
  tex: ProceduralTextures,
  initialDensity = 0.9
): ForestSystem {
  const group = new THREE.Group();
  const windUniforms: WindUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 1.0 },
    uPlayerPos: { value: new THREE.Vector3(0, 10, 0) },
    uPlayerVel: { value: new THREE.Vector3(0, 0, 0) },
    uAirPower: { value: 0 },
  };

  // Deep lush dark-forest canopy palette with massive density (~4,000 hero trees)
  const speciesSpecs: Array<{
    id: TreeSpecies;
    bark: THREE.CanvasTexture;
    barkN: THREE.CanvasTexture;
    leaf: THREE.CanvasTexture;
    tintA: string;
    tintB: string;
    maxCount: number;
    sway: number;
    castShadow: boolean;
  }> = [
    { id: 'oak', bark: tex.barkOak, barkN: tex.barkOakNormal, leaf: tex.leafOak, tintA: '#3b9e34', tintB: '#6cd13f', maxCount: 680, sway: 0.22, castShadow: true },
    { id: 'pine', bark: tex.barkPine, barkN: tex.barkPineNormal, leaf: tex.leafPine, tintA: '#28752d', tintB: '#4ca83e', maxCount: 780, sway: 0.16, castShadow: true },
    { id: 'tropical', bark: tex.barkAncient, barkN: tex.barkAncientNormal, leaf: tex.leafBroad, tintA: '#329433', tintB: '#65c73f', maxCount: 280, sway: 0.26, castShadow: false },
    { id: 'birch', bark: tex.barkBirch, barkN: tex.barkBirchNormal, leaf: tex.leafBirch, tintA: '#5aad35', tintB: '#9be04c', maxCount: 420, sway: 0.28, castShadow: false },
    { id: 'ancient', bark: tex.barkAncient, barkN: tex.barkAncientNormal, leaf: tex.leafOak, tintA: '#2a7d2b', tintB: '#53ab3b', maxCount: 190, sway: 0.15, castShadow: true },
    { id: 'sapling', bark: tex.barkOak, barkN: tex.barkOakNormal, leaf: tex.leafOak, tintA: '#42a836', tintB: '#7ade47', maxCount: 560, sway: 0.3, castShadow: false },
  ];

  const rng = seededRand(202612);
  const speciesInstances: Array<{
    woodMesh: THREE.InstancedMesh;
    leafMesh: THREE.InstancedMesh;
    baseCount: number;
  }> = [];
  const speciesCounts: Record<TreeSpecies, number> = {
    oak: 0,
    pine: 0,
    tropical: 0,
    birch: 0,
    ancient: 0,
    sapling: 0,
  };

  const treePositions: Array<{ x: number; y: number; z: number; scale: number; species: TreeSpecies }> = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // Place dense trees naturally across the entire 3200m grassy forest world & mountain foothills
  const canPlaceTree = (x: number, z: number, minClearance: number): boolean => {
    if (Math.hypot(x, z) > 1220) return false;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 56) return false;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 84) return false;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 55) return false;
    if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < 54) return false;
    if (Math.hypot(x - HIGHLAND_CENTER.x, z - HIGHLAND_CENTER.z) < 38) return false;
    if (Math.hypot(x + 8, z - 72) < 18) return false; // Spawn sightline corridor
    // Keep waterfall cliff face clear
    if (z < -560 && z > -635 && Math.abs(x) < 42) return false;
    const rx = getRiverCenterX(z);
    if (z > -465 && z < 660 && Math.abs(x - rx) < getRiverWidth(z) + 8) return false;
    if (getPathFactor(x, z) > 0.36) return false;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 1.2 || y > 158) return false;
    const slope = Math.hypot(groundHeightAt(x + 3, z) - y, groundHeightAt(x, z + 3) - y) / 3;
    if (slope > 0.88) return false;

    for (let i = treePositions.length - 1; i >= Math.max(0, treePositions.length - 110); i--) {
      const p = treePositions[i];
      if (Math.hypot(p.x - x, p.z - z) < minClearance) return false;
    }
    return true;
  };

  for (const spec of speciesSpecs) {
    const { woodGeo, leafGeo } = buildSpeciesPrototype(spec.id);

    const woodMat = new THREE.MeshLambertMaterial({
      map: spec.bark,
      vertexColors: true,
    });
    attachWindShader(woodMat, windUniforms, spec.sway * 0.45, false);

    const leafMat = new THREE.MeshLambertMaterial({
      map: spec.leaf,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    attachWindShader(leafMat, windUniforms, spec.sway, true);

    const woodMesh = new THREE.InstancedMesh(woodGeo, woodMat, spec.maxCount);
    const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, spec.maxCount);
    woodMesh.castShadow = spec.castShadow;
    woodMesh.receiveShadow = false;
    leafMesh.castShadow = false;
    leafMesh.receiveShadow = false;

    let placed = 0;
    const minDist = spec.id === 'ancient' ? 12.0 : spec.id === 'sapling' ? 3.2 : 4.8;

    for (let attempt = 0; attempt < spec.maxCount * 9 && placed < spec.maxCount; attempt++) {
      let x = 0;
      let z = 0;

      if (spec.id === 'pine' && rng() < 0.55) {
        // Dense northern pine belt wrapping Mirror Lake and foothills
        x = (rng() - 0.5) * 1850;
        z = -140 - rng() * 920;
      } else if (spec.id === 'ancient') {
        // Whispering Oak Woods + scattered grand cathedral groves
        if (rng() < 0.42) {
          x = 200 + rng() * 520;
          z = -320 + rng() * 620;
        } else {
          x = (rng() - 0.5) * 1650;
          z = (rng() - 0.5) * 1550;
        }
      } else if (spec.id === 'tropical') {
        // Lush broad-crowned trees hugging riverbanks and ponds
        if (rng() < 0.7) {
          z = -440 + rng() * 1020;
          x = getRiverCenterX(z) + (rng() > 0.5 ? 1 : -1) * (getRiverWidth(z) + 10 + rng() * 78);
        } else {
          const a = rng() * Math.PI * 2;
          const r = 60 + rng() * 72;
          x = EMERALD_POND_CENTER.x + Math.cos(a) * r;
          z = EMERALD_POND_CENTER.z + Math.sin(a) * r;
        }
      } else {
        // Thick sprawling forests blanketing all four sides of the valley
        const angle = rng() * Math.PI * 2;
        const rad = 32 + Math.pow(rng(), 0.72) * 1140;
        x = Math.cos(angle) * rad;
        z = Math.sin(angle) * rad;
      }

      if (!canPlaceTree(x, z, minDist)) continue;
      const y = groundHeightAt(x, z);

      const scBase =
        spec.id === 'ancient'
          ? 0.92 + rng() * 0.52
          : spec.id === 'pine'
            ? 0.8 + rng() * 0.65
            : spec.id === 'sapling'
              ? 0.72 + rng() * 0.62
              : 0.84 + rng() * 0.56;
      const sy = scBase * (0.9 + rng() * 0.28);

      dummy.position.set(x, y - 0.35, z);
      dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
      dummy.scale.set(scBase, sy, scBase);
      dummy.updateMatrix();
      woodMesh.setMatrixAt(placed, dummy.matrix);
      leafMesh.setMatrixAt(placed, dummy.matrix);

      color.set(spec.tintA).lerp(new THREE.Color(spec.tintB), rng());
      leafMesh.setColorAt(placed, color);

      treePositions.push({ x, y, z, scale: scBase, species: spec.id });
      placed++;
    }

    const visCount = Math.max(1, Math.floor(placed * initialDensity));
    woodMesh.count = visCount;
    leafMesh.count = visCount;
    woodMesh.computeBoundingSphere();
    leafMesh.computeBoundingSphere();
    group.add(woodMesh);
    group.add(leafMesh);
    speciesInstances.push({ woodMesh, leafMesh, baseCount: placed });
    speciesCounts[spec.id] = placed;
  }

  // === FOREST & MEADOW UNDERSTORY: 3D GRASS BLADES, WILDFLOWERS, BUSHES, FERNS, LOGS ===
  const understoryMeshes: Array<{ mesh: THREE.InstancedMesh; baseCount: number }> = [];

  // 1. Vibrant sunlit emerald 3D instanced grass blade tufts
  const grassGeo = buildGrassTuftGeo();
  const grassMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachWindShader(grassMat, windUniforms, 0.22, true);
  const maxGrass = 4200;
  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, maxGrass);
  let gPlaced = 0;
  for (let i = 0; i < maxGrass * 1.4 && gPlaced < maxGrass; i++) {
    let x = 0;
    let z = 0;
    if (treePositions.length > 0 && rng() < 0.45) {
      const t = treePositions[Math.floor(rng() * treePositions.length)];
      if (Math.hypot(t.x, t.z) > 840) continue;
      const a = rng() * Math.PI * 2;
      const r = 1.4 + rng() * 14;
      x = t.x + Math.cos(a) * r;
      z = t.z + Math.sin(a) * r;
    } else {
      x = (rng() - 0.5) * 920;
      z = (rng() - 0.5) * 920;
    }
    if (getPathFactor(x, z) > 0.4) continue;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 74) continue;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 46) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.6) continue;
    const s = 0.78 + rng() * 1.05;
    dummy.position.set(x, y - 0.08, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s * 1.2, s, s * 1.2);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(gPlaced, dummy.matrix);
    color.set('#359e2e').lerp(new THREE.Color('#74d93f'), rng());
    grassMesh.setColorAt(gPlaced, color);
    gPlaced++;
  }
  grassMesh.count = Math.floor(gPlaced * initialDensity);
  grassMesh.computeBoundingSphere();
  grassMesh.userData.isGrass = true;
  group.add(grassMesh);
  understoryMeshes.push({ mesh: grassMesh, baseCount: gPlaced });

  // 2. Vivid meadow wildflowers (pop crisply against lush sunlit turf!)
  const { stemGeo, bloomGeo } = buildWildflowerGeo();
  const stemMat = new THREE.MeshLambertMaterial({ color: '#338c2e' });
  const bloomMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  attachWindShader(stemMat, windUniforms, 0.18, true);
  attachWindShader(bloomMat, windUniforms, 0.18, true);
  const maxFlowers = 1400;
  const flowerStemMesh = new THREE.InstancedMesh(stemGeo, stemMat, maxFlowers);
  const flowerBloomMesh = new THREE.InstancedMesh(bloomGeo, bloomMat, maxFlowers);
  const flowerPalette = ['#dc2626', '#eab308', '#fef3c7', '#38bdf8', '#f97316', '#f472b6'];
  let flPlaced = 0;
  for (let i = 0; i < maxFlowers * 1.5 && flPlaced < maxFlowers; i++) {
    const x = (rng() - 0.5) * 760;
    const z = (rng() - 0.5) * 760;
    if (getPathFactor(x, z) > 0.36) continue;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 76) continue;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 48) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.9) continue;
    const s = 0.78 + rng() * 0.78;
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    flowerStemMesh.setMatrixAt(flPlaced, dummy.matrix);
    flowerBloomMesh.setMatrixAt(flPlaced, dummy.matrix);
    color.set(flowerPalette[Math.floor(rng() * flowerPalette.length)]);
    flowerBloomMesh.setColorAt(flPlaced, color);
    flPlaced++;
  }
  flowerStemMesh.count = Math.floor(flPlaced * initialDensity);
  flowerBloomMesh.count = Math.floor(flPlaced * initialDensity);
  flowerStemMesh.computeBoundingSphere();
  flowerBloomMesh.computeBoundingSphere();
  flowerStemMesh.userData.isGrass = true;
  flowerBloomMesh.userData.isGrass = true;
  group.add(flowerStemMesh);
  group.add(flowerBloomMesh);
  understoryMeshes.push({ mesh: flowerStemMesh, baseCount: flPlaced });
  understoryMeshes.push({ mesh: flowerBloomMesh, baseCount: flPlaced });

  // 3. Vibrant leafy meadow bushes (5.3x fewer tris!)
  const bushParts: THREE.BufferGeometry[] = [];
  const bushOffsets: Array<[number, number, number, number]> = [
    [0, 0.72, 0, 1.08],
    [0.72, 0.52, 0.34, 0.8],
    [-0.68, 0.5, -0.34, 0.78],
  ];
  for (const [bx, by, bz, br] of bushOffsets) {
    const s = new THREE.IcosahedronGeometry(br, 0);
    s.scale(1.15, 0.82, 1.15);
    s.translate(bx, by, bz);
    bushParts.push(s);
  }
  const bushGeo = normalizeForMerge(bushParts);
  const bushMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: tex.grassMap,
  });
  const maxBushes = 520;
  const bushMesh = new THREE.InstancedMesh(bushGeo, bushMat, maxBushes);
  bushMesh.castShadow = false;
  bushMesh.receiveShadow = false;
  let bPlaced = 0;
  for (let i = 0; i < maxBushes * 2 && bPlaced < maxBushes; i++) {
    let x = 0;
    let z = 0;
    if (treePositions.length > 0 && rng() < 0.62) {
      const t = treePositions[Math.floor(rng() * treePositions.length)];
      if (Math.hypot(t.x, t.z) > 900) continue;
      const a = rng() * Math.PI * 2;
      const r = 2.6 + rng() * 12;
      x = t.x + Math.cos(a) * r;
      z = t.z + Math.sin(a) * r;
    } else {
      x = (rng() - 0.5) * 960;
      z = (rng() - 0.5) * 960;
    }
    if (getPathFactor(x, z) > 0.35) continue;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 40) continue;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 76) continue;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 48) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 1.0) continue;
    const s = 0.72 + rng() * 0.98;
    dummy.position.set(x, y - 0.16, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.95 + rng() * 0.3), s, s * (0.95 + rng() * 0.3));
    dummy.updateMatrix();
    bushMesh.setMatrixAt(bPlaced, dummy.matrix);
    color.set('#2e8f2c').lerp(new THREE.Color('#61c43a'), rng());
    bushMesh.setColorAt(bPlaced, color);
    bPlaced++;
  }
  bushMesh.count = Math.floor(bPlaced * initialDensity);
  bushMesh.computeBoundingSphere();
  group.add(bushMesh);
  understoryMeshes.push({ mesh: bushMesh, baseCount: bPlaced });

  // 4. Radiating lush forest ferns around tree bases
  const fernParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.PlaneGeometry(1.25, 2.3, 1, 1);
    f.translate(0, 1.05, 0);
    f.rotateX(0.95);
    f.rotateY((i / 4) * Math.PI * 2);
    fernParts.push(f);
  }
  const fernGeo = normalizeForMerge(fernParts);
  const fernMat = new THREE.MeshLambertMaterial({
    map: tex.leafFern,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });
  attachWindShader(fernMat, windUniforms, 0.14, true);
  const maxFerns = 860;
  const fernMesh = new THREE.InstancedMesh(fernGeo, fernMat, maxFerns);
  let fPlaced = 0;
  for (let i = 0; i < maxFerns && treePositions.length > 0; i++) {
    const t = treePositions[Math.floor(rng() * treePositions.length)];
    if (Math.hypot(t.x, t.z) > 840) continue;
    const a = rng() * Math.PI * 2;
    const r = 1.6 + rng() * 6.8;
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.8) continue;
    const s = 0.65 + rng() * 0.82;
    dummy.position.set(x, y - 0.05, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    fernMesh.setMatrixAt(fPlaced, dummy.matrix);
    color.set('#33942c').lerp(new THREE.Color('#6ec93b'), rng());
    fernMesh.setColorAt(fPlaced, color);
    fPlaced++;
  }
  fernMesh.count = Math.floor(fPlaced * initialDensity);
  fernMesh.computeBoundingSphere();
  group.add(fernMesh);
  understoryMeshes.push({ mesh: fernMesh, baseCount: fPlaced });

  // 5. Fallen moss-covered forest logs
  const logGeo = makeBranchGeo(
    [new THREE.Vector3(-2.8, 0.1, 0), new THREE.Vector3(0, 0.25, 0.22), new THREE.Vector3(2.9, 0.05, -0.15)],
    0.42,
    0.28,
    5,
    4,
    0.08,
    4,
    0.6
  );
  const logMat = new THREE.MeshLambertMaterial({
    map: tex.barkAncient,
    vertexColors: true,
  });
  const maxLogs = 180;
  const logMesh = new THREE.InstancedMesh(logGeo, logMat, maxLogs);
  logMesh.castShadow = false;
  logMesh.receiveShadow = false;
  let lPlaced = 0;
  for (let i = 0; i < maxLogs && treePositions.length > 0; i++) {
    const t = treePositions[Math.floor(rng() * treePositions.length)];
    if (Math.hypot(t.x, t.z) > 880) continue;
    const a = rng() * Math.PI * 2;
    const x = t.x + Math.cos(a) * (3.2 + rng() * 6.5);
    const z = t.z + Math.sin(a) * (3.2 + rng() * 6.5);
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 1.0) continue;
    const s = 0.75 + rng() * 0.85;
    dummy.position.set(x, y + 0.18, z);
    dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    logMesh.setMatrixAt(lPlaced, dummy.matrix);
    lPlaced++;
  }
  logMesh.count = Math.floor(lPlaced * initialDensity);
  logMesh.computeBoundingSphere();
  group.add(logMesh);
  understoryMeshes.push({ mesh: logMesh, baseCount: lPlaced });

  // 6. Woodland mushroom clusters tucked around tree roots & mossy logs
  const mushCapGeo = new THREE.SphereGeometry(0.24, 5, 3, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const mushMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const maxMush = 240;
  const mushMesh = new THREE.InstancedMesh(mushCapGeo, mushMat, maxMush);
  let mPlaced = 0;
  for (let i = 0; i < maxMush && treePositions.length > 0; i++) {
    const t = treePositions[Math.floor(rng() * treePositions.length)];
    if (Math.hypot(t.x, t.z) > 650) continue;
    const a = rng() * Math.PI * 2;
    const r = 1.1 + rng() * 3.8;
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.9) continue;
    dummy.position.set(x, y + 0.14, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    const s = 0.65 + rng() * 1.15;
    dummy.scale.set(s, s * 0.72, s);
    dummy.updateMatrix();
    mushMesh.setMatrixAt(mPlaced, dummy.matrix);
    color.set(rng() > 0.4 ? '#d4b282' : '#d63e2f');
    mushMesh.setColorAt(mPlaced, color);
    mPlaced++;
  }
  mushMesh.count = Math.floor(mPlaced * initialDensity);
  mushMesh.computeBoundingSphere();
  group.add(mushMesh);
  understoryMeshes.push({ mesh: mushMesh, baseCount: mPlaced });

  // 7. Small mossy stones & trail pebbles for rich ground-level micro-detail
  const pebbleGeo = new THREE.DodecahedronGeometry(0.45, 0);
  const pebbleMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex.rockMap });
  const maxPebbles = 520;
  const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, maxPebbles);
  let pbPlaced = 0;
  for (let i = 0; i < maxPebbles * 1.3 && pbPlaced < maxPebbles; i++) {
    const x = (rng() - 0.5) * 820;
    const z = (rng() - 0.5) * 820;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 0.2) continue;
    const s = 0.55 + rng() * 1.35;
    dummy.position.set(x, y + s * 0.08, z);
    dummy.rotation.set(rng() * 0.8, rng() * Math.PI * 2, rng() * 0.8);
    dummy.scale.set(s * 1.25, s * 0.52, s * (0.85 + rng() * 0.4));
    dummy.updateMatrix();
    pebbleMesh.setMatrixAt(pbPlaced, dummy.matrix);
    color.set('#7a8275').lerp(new THREE.Color('#4f7a44'), rng() * 0.55);
    pebbleMesh.setColorAt(pbPlaced, color);
    pbPlaced++;
  }
  pebbleMesh.count = Math.floor(pbPlaced * initialDensity);
  pebbleMesh.computeBoundingSphere();
  group.add(pebbleMesh);
  understoryMeshes.push({ mesh: pebbleMesh, baseCount: pbPlaced });

  // 8. Weathered tree stumps around clearings & village
  const stumpGeo = new THREE.CylinderGeometry(0.68, 0.98, 1.35, 6);
  stumpGeo.translate(0, 0.55, 0);
  const stumpMat = new THREE.MeshLambertMaterial({
    map: tex.barkOak,
  });
  const maxStumps = 110;
  const stumpMesh = new THREE.InstancedMesh(stumpGeo, stumpMat, maxStumps);
  stumpMesh.castShadow = false;
  stumpMesh.receiveShadow = false;
  let stPlaced = 0;
  for (let i = 0; i < maxStumps * 2 && stPlaced < maxStumps; i++) {
    const x = (rng() - 0.5) * 900;
    const z = (rng() - 0.5) * 900;
    if (getPathFactor(x, z) > 0.36) continue;
    if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < 30) continue;
    if (Math.hypot(x - MIRROR_LAKE_CENTER.x, z - MIRROR_LAKE_CENTER.z) < 76) continue;
    if (Math.hypot(x - EMERALD_POND_CENTER.x, z - EMERALD_POND_CENTER.z) < 48) continue;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 1.0) continue;
    const s = 0.72 + rng() * 0.75;
    dummy.position.set(x, y - 0.14, z);
    dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
    dummy.scale.set(s, s * (0.75 + rng() * 0.55), s);
    dummy.updateMatrix();
    stumpMesh.setMatrixAt(stPlaced, dummy.matrix);
    stPlaced++;
  }
  stumpMesh.count = Math.floor(stPlaced * initialDensity);
  stumpMesh.computeBoundingSphere();
  group.add(stumpMesh);
  understoryMeshes.push({ mesh: stumpMesh, baseCount: stPlaced });

  // === 360° DISTANT LOD CANOPY BELT (blankets foothills 320m - 1280m in lush sunlit forest greens) ===
  const distantCards: THREE.BufferGeometry[] = [];
  distantCards.push(...makeLeafClusterGeo(new THREE.Vector3(0, 12, 0), 21, 21, 0, 0, 0, 0.96, true));
  const distGeo = normalizeForMerge(distantCards);
  const distMat = new THREE.MeshLambertMaterial({
    map: tex.leafPine,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  const distCount = 1900;
  const distMesh = new THREE.InstancedMesh(distGeo, distMat, distCount);
  let dPlaced = 0;
  for (let i = 0; i < distCount * 3 && dPlaced < distCount; i++) {
    const a = rng() * Math.PI * 2;
    const r = 320 + rng() * 960;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = groundHeightAt(x, z);
    if (y < WATER_LEVEL + 2 || y > 185) continue;
    const s = 0.85 + rng() * 1.05;
    dummy.position.set(x, y - 1.2, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s, s * (0.9 + rng() * 0.45), s);
    dummy.updateMatrix();
    distMesh.setMatrixAt(dPlaced, dummy.matrix);
    color.set('#2d822e').lerp(new THREE.Color('#5ab83f'), rng());
    distMesh.setColorAt(dPlaced, color);
    dPlaced++;
  }
  distMesh.count = Math.floor(dPlaced * initialDensity);
  distMesh.computeBoundingSphere();
  group.add(distMesh);
  understoryMeshes.push({ mesh: distMesh, baseCount: dPlaced });

  scene.add(group);

  const totalTrees = Object.values(speciesCounts).reduce((a, b) => a + b, 0);

  // Build compact solid trunk collider list (skip saplings so players glide cleanly past bushes)
  const treeColliders: TreeCollider[] = [];
  for (const tp of treePositions) {
    if (tp.species === 'sapling') continue;
    const baseR =
      tp.species === 'ancient'
        ? 1.75
        : tp.species === 'oak'
          ? 1.05
          : tp.species === 'tropical'
            ? 0.95
            : 0.72;
    const baseH =
      tp.species === 'ancient' ? 21 : tp.species === 'pine' ? 19 : tp.species === 'birch' ? 15 : 14;
    treeColliders.push({
      x: tp.x,
      y: tp.y,
      z: tp.z,
      r: baseR * tp.scale,
      h: baseH * tp.scale,
    });
  }

  return {
    group,
    windUniforms,
    totalTrees,
    speciesCounts,
    understoryCount: gPlaced + flPlaced + bPlaced + fPlaced + lPlaced + mPlaced + pbPlaced + stPlaced,
    treeColliders,
    setDensity: (density: number) => {
      const d = THREE.MathUtils.clamp(density, 0.25, 1.0);
      for (const s of speciesInstances) {
        const cnt = Math.max(1, Math.floor(s.baseCount * d));
        s.woodMesh.count = cnt;
        s.leafMesh.count = cnt;
      }
      for (const u of understoryMeshes) {
        if (!u.mesh.userData.isGrass) {
          u.mesh.count = Math.max(1, Math.floor(u.baseCount * d));
        }
      }
    },
    setGrassDensity: (density: number) => {
      const d = THREE.MathUtils.clamp(density, 0.2, 1.0);
      for (const u of understoryMeshes) {
        if (u.mesh.userData.isGrass) {
          u.mesh.count = Math.max(1, Math.floor(u.baseCount * d));
        }
      }
    },
    setDrawDistance: (dist: number) => {
      distMesh.visible = dist >= 1000;
    },
  };
}
