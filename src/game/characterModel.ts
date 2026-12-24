import * as THREE from 'three';
import { CharacterAppearance, FormDef, FormId, HairStyleId } from './types';
import { FORM_LIST } from './data';
import { getCharacterTextureSet } from './characterTextures';
import { applyAnimeOutlineToObject, getCharacterOutlineMaterial } from './outlineShader';

export interface CharacterRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  clavicleL: THREE.Group;
  clavicleR: THREE.Group;
  armL: THREE.Group;
  forearmL: THREE.Group;
  handL: THREE.Group;
  armR: THREE.Group;
  forearmR: THREE.Group;
  handR: THREE.Group;
  legL: THREE.Group;
  shinL: THREE.Group;
  footL: THREE.Group;
  legR: THREE.Group;
  shinR: THREE.Group;
  footR: THREE.Group;
  // Facial animation handles
  eyeL: THREE.Group;
  eyeR: THREE.Group;
  irisL: THREE.Mesh;
  irisR: THREE.Mesh;
  eyelidTopL: THREE.Mesh;
  eyelidTopR: THREE.Mesh;
  eyelidBotL: THREE.Mesh;
  eyelidBotR: THREE.Mesh;
  browL: THREE.Group;
  browR: THREE.Group;
  mouthGroup: THREE.Group;
  mouthOpen: THREE.Mesh;
  // Hair & secondary cloth physics handles
  hairGroup: THREE.Group;
  hairBaseLayer: THREE.Group;
  hairTransformLayer: THREE.Group;
  hairLocks: THREE.Object3D[];
  sashTailL?: THREE.Group;
  sashTailR?: THREE.Group;
  capeSegs: THREE.Group[];
  wingsGroup?: THREE.Group;
  // Aura & VFX handles
  auraGroup: THREE.Group;
  auraWisps: THREE.Mesh[];
  auraRings: THREE.Mesh[];
  auraCurls: THREE.Mesh[];
  lightningGroup: THREE.Group;
  shieldMesh: THREE.Mesh;
  // Material handles
  hairMat: THREE.MeshLambertMaterial;
  eyeMat: THREE.MeshBasicMaterial;
  primaryMat: THREE.MeshLambertMaterial;
  secondaryMat: THREE.MeshLambertMaterial;
  accentMat: THREE.MeshLambertMaterial;
  skinMat: THREE.MeshLambertMaterial;
  auraMat: THREE.MeshBasicMaterial;
  // Animation runtime state (zero-GC)
  baseAppearance: CharacterAppearance;
  currentForm: FormId;
  blinkTimer: number;
  blinkPhase: number;
  basePelvisY: number;
  lastAnimTime: number;
  smoothYawVel: number;
}

export interface AnimateOptions {
  dt?: number;
  charging?: boolean;
  boosting?: boolean;
  form?: FormId;
  velocity?: THREE.Vector3;
  lookYaw?: number;
  lookPitch?: number;
  talking?: boolean;
  simplified?: boolean;
}

let _charVeinTex: THREE.CanvasTexture | null = null;
let _charCurlTex: THREE.CanvasTexture | null = null;

/** Inject shared procedural curling-flame & power-vein textures into character auras */
export function setCharacterEnergyTextures(
  veinTex: THREE.CanvasTexture,
  curlTex: THREE.CanvasTexture
) {
  _charVeinTex = veinTex;
  _charCurlTex = curlTex;
}

function damp(cur: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-lambda * Math.min(dt, 0.08)));
}

function makeMesh(geo: THREE.BufferGeometry, mat: THREE.Material, castShadow = true, receiveShadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

// Sculpted tapered curved anime hair strand (diamond cross-section with curved ridge, NOT a cone!)
function makeHairStrandGeo(
  length: number,
  width: number,
  thickness: number,
  curveX: number,
  curveY: number,
  curveZ: number,
  segments = 6,
  twist = 0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringVerts = 6; // Sculpted hexagon/diamond blade profile for crisp anime highlights

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    // Slight fullness near root-mid, tapering smoothly to a razor-crisp tip (clamp >= 0 to prevent float NaN!)
    const profile = t < 0.18 ? 0.85 + (t / 0.18) * 0.2 : Math.pow(Math.max(0, 1 - (t - 0.18) / 0.82), 0.88);
    const w = width * Math.max(0.015, profile);
    const th = thickness * Math.max(0.015, profile);

    const cx = curveX * t * t;
    const cy = length * t + curveY * t * t;
    const cz = curveZ * t * t;
    const rot = twist * t;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    // 6-point sculpted lock profile (central ridge creates realistic dual anime highlights)
    const pts: Array<[number, number]> = [
      [0, th * 1.15],
      [w * 0.82, th * 0.3],
      [w * 0.55, -th * 0.72],
      [0, -th * 0.92],
      [-w * 0.55, -th * 0.72],
      [-w * 0.82, th * 0.3],
    ];
    for (let j = 0; j < ringVerts; j++) {
      const px = pts[j][0];
      const pz = pts[j][1];
      const rx = px * cosR - pz * sinR;
      const rz = px * sinR + pz * cosR;
      positions.push(cx + rx, cy, cz + rz);
      uvs.push(j / ringVerts, t);
    }
  }

  for (let i = 0; i < segments; i++) {
    const row = i * ringVerts;
    const next = (i + 1) * ringVerts;
    for (let j = 0; j < ringVerts; j++) {
      const nj = (j + 1) % ringVerts;
      indices.push(row + j, next + j, row + nj);
      indices.push(row + nj, next + j, next + nj);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted anatomical limb using LatheGeometry profile with muscle swells & joint tapers
function makeAnatomicalLimb(
  profile: Array<[number, number]>,
  radialSegs = 14,
  scaleX = 1.0,
  scaleZ = 1.0
): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  if (scaleX !== 1.0 || scaleZ !== 1.0) geo.scale(scaleX, 1, scaleZ);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted anime warrior head with cheeks, jawline, chin, brow ridge & cranium contour
function makeSculptedHeadGeo(isFem: boolean): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.118, 22, 18);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Natural head height/width ratio
    x *= isFem ? 0.87 : 0.91;
    y *= 1.11;
    z *= 0.98;

    // Slight occipital cranium fullness in the back
    if (z < 0 && y > -0.02) {
      z *= 1.08;
    }

    // Brow ridge protrusion
    if (y > 0.015 && y < 0.055 && z > 0.05) {
      z += 0.008 * (1 - Math.min(1, Math.abs(x) / 0.085));
    }

    // Soft eye socket concavity so 3D eyes nestle naturally inside the skull
    if (y > -0.02 && y < 0.032 && z > 0.065) {
      const eyeDistL = Math.hypot(x + 0.039, y - 0.006);
      const eyeDistR = Math.hypot(x - 0.039, y - 0.006);
      const d = Math.min(eyeDistL, eyeDistR);
      if (d < 0.032) {
        z -= Math.cos((d / 0.032) * (Math.PI * 0.5)) * 0.013;
      }
    }

    // Subtle cheekbone fullness
    if (y > -0.05 && y < -0.005 && z > 0.04) {
      const cheek = Math.exp(-Math.pow((Math.abs(x) - 0.056) / 0.028, 2));
      x += Math.sign(x) * cheek * 0.006;
      z += cheek * 0.006;
    }

    // Taper lower face into sharp, heroic anime jawline & chin
    if (y < -0.015) {
      const t = THREE.MathUtils.clamp((-0.015 - y) / 0.115, 0, 1);
      const jawTaper = isFem ? 0.58 : 0.52;
      x *= 1 - t * jawTaper;
      // Forward chin projection
      if (z > 0) {
        z += t * (1 - t) * 0.022;
        if (t > 0.65) {
          y -= (t - 0.65) * 0.026 * Math.max(0, 1 - Math.abs(x) / 0.045);
        }
      } else {
        // Tuck back under jaw cleanly toward neck
        z *= 1 - t * 0.36;
      }
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Sculpted hand with palm, thumb, and 4 articulated curled martial-arts fingers
function buildSculptedHand(
  side: -1 | 1,
  skinMat: THREE.Material,
  gloveMat: THREE.Material,
  gloveStyle: string
): THREE.Group {
  const hand = new THREE.Group();
  const isGloved = gloveStyle === 'gauntlets';
  const isFingerless = gloveStyle === 'fingerless';
  const palmMat = isGloved || isFingerless ? gloveMat : skinMat;
  const tipMat = isGloved ? gloveMat : skinMat;

  // Tapered palm
  const palm = makeMesh(new THREE.BoxGeometry(0.068, 0.072, 0.032), palmMat, true, true);
  palm.scale.set(1.0, 1.0, 0.92);
  palm.position.set(0, -0.034, 0);
  hand.add(palm);

  // Knuckle ridge bevel
  const knuckles = makeMesh(new THREE.CylinderGeometry(0.014, 0.014, 0.068, 8), palmMat, false, true);
  knuckles.rotation.z = Math.PI / 2;
  knuckles.position.set(0, -0.068, 0.004);
  hand.add(knuckles);

  // 4 individual fingers (curled in natural relaxed martial readiness!)
  const fingerLens = [0.056, 0.064, 0.06, 0.048];
  const fingerXs = [-0.024, -0.008, 0.008, 0.023];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Group();
    f.position.set(side * fingerXs[i], -0.068, 0.002);
    f.rotation.x = 0.42 + i * 0.05; // Natural inward curl
    const seg1 = makeMesh(
      new THREE.CapsuleGeometry(0.0072, fingerLens[i] * 0.46, 4, 6),
      isFingerless ? gloveMat : tipMat,
      false,
      false
    );
    seg1.position.y = -fingerLens[i] * 0.34;
    f.add(seg1);
    const seg2 = makeMesh(
      new THREE.CapsuleGeometry(0.0063, fingerLens[i] * 0.38, 4, 6),
      tipMat,
      false,
      false
    );
    seg2.position.set(0, -fingerLens[i] * 0.68, 0.011);
    seg2.rotation.x = 0.58;
    f.add(seg2);
    hand.add(f);
  }

  // Opposable thumb angled forward across palm edge
  const thumb = new THREE.Group();
  thumb.position.set(-side * 0.036, -0.036, 0.012);
  thumb.rotation.set(0.32, side * 0.48, -side * 0.38);
  const tSeg = makeMesh(new THREE.CapsuleGeometry(0.0082, 0.036, 4, 6), tipMat, false, false);
  tSeg.position.y = -0.02;
  thumb.add(tSeg);
  hand.add(thumb);

  return hand;
}

// Sculpted detailed boot with cuff, ankle strap, heel, contoured upper & treaded sole
function buildSculptedBoot(
  bootStyle: string,
  secondaryMat: THREE.Material,
  accentMat: THREE.Material,
  darkMat: THREE.Material
): THREE.Group {
  const boot = new THREE.Group();

  // Contoured ankle & upper vamp
  const upperGeo = makeAnatomicalLimb(
    [
      [0.048, -0.055],
      [0.052, -0.02],
      [0.046, 0.04],
      [0.054, 0.13],
      [0.064, 0.22],
      [0.066, 0.27],
    ],
    14,
    0.94,
    1.12
  );
  const upper = makeMesh(upperGeo, secondaryMat, true, true);
  boot.add(upper);

  // Boot cuff trim / shin plate
  const cuff = makeMesh(
    new THREE.CylinderGeometry(0.071, 0.067, bootStyle === 'armored' ? 0.095 : 0.042, 14),
    bootStyle === 'cyber' || bootStyle === 'armored' ? accentMat : darkMat,
    true,
    true
  );
  cuff.position.y = 0.245;
  cuff.scale.set(0.95, 1, 1.08);
  boot.add(cuff);

  // Center lacing / shin seam stripe
  const stripe = makeMesh(new THREE.BoxGeometry(0.022, 0.22, 0.018), accentMat, false, true);
  stripe.position.set(0, 0.11, 0.062);
  boot.add(stripe);

  // Sculpted foot vamp & rounded armored toe cap
  const footBox = makeMesh(new THREE.CapsuleGeometry(0.048, 0.118, 6, 12), secondaryMat, true, true);
  footBox.rotation.x = Math.PI / 2;
  footBox.scale.set(1.06, 1.0, 0.72);
  footBox.position.set(0, -0.046, 0.058);
  boot.add(footBox);

  // Thick rubber/leather sole flush at bottom (y = -0.098 relative to ankle pivot)
  const sole = makeMesh(new THREE.BoxGeometry(0.098, 0.028, 0.238), darkMat, true, true);
  sole.position.set(0, -0.082, 0.058);
  boot.add(sole);

  // Toe cap accent guard
  if (bootStyle === 'armored' || bootStyle === 'cyber' || bootStyle === 'martial') {
    const toeCap = makeMesh(new THREE.SphereGeometry(0.048, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), accentMat, false, true);
    toeCap.rotation.x = Math.PI * 0.38;
    toeCap.scale.set(1.04, 0.85, 0.65);
    toeCap.position.set(0, -0.052, 0.132);
    boot.add(toeCap);
  }

  return boot;
}

// Layered multi-strand 3D anime hair builder + transformation flare layer
function buildHairSystem(
  style: HairStyleId,
  lengthScale: number,
  hairMat: THREE.Material
): {
  hairGroup: THREE.Group;
  hairBaseLayer: THREE.Group;
  hairTransformLayer: THREE.Group;
  hairLocks: THREE.Object3D[];
} {
  const hairGroup = new THREE.Group();
  const hairBaseLayer = new THREE.Group();
  const hairTransformLayer = new THREE.Group();
  const hairLocks: THREE.Object3D[] = [];
  hairGroup.add(hairBaseLayer);
  hairGroup.add(hairTransformLayer);
  hairTransformLayer.visible = false;

  // Natural contoured scalp under-layer so zero skull shows between strands
  const scalp = makeMesh(
    new THREE.SphereGeometry(0.118, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.68),
    hairMat,
    true,
    true
  );
  scalp.scale.set(0.95, 1.07, 1.03);
  scalp.position.set(0, 0.015, -0.008);
  hairBaseLayer.add(scalp);

  const addStrand = (
    target: THREE.Group,
    pos: [number, number, number],
    rot: [number, number, number],
    len: number,
    w: number,
    th: number,
    cx: number,
    cy: number,
    cz: number,
    twist = 0,
    trackSway = false
  ) => {
    const geo = makeHairStrandGeo(len * lengthScale, w, th, cx, cy, cz, 6, twist);
    const mesh = makeMesh(geo, hairMat, true, true);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    target.add(mesh);
    if (trackSway) hairLocks.push(mesh);
  };

  // Universal natural hairline framing bangs & sideburns (every warrior looks sculpted up close!)
  addStrand(hairBaseLayer, [-0.056, 0.092, 0.068], [2.42, -0.18, 0.22], 0.125, 0.025, 0.013, -0.015, -0.01, 0.015, 0.15, true);
  addStrand(hairBaseLayer, [-0.022, 0.098, 0.08], [2.52, -0.06, 0.08], 0.11, 0.022, 0.011, 0.01, -0.008, 0.018, -0.1, true);
  addStrand(hairBaseLayer, [0.024, 0.096, 0.078], [2.48, 0.08, -0.11], 0.118, 0.024, 0.012, 0.012, -0.008, 0.018, 0.1, true);
  addStrand(hairBaseLayer, [0.058, 0.088, 0.066], [2.4, 0.2, -0.25], 0.132, 0.026, 0.013, 0.016, -0.012, 0.012, -0.15, true);
  // Temple sideburns framing cheekbones
  addStrand(hairBaseLayer, [-0.096, 0.035, 0.025], [2.88, -0.15, 0.26], 0.155, 0.026, 0.014, 0.02, -0.01, 0.022, 0.2, true);
  addStrand(hairBaseLayer, [0.096, 0.035, 0.025], [2.88, 0.15, -0.26], 0.155, 0.026, 0.014, -0.02, -0.01, 0.022, -0.2, true);

  // Normalize legacy aliases into our 7 rich styles
  const normalized: HairStyleId =
    style === 'wild'
      ? 'longspiky'
      : style === 'flowing'
        ? 'straight'
        : style === 'twin'
          ? 'layered'
          : style === 'crest'
            ? 'messy'
            : style === 'short'
              ? 'medium'
              : style;

  if (normalized === 'spiky' || normalized === 'longspiky') {
    const k = normalized === 'longspiky' ? 1.32 : 1.0;
    // Primary iconic multi-tier asymmetric sculpted warrior spikes
    // Left crown sweep
    addStrand(hairBaseLayer, [-0.04, 0.085, -0.01], [-0.25, 0.2, 0.95], 0.24 * k, 0.056, 0.032, -0.025, 0.02, -0.035, 0.28, true);
    addStrand(hairBaseLayer, [-0.06, 0.06, -0.02], [-0.15, 0.1, 1.28], 0.27 * k, 0.06, 0.034, -0.03, 0.015, -0.04, 0.2, true);
    addStrand(hairBaseLayer, [-0.065, 0.03, -0.045], [-0.35, -0.1, 1.52], 0.24 * k, 0.054, 0.03, -0.015, 0.01, -0.05, 0.12, true);
    // Right crown sweep (asymmetric lengths!)
    addStrand(hairBaseLayer, [0.042, 0.088, -0.01], [-0.28, -0.18, -0.88], 0.22 * k, 0.054, 0.03, 0.025, 0.02, -0.03, -0.25, true);
    addStrand(hairBaseLayer, [0.062, 0.058, -0.025], [-0.18, -0.08, -1.22], 0.26 * k, 0.058, 0.033, 0.028, 0.012, -0.045, -0.18, true);
    addStrand(hairBaseLayer, [0.064, 0.028, -0.045], [-0.38, 0.1, -1.48], 0.23 * k, 0.052, 0.029, 0.015, 0.008, -0.048, -0.1, true);
    // Center high crest & rear fan
    addStrand(hairBaseLayer, [0.005, 0.1, -0.015], [-0.52, 0.06, 0.14], 0.27 * k, 0.06, 0.036, 0.018, 0.01, -0.055, 0.2, true);
    addStrand(hairBaseLayer, [-0.02, 0.095, -0.045], [-0.92, 0.1, 0.22], 0.26 * k, 0.058, 0.034, -0.012, 0.0, -0.06, 0.1, true);
    addStrand(hairBaseLayer, [0.024, 0.09, -0.055], [-1.05, -0.12, -0.22], 0.25 * k, 0.056, 0.032, 0.012, 0.0, -0.058, -0.1, true);
    // Lower nape spikes
    for (let i = -2; i <= 2; i++) {
      addStrand(
        hairBaseLayer,
        [i * 0.035, 0.015, -0.088],
        [-2.05 - Math.abs(i) * 0.1, i * 0.18, -i * 0.16],
        (0.18 + (2 - Math.abs(i)) * 0.025) * k,
        0.046,
        0.024,
        i * 0.012,
        -0.01,
        -0.04,
        i * 0.08,
        true
      );
    }
    if (normalized === 'longspiky') {
      // Wild flowing waist-grazing lower locks for long spiky style
      for (let i = -2; i <= 2; i++) {
        addStrand(
          hairBaseLayer,
          [i * 0.042, 0.0, -0.095],
          [-2.62, i * 0.14, -i * 0.1],
          0.38 - Math.abs(i) * 0.04,
          0.052,
          0.025,
          i * 0.025,
          0,
          -0.075,
          i * 0.12,
          true
        );
      }
    }
  } else if (normalized === 'layered') {
    // Swept multi-layer samurai/warrior silhouette with twin wing accents
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      if (Math.cos(a) > 0.7) continue; // Keep forehead open for bangs
      const x = Math.sin(a) * 0.078;
      const z = Math.cos(a) * 0.082 - 0.01;
      addStrand(
        hairBaseLayer,
        [x, 0.055, z],
        [-2.15 - Math.cos(a) * 0.3, a * 0.25, -Math.sin(a) * 0.45],
        0.26 + (i % 2) * 0.05,
        0.048,
        0.022,
        Math.sin(a) * 0.04,
        0,
        -0.04,
        0.15,
        true
      );
    }
    // Swept-back upper feathered layers
    for (let i = -1; i <= 1; i++) {
      addStrand(hairBaseLayer, [i * 0.036, 0.105, -0.01], [-0.95, 0, -i * 0.35], 0.22, 0.05, 0.025, i * 0.03, 0, -0.05, 0.1, true);
    }
  } else if (normalized === 'medium') {
    // Clean athletic medium-length layered locks
    for (let i = 0; i < 10; i++) {
      const a = Math.PI * 0.3 + (i / 9) * Math.PI * 1.4;
      const x = Math.sin(a) * 0.08;
      const z = -Math.cos(a) * 0.08;
      addStrand(
        hairBaseLayer,
        [x, 0.068, z - 0.015],
        [-1.85 - (i % 2) * 0.35, 0, -Math.sin(a) * 0.4],
        0.18 + (i % 3) * 0.03,
        0.042,
        0.021,
        Math.sin(a) * 0.022,
        0,
        -0.032,
        0.12,
        true
      );
    }
    addStrand(hairBaseLayer, [0, 0.115, 0.01], [-0.7, 0, 0.12], 0.17, 0.048, 0.024, 0.015, 0, -0.04, 0.1, true);
  } else if (normalized === 'messy') {
    // Chaotic layered windswept martial artist hair
    for (let i = 0; i < 14; i++) {
      const phi = (i / 14) * Math.PI * 2;
      const tilt = 0.42 + (i % 3) * 0.36;
      addStrand(
        hairBaseLayer,
        [Math.sin(phi) * 0.058, 0.085 - (i % 3) * 0.018, Math.cos(phi) * 0.052 - 0.02],
        [-tilt - Math.cos(phi) * 0.28, phi * 0.15, Math.sin(phi) * 1.15],
        0.17 + (i % 4) * 0.035,
        0.044,
        0.024,
        Math.sin(phi) * 0.042,
        0.01,
        -0.035,
        (i % 2 === 0 ? 1 : -1) * 0.35,
        true
      );
    }
  } else if (normalized === 'straight') {
    // Silky long straight layered waterfall hair down the back & shoulders
    for (let i = -3; i <= 3; i++) {
      addStrand(
        hairBaseLayer,
        [i * 0.026, 0.078, -0.068 - (3 - Math.abs(i)) * 0.01],
        [-2.82, i * 0.05, -i * 0.08],
        0.46 - Math.abs(i) * 0.032,
        0.046,
        0.02,
        i * 0.018,
        0,
        -0.038,
        0.06,
        true
      );
    }
    // Crown smoothing strands
    addStrand(hairBaseLayer, [-0.04, 0.11, -0.01], [-1.35, 0, 0.45], 0.22, 0.048, 0.022, -0.02, 0, -0.05, 0, true);
    addStrand(hairBaseLayer, [0.04, 0.11, -0.01], [-1.35, 0, -0.45], 0.22, 0.048, 0.022, 0.02, 0, -0.05, 0, true);
  } else {
    // Curly / coiled textured warrior hair with dynamic spring locks
    for (let i = 0; i < 16; i++) {
      const phi = (i / 16) * Math.PI * 2;
      const ring = i % 2 === 0 ? 0.072 : 0.042;
      const curl = makeMesh(
        makeHairStrandGeo(0.14 * lengthScale, 0.032, 0.028, Math.sin(phi) * 0.05, -0.025, Math.cos(phi) * 0.05, 7, 2.8),
        hairMat,
        true,
        true
      );
      curl.position.set(Math.sin(phi) * ring, 0.085 + (1 - ring * 5) * 0.025, Math.cos(phi) * ring - 0.018);
      curl.rotation.set(0.35 + (i % 3) * 0.2, phi, 0);
      hairBaseLayer.add(curl);
      hairLocks.push(curl);
    }
  }

  // TRANSFORMATION HAIR OVERLAY: extra soaring super-charged upright energy spikes revealed on transform!
  const tSpikes: Array<[number, number, number, number, number, number, number]> = [
    [0, 0.105, 0.01, -0.18, 0, 0.05, 0.34],
    [-0.048, 0.095, 0.005, -0.12, 0, 0.42, 0.31],
    [0.048, 0.095, 0.005, -0.12, 0, -0.42, 0.3],
    [-0.075, 0.068, -0.02, -0.22, 0, 0.78, 0.29],
    [0.075, 0.068, -0.02, -0.22, 0, -0.78, 0.28],
    [0, 0.085, -0.05, -0.68, 0, 0.0, 0.33],
    [-0.04, 0.075, -0.055, -0.78, 0, 0.28, 0.28],
    [0.04, 0.075, -0.055, -0.78, 0, -0.28, 0.28],
    [-0.03, 0.108, 0.065, 0.45, 0, 0.28, 0.16],
    [0.03, 0.108, 0.065, 0.45, 0, -0.28, 0.16],
  ];
  for (const [x, y, z, rx, ry, rz, len] of tSpikes) {
    addStrand(hairTransformLayer, [x, y, z], [rx, ry, rz], len, 0.055, 0.034, 0, 0.02, -0.045, 0.18, true);
  }

  return { hairGroup, hairBaseLayer, hairTransformLayer, hairLocks };
}

export function createCharacterModel(
  appearance: CharacterAppearance,
  _toonGradient: THREE.DataTexture,
  scale = 1.0
): CharacterRig {
  const cTex = getCharacterTextureSet();
  const root = new THREE.Group();
  const hScale = THREE.MathUtils.clamp(appearance.heightScale ?? 1.0, 0.92, 1.08);
  const bScale = THREE.MathUtils.clamp(appearance.buildScale ?? 1.0, 0.88, 1.14);
  root.scale.set(scale * bScale, scale * hScale, scale * bScale);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const isFem = appearance.gender === 'feminine';
  const isAndro = appearance.gender === 'androgynous';
  const gloveStyle = appearance.gloveStyle ?? (appearance.outfit === 'armor' || appearance.outfit === 'cyber' ? 'gauntlets' : 'wristwraps');
  const bootStyle = appearance.bootStyle ?? (appearance.outfit === 'armor' ? 'armored' : appearance.outfit === 'cyber' ? 'cyber' : 'martial');
  const beltStyle = appearance.beltStyle ?? (appearance.outfit === 'armor' ? 'plated' : appearance.outfit === 'cyber' ? 'tactical' : 'sash');
  const eyeShape = appearance.eyeShape ?? (appearance.faceIndex % 2 === 0 ? 'fierce' : 'determined');
  const browStyle = appearance.browStyle ?? (isFem ? 'arched' : 'sharp');
  const hairLen = THREE.MathUtils.clamp(appearance.hairLength ?? 1.0, 0.75, 1.35);

  // === BRIGHT, CRISP ANIME MATERIALS (100% compatible with legacy GT 610 & WebGL2) ===
  const skinMat = new THREE.MeshLambertMaterial({
    color: appearance.skinTone,
  });

  const isMetallicOutfit = appearance.outfit === 'cyber' || appearance.outfit === 'armor';
  const primaryMat = new THREE.MeshLambertMaterial(
    isMetallicOutfit
      ? { color: appearance.primaryColor }
      : { color: appearance.primaryColor, map: cTex.fabricMap }
  );

  const secondaryMat = new THREE.MeshLambertMaterial({
    color: appearance.secondaryColor,
  });

  const accentMat = new THREE.MeshLambertMaterial({
    color: appearance.accentColor,
  });

  const hairMat = new THREE.MeshLambertMaterial({
    color: appearance.hairColor,
    map: cTex.hairStrandMap,
  });

  const eyeTex = cTex.getIrisMap(appearance.eyeColor, eyeShape);
  const eyeMat = new THREE.MeshBasicMaterial({
    map: eyeTex,
  });

  const darkMat = new THREE.MeshLambertMaterial({
    color: '#18202c',
  });

  const lipMat = new THREE.MeshLambertMaterial({
    color: new THREE.Color(appearance.skinTone).lerp(new THREE.Color('#b05d54'), 0.38),
  });

  // Natural 7.5-head anime warrior proportions (~1.82m tall grounded at y = 0)
  const shoulderW = isFem ? 0.19 : isAndro ? 0.205 : 0.228;
  const chestW = isFem ? 0.92 : isAndro ? 0.98 : 1.06;
  const waistW = isFem ? 0.78 : isAndro ? 0.86 : 0.92;
  const basePelvisY = 0.96;

  // === PELVIS & HIPS (grounded center of mass) ===
  const pelvis = new THREE.Group();
  pelvis.position.y = basePelvisY;
  bodyPivot.add(pelvis);

  const hipGeo = makeAnatomicalLimb(
    [
      [0.115, -0.095],
      [0.158, -0.035],
      [0.162, 0.04],
      [0.142, 0.095],
    ],
    16,
    isFem ? 1.12 : 1.02,
    0.72
  );
  pelvis.add(makeMesh(hipGeo, primaryMat, true, true));

  // Detailed Belt / Obi Sash with buckle/knot & animated trailing tails
  const beltGeo = makeAnatomicalLimb(
    [
      [0.148 * waistW + 0.015, -0.045],
      [0.152 * waistW + 0.02, 0.0],
      [0.148 * waistW + 0.015, 0.045],
    ],
    16,
    1.12,
    0.76
  );
  const belt = makeMesh(beltGeo, beltStyle === 'plated' ? accentMat : secondaryMat, true, true);
  belt.position.y = 0.075;
  pelvis.add(belt);

  let sashTailL: THREE.Group | undefined;
  let sashTailR: THREE.Group | undefined;
  if (beltStyle === 'sash' || beltStyle === 'cord') {
    const knot = makeMesh(new THREE.SphereGeometry(0.038, 10, 8), secondaryMat, false, true);
    knot.position.set(0, 0.07, 0.125);
    knot.scale.set(1.2, 0.85, 0.72);
    pelvis.add(knot);

    sashTailL = new THREE.Group();
    sashTailL.position.set(-0.022, 0.055, 0.13);
    const tl = makeMesh(new THREE.BoxGeometry(0.046, 0.34, 0.014), secondaryMat, true, true);
    tl.position.set(-0.02, -0.17, 0.015);
    tl.rotation.set(0.18, 0, -0.18);
    sashTailL.add(tl);
    pelvis.add(sashTailL);

    sashTailR = new THREE.Group();
    sashTailR.position.set(0.024, 0.055, 0.13);
    const tr = makeMesh(new THREE.BoxGeometry(0.042, 0.28, 0.014), secondaryMat, true, true);
    tr.position.set(0.022, -0.14, 0.012);
    tr.rotation.set(0.16, 0, 0.22);
    sashTailR.add(tr);
    pelvis.add(sashTailR);
  } else {
    const buckle = makeMesh(new THREE.BoxGeometry(0.088, 0.068, 0.036), accentMat, false, true);
    buckle.position.set(0, 0.075, 0.118);
    pelvis.add(buckle);
  }

  // Gi pleated skirt flaps / trench coat lower hem
  if (appearance.outfit === 'gi' || appearance.outfit === 'robe' || appearance.outfit === 'trench') {
    const skirtLen = appearance.outfit === 'trench' ? 0.56 : appearance.outfit === 'robe' ? 0.52 : 0.24;
    const flap = makeMesh(
      new THREE.CylinderGeometry(0.165, appearance.outfit === 'gi' ? 0.215 : 0.26, skirtLen, 16, 2, true),
      primaryMat,
      true,
      true
    );
    flap.scale.set(1.06, 1, 0.78);
    flap.position.y = -skirtLen * 0.42;
    (flap.material as THREE.Material).side = THREE.DoubleSide;
    pelvis.add(flap);
  }

  // === SPINE & ANATOMICAL ABDOMEN ===
  const spine = new THREE.Group();
  spine.position.y = 0.095;
  pelvis.add(spine);

  const absGeo = makeAnatomicalLimb(
    [
      [0.132 * waistW, -0.01],
      [0.128 * waistW, 0.09],
      [0.136 * waistW, 0.18],
      [0.148 * chestW, 0.24],
    ],
    16,
    1.1,
    0.72
  );
  spine.add(makeMesh(absGeo, appearance.outfit === 'armor' ? darkMat : primaryMat, true, true));

  // === CHEST, RIBCAGE & PECTORAL ANATOMY ===
  const chest = new THREE.Group();
  chest.position.y = 0.215;
  spine.add(chest);

  const chestGeo = makeAnatomicalLimb(
    [
      [0.148 * chestW, -0.01],
      [0.168 * chestW, 0.09],
      [0.188 * chestW, 0.19],
      [0.178 * chestW, 0.27],
      [0.118 * chestW, 0.315],
    ],
    18,
    1.08,
    0.72
  );
  chest.add(makeMesh(chestGeo, appearance.outfit === 'cyber' ? secondaryMat : primaryMat, true, true));

  // Subtle sculpted pectoral contour blended flush into chest (no floating balls!)
  const pecGeo = new THREE.SphereGeometry(0.086 * chestW, 12, 10);
  pecGeo.scale(1.12, 0.62, 0.36);
  const pecL = makeMesh(pecGeo, appearance.outfit === 'cyber' ? primaryMat : appearance.outfit === 'armor' ? accentMat : primaryMat, false, true);
  pecL.position.set(-0.068 * chestW, 0.188, 0.068);
  pecL.userData.__skipOutline = true;
  chest.add(pecL);
  const pecR = pecL.clone();
  pecR.position.x = 0.068 * chestW;
  pecR.userData.__skipOutline = true;
  chest.add(pecR);

  // Clothing-specific multi-part sculpted chest detail (lapels, armor plates, core reactor!)
  if (appearance.outfit === 'gi' || appearance.outfit === 'robe') {
    // Undershirt V-neck
    const under = makeMesh(new THREE.ConeGeometry(0.086, 0.18, 6), secondaryMat, false, true);
    under.rotation.set(Math.PI, Math.PI / 6, 0);
    under.scale.set(1.04, 1, 0.42);
    under.position.set(0, 0.22, 0.091);
    under.userData.__skipOutline = true;
    chest.add(under);
    // Overlapping sculpted fabric lapels tucked flush against torso
    const lapelGeo = new THREE.BoxGeometry(0.042, 0.23, 0.02);
    const lapL = makeMesh(lapelGeo, primaryMat, true, true);
    lapL.position.set(-0.05, 0.195, 0.106);
    lapL.rotation.set(-0.18, 0.22, -0.34);
    lapL.userData.__skipOutline = true;
    chest.add(lapL);
    const lapR = makeMesh(lapelGeo, primaryMat, true, true);
    lapR.position.set(0.05, 0.195, 0.106);
    lapR.rotation.set(-0.18, -0.22, 0.34);
    lapR.userData.__skipOutline = true;
    chest.add(lapR);
  } else if (appearance.outfit === 'armor') {
    const bpGeo = new THREE.SphereGeometry(0.18 * chestW, 14, 10);
    bpGeo.scale(1.02, 0.72, 0.62);
    const breastPlate = makeMesh(bpGeo, accentMat, true, true);
    breastPlate.position.set(0, 0.19, 0.036);
    chest.add(breastPlate);
    const sternum = makeMesh(new THREE.BoxGeometry(0.048, 0.2, 0.032), secondaryMat, false, true);
    sternum.position.set(0, 0.19, 0.128);
    sternum.userData.__skipOutline = true;
    chest.add(sternum);
  } else if (appearance.outfit === 'cyber') {
    const coreFrame = makeMesh(new THREE.CylinderGeometry(0.046, 0.05, 0.028, 8), accentMat, false, true);
    coreFrame.rotation.x = Math.PI / 2;
    coreFrame.position.set(0, 0.2, 0.122);
    coreFrame.userData.__skipOutline = true;
    chest.add(coreFrame);
    const coreGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.031, 12),
      new THREE.MeshBasicMaterial({ color: appearance.auraColor })
    );
    coreGlow.position.set(0, 0.2, 0.138);
    coreGlow.userData.__skipOutline = true;
    chest.add(coreGlow);
  } else if (appearance.outfit === 'trench') {
    const collar = makeMesh(
      new THREE.CylinderGeometry(0.11, 0.125, 0.09, 14, 1, true),
      secondaryMat,
      true,
      true
    );
    (collar.material as THREE.Material).side = THREE.DoubleSide;
    collar.position.set(0, 0.32, -0.008);
    chest.add(collar);
  }

  // Optional beveled shoulder pauldrons
  const showPauldrons = Boolean(appearance.shoulderArmor) || appearance.outfit === 'armor';
  if (showPauldrons) {
    const pGeo = new THREE.SphereGeometry(0.115, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
    pGeo.scale(1.12, 0.72, 1.05);
    for (const side of [-1, 1]) {
      const p = makeMesh(pGeo, secondaryMat, true, true);
      p.position.set(side * (shoulderW + 0.012), 0.275, 0);
      p.rotation.z = side * -0.45;
      chest.add(p);
      const trim = makeMesh(new THREE.TorusGeometry(0.108, 0.012, 6, 16, Math.PI), accentMat, false, true);
      trim.position.set(side * (shoulderW + 0.014), 0.245, 0);
      trim.rotation.set(Math.PI / 2, 0, side * 0.2);
      trim.userData.__skipOutline = true;
      chest.add(trim);
    }
  }

  // === NECK & SCULPTED ANATOMICAL 3D FACE ===
  const neck = new THREE.Group();
  neck.position.set(0, 0.305, 0.005);
  chest.add(neck);

  const neckGeo = makeAnatomicalLimb(
    [
      [0.072, -0.02],
      [0.056, 0.035],
      [0.052, 0.085],
      [0.055, 0.115],
    ],
    12,
    0.96,
    0.96
  );
  neck.add(makeMesh(neckGeo, skinMat, true, true));

  const head = new THREE.Group();
  head.position.set(0, 0.185, 0.008);
  neck.add(head);

  // Sculpted anime skull, cheeks, brow ridge, jawline & chin
  head.add(makeMesh(makeSculptedHeadGeo(isFem), skinMat, true, true));

  // Detailed angled ears with inner cavity shadow
  for (const side of [-1, 1]) {
    const ear = makeMesh(new THREE.SphereGeometry(0.024, 8, 8), skinMat, false, true);
    ear.scale.set(0.45, 1.18, 0.72);
    ear.position.set(side * 0.104, -0.005, -0.008);
    ear.rotation.y = side * -0.25;
    ear.userData.__skipOutline = true;
    head.add(ear);
    const inner = makeMesh(new THREE.SphereGeometry(0.012, 6, 6), lipMat, false, false);
    inner.scale.set(0.3, 0.9, 0.5);
    inner.position.set(side * 0.108, -0.006, -0.004);
    inner.userData.__skipOutline = true;
    head.add(inner);
  }

  // Refined subtle anime nose bridge
  const noseBridge = makeMesh(new THREE.ConeGeometry(0.01, 0.032, 5), skinMat, false, true);
  noseBridge.rotation.x = Math.PI * 0.44;
  noseBridge.scale.set(0.58, 0.72, 0.45);
  noseBridge.position.set(0, -0.024, 0.107);
  noseBridge.userData.__skipOutline = true;
  head.add(noseBridge);

  // Sculpted lips & animated mouth cavity (for shouts, charge, transform & dialogue!)
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, -0.068, 0.098);
  head.add(mouthGroup);
  const upperLip = makeMesh(new THREE.CapsuleGeometry(0.0035, 0.024, 4, 6), lipMat, false, false);
  upperLip.rotation.z = Math.PI / 2;
  upperLip.position.set(0, 0.003, 0.003);
  upperLip.userData.__skipOutline = true;
  mouthGroup.add(upperLip);
  const mouthOpen = makeMesh(
    new THREE.SphereGeometry(0.015, 8, 6),
    new THREE.MeshBasicMaterial({ color: '#451218' }),
    false,
    false
  );
  mouthOpen.scale.set(1.25, 0.12, 0.35);
  mouthOpen.position.set(0, -0.002, 0.001);
  mouthOpen.userData.__skipOutline = true;
  mouthGroup.add(mouthOpen);

  // 3D Recessed Eyes with Crisp Unshaded Anime Iris, Blinking Eyelids & Clean Tapered Brows
  const makeDetailedEye = (side: -1 | 1) => {
    const eg = new THREE.Group();
    eg.position.set(side * 0.041, 0.004, 0.096);
    eg.rotation.y = side * 0.24;

    const irisGeo = new THREE.PlaneGeometry(0.042, eyeShape === 'sharp' ? 0.026 : 0.032);
    const iris = new THREE.Mesh(irisGeo, eyeMat);
    iris.position.set(0, 0, 0.006);
    iris.userData.__skipOutline = true;
    eg.add(iris);

    // Crisp slim upper lash line
    const lash = makeMesh(new THREE.BoxGeometry(0.044, 0.0045, 0.004), darkMat, false, false);
    lash.position.set(0, eyeShape === 'sharp' ? 0.014 : 0.016, 0.0085);
    lash.rotation.z = side * (eyeShape === 'fierce' ? -0.14 : -0.06);
    lash.userData.__skipOutline = true;
    eg.add(lash);

    const eyelidTop = new THREE.Mesh(new THREE.PlaneGeometry(0.048, 0.036), skinMat);
    eyelidTop.position.set(0, 0.018, 0.009);
    eyelidTop.scale.y = 0.01;
    eyelidTop.userData.__skipOutline = true;
    eg.add(eyelidTop);

    const eyelidBot = new THREE.Mesh(new THREE.PlaneGeometry(0.046, 0.022), skinMat);
    eyelidBot.position.set(0, -0.016, 0.008);
    eyelidBot.scale.y = 0.01;
    eyelidBot.userData.__skipOutline = true;
    eg.add(eyelidBot);

    const brow = new THREE.Group();
    brow.position.set(0, 0.029, 0.012);
    const browThickness = browStyle === 'thick' ? 0.008 : browStyle === 'stern' ? 0.0065 : 0.005;
    const browMesh = makeMesh(new THREE.BoxGeometry(0.046, browThickness, 0.004), hairMat, false, false);
    browMesh.userData.__skipOutline = true;
    brow.add(browMesh);
    brow.rotation.z =
      side * (browStyle === 'arched' ? 0.06 : eyeShape === 'fierce' ? -0.24 : -0.14);
    eg.add(brow);

    head.add(eg);
    return { eg, iris, eyelidTop, eyelidBot, brow };
  };
  const leftEye = makeDetailedEye(-1);
  const rightEye = makeDetailedEye(1);

  // Sculpted Multi-Strand 3D Hair + Transformation Flare Layer
  const { hairGroup, hairBaseLayer, hairTransformLayer, hairLocks } = buildHairSystem(
    appearance.hairStyle,
    hairLen,
    hairMat
  );
  head.add(hairGroup);

  // === CLAVICLES, ARMS, FOREARMS & ARTICULATED HANDS ===
  const buildArm = (side: -1 | 1) => {
    const clavicle = new THREE.Group();
    clavicle.position.set(side * (shoulderW * 0.45), 0.27, 0);
    chest.add(clavicle);

    const shoulder = new THREE.Group();
    shoulder.position.set(side * (shoulderW * 0.58), -0.01, 0);
    clavicle.add(shoulder);

    // Sculpted deltoid cap for seamless shoulder-to-arm joint connection
    const isCoveredUpper = appearance.outfit === 'cyber' || appearance.outfit === 'trench' || appearance.outfit === 'robe';
    const upperMat = isCoveredUpper ? primaryMat : skinMat;
    const delt = makeMesh(new THREE.SphereGeometry(0.064, 12, 10), appearance.outfit === 'gi' ? secondaryMat : upperMat, true, true);
    delt.scale.set(1.04, 1.12, 0.96);
    shoulder.add(delt);

    // Short draped gi sleeve if martial uniform
    if (appearance.outfit === 'gi') {
      const sl = makeMesh(new THREE.CylinderGeometry(0.072, 0.078, 0.13, 12), primaryMat, true, true);
      sl.position.y = -0.03;
      shoulder.add(sl);
    }

    const upperArm = makeMesh(
      makeAnatomicalLimb(
        [
          [0.044, -0.285],
          [0.054, -0.19],
          [0.058, -0.11],
          [0.053, -0.03],
        ],
        12,
        1.0,
        1.04
      ),
      upperMat,
      true,
      true
    );
    shoulder.add(upperArm);

    const forearm = new THREE.Group();
    forearm.position.y = -0.285;
    shoulder.add(forearm);

    const elbow = makeMesh(new THREE.SphereGeometry(0.043, 8, 8), upperMat, false, true);
    forearm.add(elbow);

    const lowerMat = appearance.outfit === 'cyber' ? secondaryMat : skinMat;
    const lowerArm = makeMesh(
      makeAnatomicalLimb(
        [
          [0.033, -0.265],
          [0.04, -0.18],
          [0.049, -0.08],
          [0.042, -0.01],
        ],
        12,
        0.96,
        1.04
      ),
      lowerMat,
      true,
      true
    );
    forearm.add(lowerArm);

    // Detailed Wristband / Forearm Bracer
    if (gloveStyle !== 'bare') {
      const bracer = makeMesh(
        new THREE.CylinderGeometry(0.046, 0.039, gloveStyle === 'gauntlets' ? 0.165 : 0.115, 12),
        gloveStyle === 'gauntlets' ? accentMat : secondaryMat,
        true,
        true
      );
      bracer.position.y = gloveStyle === 'gauntlets' ? -0.175 : -0.205;
      forearm.add(bracer);
    }

    const hand = buildSculptedHand(side, skinMat, gloveStyle === 'gauntlets' ? accentMat : secondaryMat, gloveStyle);
    hand.position.y = -0.268;
    forearm.add(hand);

    return { clavicle, shoulder, forearm, hand };
  };
  const armL = buildArm(-1);
  const armR = buildArm(1);

  // === LEGS, KNEES & SCULPTED BOOTS (ground contact flush at y = 0!) ===
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * (isFem ? 0.095 : 0.102), -0.055, 0);
    pelvis.add(hip);

    // Loose martial arts trousers / fitted cyber greaves with muscular contour
    const isBaggy = appearance.outfit === 'gi' || appearance.outfit === 'robe';
    const thigh = makeMesh(
      makeAnatomicalLimb(
        [
          [isBaggy ? 0.088 : 0.062, -0.425],
          [isBaggy ? 0.112 : 0.078, -0.28],
          [isBaggy ? 0.118 : 0.092, -0.14],
          [isBaggy ? 0.105 : 0.096, 0.0],
        ],
        14,
        1.0,
        1.08
      ),
      primaryMat,
      true,
      true
    );
    hip.add(thigh);

    const shin = new THREE.Group();
    shin.position.y = -0.425;
    hip.add(shin);

    // Knee fold crease
    const knee = makeMesh(new THREE.SphereGeometry(isBaggy ? 0.078 : 0.058, 10, 8), appearance.outfit === 'armor' ? accentMat : primaryMat, false, true);
    knee.scale.set(0.95, 1.0, 1.05);
    shin.add(knee);

    const calf = makeMesh(
      makeAnatomicalLimb(
        [
          [0.06, -0.24],
          [0.078, -0.14],
          [isBaggy ? 0.092 : 0.068, -0.03],
        ],
        14,
        0.96,
        1.08
      ),
      primaryMat,
      true,
      true
    );
    shin.add(calf);

    const foot = new THREE.Group();
    foot.position.y = -0.382; // Ankle pivot at 0.96 - 0.055 - 0.425 - 0.382 = 0.098m (sole bottom at exactly 0.00m!)
    shin.add(foot);
    const bootMesh = buildSculptedBoot(bootStyle, secondaryMat, accentMat, darkMat);
    foot.add(bootMesh);

    return { hip, shin, foot };
  };
  const legL = buildLeg(-1);
  const legR = buildLeg(1);

  // === ACCESSORIES (multi-segment swaying cape, scarf, feathered wings, visor, halo) ===
  const capeSegs: THREE.Group[] = [];
  let wingsGroup: THREE.Group | undefined;

  if (appearance.accessory === 'visor') {
    const visorFrame = makeMesh(new THREE.BoxGeometry(0.195, 0.044, 0.055), accentMat, false, false);
    visorFrame.position.set(0, 0.005, 0.092);
    head.add(visorFrame);
    const visorLens = new THREE.Mesh(
      new THREE.BoxGeometry(0.184, 0.034, 0.058),
      new THREE.MeshBasicMaterial({
        color: appearance.auraColor,
        transparent: true,
        opacity: 0.72,
      })
    );
    visorLens.position.set(0, 0.005, 0.095);
    head.add(visorLens);
  } else if (appearance.accessory === 'halo') {
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.165, 0.011, 8, 32),
      new THREE.MeshBasicMaterial({ color: '#fde047' })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.28, -0.025);
    head.add(halo);
  } else if (appearance.accessory === 'scarf') {
    const collar = makeMesh(new THREE.TorusGeometry(0.095, 0.028, 8, 18), accentMat, true, true);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.305, 0.005);
    chest.add(collar);
    let parent: THREE.Object3D = collar;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      seg.position.set(i === 0 ? 0.045 : 0, i === 0 ? -0.02 : -0.18, i === 0 ? -0.11 : 0);
      const cloth = makeMesh(new THREE.BoxGeometry(0.088 - i * 0.01, 0.19, 0.016), accentMat, true, true);
      cloth.position.y = -0.09;
      seg.add(cloth);
      parent.add(seg);
      capeSegs.push(seg);
      parent = seg;
    }
  } else if (appearance.accessory === 'cape') {
    const capeMat = new THREE.MeshLambertMaterial({
      color: appearance.secondaryColor,
      side: THREE.DoubleSide,
    });
    let parent: THREE.Object3D = chest;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, i === 0 ? 0.28 : -0.34, i === 0 ? -0.125 : 0);
      const wTop = 0.42 + i * 0.06;
      const wBot = 0.48 + i * 0.08;
      const panel = makeMesh(new THREE.CylinderGeometry(wTop * 0.5, wBot * 0.5, 0.36, 12, 1, true, Math.PI * 0.72, Math.PI * 0.56), capeMat, true, true);
      panel.position.y = -0.18;
      panel.scale.set(1.0, 1.0, 0.55);
      seg.add(panel);
      parent.add(seg);
      capeSegs.push(seg);
      parent = seg;
    }
  } else if (appearance.accessory === 'wings') {
    wingsGroup = new THREE.Group();
    wingsGroup.position.set(0, 0.22, -0.11);
    const wMat = new THREE.MeshLambertMaterial({
      color: '#f8fafc',
      emissive: appearance.auraColor,
      emissiveIntensity: 0.35,
      side: THREE.DoubleSide,
    });
    for (const side of [-1, 1]) {
      const w = new THREE.Group();
      for (let i = 0; i < 5; i++) {
        const feather = new THREE.Mesh(makeHairStrandGeo(0.75 - i * 0.1, 0.062 - i * 0.008, 0.012, side * 0.18, 0, -0.06, 5), wMat);
        feather.position.set(side * 0.04, 0.08 - i * 0.04, -0.02);
        feather.rotation.z = side * -(0.72 + i * 0.22);
        w.add(feather);
      }
      wingsGroup.add(w);
    }
    chest.add(wingsGroup);
  }

  // === SLEEK NON-OBSCURING ENERGY AURA (wisps + ground rings + lightning arcs) ===
  const auraGroup = new THREE.Group();
  auraGroup.visible = false;
  root.add(auraGroup);

  const auraMat = new THREE.MeshBasicMaterial({
    color: appearance.auraColor,
    ...(_charCurlTex ? { map: _charCurlTex } : {}),
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Translucent curling flame wisps arranged around the warrior so the face/hair/outfit stay crisp!
  const auraWisps: THREE.Mesh[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const wisp = new THREE.Mesh(
      makeHairStrandGeo(1.92, 0.25, 0.07, Math.cos(a) * 0.24, 0.22, Math.sin(a) * 0.24, 6, 0.34),
      auraMat
    );
    wisp.position.set(Math.cos(a) * 0.52, 0.12, Math.sin(a) * 0.52);
    wisp.rotation.y = -a;
    auraGroup.add(wisp);
    auraWisps.push(wisp);
  }

  // Spiraling curling power-vein ribbon shells wrapping dynamically around the aura
  const auraCurls: THREE.Mesh[] = [];
  const curlBandMat = new THREE.MeshBasicMaterial({
    color: appearance.auraColor,
    ...(_charVeinTex ? { map: _charVeinTex } : {}),
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (let i = 0; i < 3; i++) {
    const cyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76 + i * 0.14, 0.58 + i * 0.1, 1.55 + i * 0.28, 18, 1, true),
      curlBandMat
    );
    cyl.position.y = 0.88 + i * 0.14;
    cyl.rotation.set((i - 1) * 0.18, i * 2.1, (i % 2 === 0 ? 1 : -1) * 0.14);
    auraGroup.add(cyl);
    auraCurls.push(cyl);
  }

  const auraRings: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const r = new THREE.Mesh(
      new THREE.TorusGeometry(0.7 + i * 0.24, 0.028, 6, 28),
      new THREE.MeshBasicMaterial({
        color: appearance.auraColor,
        ...(_charVeinTex ? { map: _charVeinTex } : {}),
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    r.rotation.x = Math.PI / 2;
    r.position.y = 0.06 + i * 0.24;
    auraGroup.add(r);
    auraRings.push(r);
  }

  const lightningGroup = new THREE.Group();
  lightningGroup.visible = false;
  const boltMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe', blending: THREE.AdditiveBlending, transparent: true, opacity: 0.92 });
  for (let i = 0; i < 5; i++) {
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.52, 0.022), boltMat);
    const angle = (i / 5) * Math.PI * 2;
    bolt.position.set(Math.cos(angle) * 0.58, 0.72 + (i % 3) * 0.36, Math.sin(angle) * 0.58);
    bolt.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.45;
    lightningGroup.add(bolt);
  }
  auraGroup.add(lightningGroup);

  const shieldMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.25, 1),
    new THREE.MeshBasicMaterial({
      color: '#34d399',
      wireframe: true,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  shieldMesh.position.y = 1.0;
  shieldMesh.visible = false;
  root.add(shieldMesh);

  // Crisp thin anime black ink border around body, limbs, armor, cloth, boots, and hair
  // (Skips eyes/irises/eyelids/brows/mouth < 0.045m, transparent parts, auraGroup, and shieldMesh)
  applyAnimeOutlineToObject(bodyPivot, getCharacterOutlineMaterial());

  return {
    root,
    bodyPivot,
    pelvis,
    spine,
    chest,
    neck,
    head,
    clavicleL: armL.clavicle,
    clavicleR: armR.clavicle,
    armL: armL.shoulder,
    forearmL: armL.forearm,
    handL: armL.hand,
    armR: armR.shoulder,
    forearmR: armR.forearm,
    handR: armR.hand,
    legL: legL.hip,
    shinL: legL.shin,
    footL: legL.foot,
    legR: legR.hip,
    shinR: legR.shin,
    footR: legR.foot,
    eyeL: leftEye.eg,
    eyeR: rightEye.eg,
    irisL: leftEye.iris,
    irisR: rightEye.iris,
    eyelidTopL: leftEye.eyelidTop,
    eyelidTopR: rightEye.eyelidTop,
    eyelidBotL: leftEye.eyelidBot,
    eyelidBotR: rightEye.eyelidBot,
    browL: leftEye.brow,
    browR: rightEye.brow,
    mouthGroup,
    mouthOpen,
    hairGroup,
    hairBaseLayer,
    hairTransformLayer,
    hairLocks,
    sashTailL,
    sashTailR,
    capeSegs,
    wingsGroup,
    auraGroup,
    auraWisps,
    auraRings,
    auraCurls,
    lightningGroup,
    shieldMesh,
    hairMat,
    eyeMat,
    primaryMat,
    secondaryMat,
    accentMat,
    skinMat,
    auraMat,
    baseAppearance: { ...appearance },
    currentForm: 'base',
    blinkTimer: 2.2 + Math.random() * 2.8,
    blinkPhase: 0,
    basePelvisY,
    lastAnimTime: 0,
    smoothYawVel: 0,
  };
}

export function applyFormToRig(rig: CharacterRig, formId: FormId) {
  const form: FormDef = FORM_LIST.find((f) => f.id === formId) || FORM_LIST[0];
  rig.currentForm = form.id;
  const transformed = form.id !== 'base';

  const hairCol = form.hairColorOverride ?? rig.baseAppearance.hairColor;
  rig.hairMat.color.set(hairCol);
  rig.hairMat.emissive.set(form.emissiveBoost > 0 ? hairCol : '#000000');
  rig.hairMat.emissiveIntensity = form.emissiveBoost * 0.42;

  // Actual hair geometry transformation! Reveal soaring spiked overlay & lift base hair locks
  rig.hairTransformLayer.visible = transformed;
  rig.hairBaseLayer.scale.set(
    transformed ? 1.06 : 1.0,
    transformed ? 1.16 : 1.0,
    transformed ? 1.06 : 1.0
  );

  // Swap iris texture when transformation changes eye color
  const cTex = getCharacterTextureSet();
  const nextEyeCol = form.eyeColorOverride ?? rig.baseAppearance.eyeColor;
  const nextTex = cTex.getIrisMap(nextEyeCol, rig.baseAppearance.eyeShape ?? 'determined');
  rig.eyeMat.map = nextTex;
  rig.eyeMat.needsUpdate = true;

  rig.auraMat.color.set(form.auraColor);
  for (const r of rig.auraRings) {
    (r.material as THREE.MeshBasicMaterial).color.set(form.auraColor);
  }
  const auraScale = form.id === 'base' ? 1.0 : Math.min(1.62, 1.0 + (form.powerScale - 1.0) * 0.36);
  rig.auraGroup.scale.setScalar(auraScale);
  rig.lightningGroup.visible = form.lightning;
  rig.bodyPivot.scale.setScalar(form.scale);
}

export function animateCharacterRig(
  rig: CharacterRig,
  anim: string,
  t: number,
  options: AnimateOptions = {}
) {
  const dt = options.dt ?? Math.max(0.008, Math.min(0.05, t - rig.lastAnimTime || 0.016));
  rig.lastAnimTime = t;

  let bodyRx = 0;
  let bodyRz = 0;
  let pelvisY = rig.basePelvisY;
  let pelvisRy = 0;
  let spineRx = 0;
  let spineRy = 0;
  let clavLRz = 0;
  let clavRRz = 0;
  let armLRx = 0;
  let armLRz = 0.14;
  let foreLRx = -0.24;
  let armRRx = 0;
  let armRRz = -0.14;
  let foreRRx = -0.24;
  let legLRx = -0.02;
  let shinLRx = 0.06;
  let footLRx = -0.04;
  let legRRx = 0.02;
  let shinRRx = 0.06;
  let footRRx = -0.04;
  let browAnger = 0;
  let mouthOpenTarget = 0.1;

  if (anim === 'idle') {
    const breath = Math.sin(t * 2.4);
    pelvisY = rig.basePelvisY + breath * 0.014;
    spineRx = 0.03 + breath * 0.022;
    clavLRz = -breath * 0.03;
    clavRRz = breath * 0.03;
    armLRz = 0.16 + breath * 0.022;
    armRRz = -0.16 - breath * 0.022;
    foreLRx = -0.26 + breath * 0.02;
    foreRRx = -0.26 + breath * 0.02;
    legLRx = -0.05;
    legRRx = 0.05;
    footLRx = 0.05;
    footRRx = -0.05;
  } else if (anim === 'walk' || anim === 'run' || anim === 'sprint') {
    const isSprint = anim === 'sprint';
    const isRun = anim === 'run' || isSprint;
    const spd = isSprint ? 15.5 : isRun ? 11.8 : 6.4;
    const amp = isSprint ? 1.02 : isRun ? 0.78 : 0.42;
    const s = Math.sin(t * spd);
    const c = Math.cos(t * spd);
    pelvisY = rig.basePelvisY + Math.abs(c) * (isRun ? 0.075 : 0.035) - (isSprint ? 0.06 : 0.015);
    pelvisRy = -s * (isRun ? 0.16 : 0.08);
    spineRx = isSprint ? 0.46 : isRun ? 0.24 : 0.07;
    spineRy = s * (isRun ? 0.24 : 0.12);
    armLRx = -s * amp;
    foreLRx = isRun ? -0.95 : -0.35;
    armRRx = s * amp;
    foreRRx = isRun ? -0.95 : -0.35;
    legLRx = s * amp;
    shinLRx = Math.max(0.06, -s * (isRun ? 0.92 : 0.55) + (isRun ? 0.28 : 0.12));
    footLRx = -legLRx * 0.3;
    legRRx = -s * amp;
    shinRRx = Math.max(0.06, s * (isRun ? 0.92 : 0.55) + (isRun ? 0.28 : 0.12));
    footRRx = -legRRx * 0.3;
    browAnger = isRun ? 0.1 : 0;
  } else if (anim === 'crouch') {
    pelvisY = rig.basePelvisY - 0.28;
    spineRx = 0.35;
    armLRx = -0.35;
    armLRz = 0.32;
    armRRx = -0.35;
    armRRz = -0.32;
    foreLRx = -0.8;
    foreRRx = -0.8;
    legLRx = -0.82;
    shinLRx = 1.25;
    footLRx = -0.4;
    legRRx = -0.82;
    shinRRx = 1.25;
    footRRx = -0.4;
  } else if (anim === 'jump') {
    pelvisY = rig.basePelvisY + 0.04;
    spineRx = -0.14;
    armLRx = -0.58;
    armLRz = 0.42;
    armRRx = -0.58;
    armRRz = -0.42;
    foreLRx = -0.55;
    foreRRx = -0.55;
    legLRx = -0.52;
    shinLRx = 0.85;
    legRRx = 0.26;
    shinRRx = 0.45;
  } else if (anim === 'fall') {
    pelvisY = rig.basePelvisY;
    spineRx = 0.12;
    armLRz = 0.65;
    armRRz = -0.65;
    legLRx = -0.22;
    shinLRx = 0.42;
    legRRx = 0.18;
    shinRRx = 0.32;
  } else if (anim === 'land') {
    pelvisY = rig.basePelvisY - 0.24;
    spineRx = 0.42;
    armLRx = 0.2;
    armLRz = 0.45;
    armRRx = 0.2;
    armRRz = -0.45;
    legLRx = -0.62;
    shinLRx = 0.98;
    footLRx = -0.36;
    legRRx = -0.62;
    shinRRx = 0.98;
    footRRx = -0.36;
  } else if (anim === 'hover' || anim === 'fly' || anim === 'flyBack' || anim === 'flyUp' || anim === 'flyDown') {
    const hoverWave = Math.sin(t * 2.8);
    pelvisY = rig.basePelvisY + 0.05 + hoverWave * 0.065;
    if (anim === 'fly') {
      bodyRx = options.boosting ? 1.18 : 0.78;
      spineRx = -0.18;
      armLRx = 0.52;
      armRRx = 0.52;
      armLRz = 0.22;
      armRRz = -0.22;
      legLRx = 0.12;
      shinLRx = 0.14;
      legRRx = 0.02;
      shinRRx = 0.3;
      browAnger = 0.16;
    } else if (anim === 'flyBack') {
      bodyRx = -0.42;
      spineRx = 0.18;
      armLRx = -0.4;
      armRRx = -0.4;
      legLRx = -0.3;
      shinLRx = 0.55;
      legRRx = -0.15;
    } else if (anim === 'flyUp') {
      bodyRx = -0.18;
      spineRx = -0.16;
      armLRx = -0.3;
      armRRx = -0.3;
      armLRz = 0.36;
      armRRz = -0.36;
      legLRx = -0.12;
      shinLRx = 0.58;
      legRRx = 0.15;
      shinRRx = 0.18;
    } else if (anim === 'flyDown') {
      bodyRx = 0.42;
      spineRx = 0.12;
      armLRz = 0.48;
      armRRz = -0.48;
      legLRx = 0.08;
      shinLRx = 0.32;
      legRRx = -0.12;
      shinRRx = 0.45;
    } else {
      bodyRx = 0.1;
      spineRx = -0.04;
      armLRx = 0.06;
      armRRx = 0.06;
      armLRz = 0.22;
      armRRz = -0.22;
      legLRx = 0.08;
      shinLRx = 0.48;
      legRRx = -0.14;
      shinRRx = 0.22;
    }
    footLRx = 0.35;
    footRRx = 0.35;
  } else if (anim === 'charge' || anim === 'transform') {
    const tremor = Math.sin(t * 36) * 0.02;
    pelvisY = rig.basePelvisY - 0.12 + tremor;
    spineRx = -0.2;
    clavLRz = -0.14;
    clavRRz = 0.14;
    armLRx = -0.62;
    armLRz = 0.58;
    foreLRx = -1.18;
    armRRx = -0.62;
    armRRz = -0.58;
    foreRRx = -1.18;
    legLRx = -0.28;
    shinLRx = 0.42;
    legRRx = -0.28;
    shinRRx = 0.42;
    browAnger = 0.32;
    mouthOpenTarget = anim === 'transform' ? 1.0 : 0.65;
  } else if (anim === 'attack1') {
    // Crisp right martial jab-cross with full hip/spine rotation!
    pelvisRy = 0.38;
    spineRy = 0.58;
    spineRx = 0.22;
    armRRx = -1.58;
    foreRRx = -0.06;
    armLRx = -0.42;
    foreLRx = -1.28;
    legLRx = -0.42;
    legRRx = 0.44;
    browAnger = 0.26;
    mouthOpenTarget = 0.45;
  } else if (anim === 'attack2') {
    // Left spinning hook with torque weight shift
    pelvisRy = -0.42;
    spineRy = -0.68;
    spineRx = 0.24;
    armLRx = -1.62;
    foreLRx = -0.1;
    armRRx = 0.28;
    legRRx = -0.44;
    legLRx = 0.38;
    browAnger = 0.28;
    mouthOpenTarget = 0.45;
  } else if (anim === 'attack3' || anim === 'heavy') {
    // High athletic roundhouse kick!
    pelvisY = rig.basePelvisY + 0.12;
    pelvisRy = 0.48;
    bodyRz = -0.32;
    spineRx = -0.34;
    spineRy = 0.62;
    legRRx = -1.58;
    shinRRx = 0.05;
    footRRx = 0.45;
    legLRx = 0.32;
    armLRz = 0.72;
    armRRz = -0.72;
    browAnger = 0.35;
    mouthOpenTarget = 0.75;
  } else if (anim === 'uppercut') {
    pelvisY = rig.basePelvisY + 0.08;
    spineRx = -0.25;
    spineRy = 0.52;
    armRRx = -2.45;
    foreRRx = -0.45;
    browAnger = 0.3;
    mouthOpenTarget = 0.6;
  } else if (anim === 'beam') {
    pelvisY = rig.basePelvisY - 0.06;
    spineRx = 0.26;
    armLRx = -1.48;
    armLRz = -0.22;
    foreLRx = -0.08;
    armRRx = -1.48;
    armRRz = 0.22;
    foreRRx = -0.08;
    legLRx = -0.32;
    legRRx = 0.32;
    browAnger = 0.34;
    mouthOpenTarget = 0.85;
  } else if (anim === 'block' || anim === 'counter') {
    pelvisY = rig.basePelvisY - 0.12;
    spineRx = 0.18;
    armLRx = -1.18;
    armLRz = -0.42;
    foreLRx = -1.42;
    armRRx = -1.18;
    armRRz = 0.42;
    foreRRx = -1.42;
    legLRx = -0.34;
    shinLRx = 0.52;
    legRRx = 0.3;
    shinRRx = 0.36;
    browAnger = 0.22;
  } else if (anim === 'dodge') {
    bodyRx = 0.52;
    bodyRz = 0.24;
    pelvisY = rig.basePelvisY - 0.05;
    armLRz = 0.52;
    armRRz = -0.52;
    legLRx = 0.5;
    legRRx = 0.46;
  } else if (anim === 'hit' || anim === 'stagger') {
    spineRx = -0.46;
    pelvisY = rig.basePelvisY - 0.06;
    armLRz = 0.82;
    armRRz = -0.82;
    legLRx = -0.18;
    legRRx = 0.26;
    mouthOpenTarget = 0.72;
  }

  // Subtle lean into lateral turns during velocity flight
  if (options.velocity && (anim === 'fly' || anim === 'hover')) {
    bodyRz = THREE.MathUtils.clamp(-options.velocity.x * 0.012, -0.35, 0.35);
  }

  // === FRAME-RATE INDEPENDENT EXPONENTIAL BLENDING (silky at 30/60/120/144Hz!) ===
  const kBody = anim.startsWith('attack') || anim === 'heavy' || anim === 'hit' ? 18.0 : 12.0;
  rig.bodyPivot.rotation.x = damp(rig.bodyPivot.rotation.x, bodyRx, kBody, dt);
  rig.bodyPivot.rotation.z = damp(rig.bodyPivot.rotation.z, bodyRz, kBody, dt);
  rig.pelvis.position.y = damp(rig.pelvis.position.y, pelvisY, kBody, dt);
  rig.pelvis.rotation.y = damp(rig.pelvis.rotation.y, pelvisRy, kBody, dt);
  rig.spine.rotation.x = damp(rig.spine.rotation.x, spineRx, kBody, dt);
  rig.spine.rotation.y = damp(rig.spine.rotation.y, spineRy, kBody, dt);
  rig.clavicleL.rotation.z = damp(rig.clavicleL.rotation.z, clavLRz, kBody, dt);
  rig.clavicleR.rotation.z = damp(rig.clavicleR.rotation.z, clavRRz, kBody, dt);
  rig.armL.rotation.x = damp(rig.armL.rotation.x, armLRx, kBody, dt);
  rig.armL.rotation.z = damp(rig.armL.rotation.z, armLRz, kBody, dt);
  rig.forearmL.rotation.x = damp(rig.forearmL.rotation.x, foreLRx, kBody, dt);
  rig.armR.rotation.x = damp(rig.armR.rotation.x, armRRx, kBody, dt);
  rig.armR.rotation.z = damp(rig.armR.rotation.z, armRRz, kBody, dt);
  rig.forearmR.rotation.x = damp(rig.forearmR.rotation.x, foreRRx, kBody, dt);
  rig.legL.rotation.x = damp(rig.legL.rotation.x, legLRx, kBody, dt);
  rig.shinL.rotation.x = damp(rig.shinL.rotation.x, shinLRx, kBody, dt);
  rig.footL.rotation.x = damp(rig.footL.rotation.x, footLRx, kBody, dt);
  rig.legR.rotation.x = damp(rig.legR.rotation.x, legRRx, kBody, dt);
  rig.shinR.rotation.x = damp(rig.shinR.rotation.x, shinRRx, kBody, dt);
  rig.footR.rotation.x = damp(rig.footR.rotation.x, footRRx, kBody, dt);

  // Skip subtle facial/cloth micro-motion on distant LOD rigs
  if (!options.simplified) {
    // Head tracking toward look target + subtle counter-tilt
    const targetHeadY = THREE.MathUtils.clamp(options.lookYaw ?? 0, -0.65, 0.65);
    const targetHeadX = THREE.MathUtils.clamp(options.lookPitch ?? 0, -0.35, 0.35);
    rig.head.rotation.y = damp(rig.head.rotation.y, targetHeadY, 8.0, dt);
    rig.head.rotation.x = damp(rig.head.rotation.x, targetHeadX - spineRx * 0.35, 8.0, dt);

    // Subtle eye tracking inside socket
    const eyeShiftX = THREE.MathUtils.clamp(targetHeadY * 0.01, -0.004, 0.004);
    rig.irisL.position.x = eyeShiftX;
    rig.irisR.position.x = eyeShiftX;

    // Natural randomized blinking cycle!
    rig.blinkTimer -= dt;
    let blinkAmt = 0;
    if (rig.blinkTimer <= 0) {
      rig.blinkPhase += dt * 11.5;
      blinkAmt = Math.sin(rig.blinkPhase);
      if (rig.blinkPhase >= Math.PI) {
        rig.blinkPhase = 0;
        rig.blinkTimer = 2.6 + Math.random() * 3.4;
      }
    }
    const lidScale = Math.max(0.01, blinkAmt);
    rig.eyelidTopL.scale.y = lidScale;
    rig.eyelidTopR.scale.y = lidScale;
    rig.eyelidBotL.scale.y = lidScale * 0.6;
    rig.eyelidBotR.scale.y = lidScale * 0.6;

    // Expression brow intensity & mouth movement (dialogue/shout/charge!)
    rig.browL.position.y = damp(rig.browL.position.y, 0.029 - browAnger * 0.012, 12, dt);
    rig.browR.position.y = damp(rig.browR.position.y, 0.029 - browAnger * 0.012, 12, dt);
    const talkWave = options.talking ? Math.abs(Math.sin(t * 14)) * 0.55 : 0;
    rig.mouthOpen.scale.y = damp(rig.mouthOpen.scale.y, Math.max(0.08, mouthOpenTarget + talkWave), 16, dt);

    // Secondary dynamic hair sway (wind / boost / charge!)
    const windAmt = anim === 'fly' || options.boosting ? 0.14 : anim === 'charge' || anim === 'transform' ? 0.12 : 0.025;
    const windFreq = options.boosting || anim === 'charge' ? 22 : 5.5;
    for (let i = 0; i < rig.hairLocks.length; i++) {
      rig.hairLocks[i].rotation.x += (Math.sin(t * windFreq + i * 0.9) * windAmt - rig.hairLocks[i].rotation.x * 0.02) * dt * 3;
    }

    // Secondary animated obi sash tails
    if (rig.sashTailL && rig.sashTailR) {
      const sway = anim === 'fly' ? 0.65 : anim === 'run' || anim === 'sprint' ? 0.42 : 0.06;
      rig.sashTailL.rotation.x = damp(rig.sashTailL.rotation.x, sway + Math.sin(t * 6.5) * 0.12, 8, dt);
      rig.sashTailR.rotation.x = damp(rig.sashTailR.rotation.x, sway + Math.cos(t * 6.2) * 0.12, 8, dt);
    }

    // Multi-segment trailing cape/scarf physics wave
    if (rig.capeSegs.length > 0) {
      const baseDrag = anim === 'fly' ? (options.boosting ? 0.85 : 0.58) : anim === 'run' || anim === 'sprint' ? 0.42 : 0.12;
      for (let i = 0; i < rig.capeSegs.length; i++) {
        const wave = Math.sin(t * (anim === 'fly' ? 14 : 5.5) - i * 0.9) * (0.08 + i * 0.045);
        rig.capeSegs[i].rotation.x = damp(rig.capeSegs[i].rotation.x, (i === 0 ? baseDrag : 0.08) + wave, 9, dt);
      }
    }

    // Wing flap kinematics
    if (rig.wingsGroup) {
      rig.wingsGroup.children.forEach((w, idx) => {
        const s = idx === 0 ? -1 : 1;
        w.rotation.y = s * (0.28 + Math.sin(t * (anim === 'fly' ? 10 : 3.2)) * 0.18);
      });
    }
  }

  // Sleek non-obscuring aura wisps, curling power-vein shells & rings
  const transformed = (options.form ?? rig.currentForm) !== 'base';
  const showAura = transformed || Boolean(options.charging) || Boolean(options.boosting) || anim === 'transform' || anim === 'beam';
  rig.auraGroup.visible = showAura;
  if (showAura) {
    const intense = Boolean(options.charging) || anim === 'transform' || Boolean(options.boosting);
    rig.auraMat.opacity = intense ? 0.62 : transformed ? 0.36 : 0.28;
    for (let i = 0; i < rig.auraWisps.length; i++) {
      const w = rig.auraWisps[i];
      const pulse = 0.85 + Math.sin(t * 20 + i * 1.1) * 0.26 + (options.charging ? 0.36 : 0);
      w.scale.set(1, pulse, 1);
    }
    for (let i = 0; i < rig.auraCurls.length; i++) {
      const c = rig.auraCurls[i];
      const dir = i % 2 === 0 ? 1 : -1;
      c.rotation.y = t * (intense ? 4.8 : 2.3) * dir + i * 2.1;
      const breath = 0.92 + Math.sin(t * 12 + i * 1.8) * 0.1 + (options.charging ? 0.14 : 0);
      c.scale.set(breath, 0.94 + Math.cos(t * 16 + i) * 0.14, breath);
      const cm = c.material as THREE.MeshBasicMaterial;
      cm.opacity = intense ? 0.78 : transformed ? 0.44 : 0.32;
      cm.color.copy(rig.auraMat.color);
    }
    const activeFormDef = FORM_LIST.find((f) => f.id === (options.form ?? rig.currentForm)) || FORM_LIST[0];
    const ringBoost = activeFormDef.id === 'base' ? 1.0 : Math.min(1.65, 1.0 + (activeFormDef.powerScale - 1.0) * 0.38);
    rig.auraGroup.rotation.y = t * (1.65 + (activeFormDef.powerScale - 1.0) * 0.65);
    for (let i = 0; i < rig.auraRings.length; i++) {
      const p = (t * 2.1 + i * 0.5) % 1;
      rig.auraRings[i].scale.setScalar((0.92 + p * 1.15) * ringBoost);
      (rig.auraRings[i].material as THREE.MeshBasicMaterial).opacity = (1 - p) * (transformed ? 0.8 : 0.68);
    }
    if (rig.lightningGroup.visible) {
      rig.lightningGroup.rotation.y = t * 9.5;
      rig.lightningGroup.children.forEach((b, i) => {
        b.visible = Math.sin(t * 38 + i * 2.2) > 0.12;
      });
    }
  }
}
