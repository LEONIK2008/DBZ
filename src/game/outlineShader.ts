import * as THREE from 'three';

/**
 * Shared global uniforms controlling crisp anime black ink outlines
 * across BOTH characters AND environment objects in real time with ZERO shader recompiles.
 * Uses single-pass inverted-hull (THREE.BackSide) normal extrusion — 100% WebGL1/GT 610 compatible!
 */
export const globalOutlineUniforms = {
  uStrength: { value: 1.0 },
  uColor: { value: new THREE.Color('#0f141c') },
};

export function setGlobalOutlineStrength(strength: number) {
  globalOutlineUniforms.uStrength.value = THREE.MathUtils.clamp(strength, 0, 2.0);
}

interface OutlineMatOptions {
  thickness: number;
  fadeStart?: number;
  fadeEnd?: number;
  fogColor?: string;
  useWind?: boolean;
  windTime?: { value: number };
  windStrength?: { value: number };
  swayAmp?: number;
}

/**
 * WebGL1/WebGL2-safe inverted-hull anime ink outline material.
 * Extrudes vertices cleanly along smooth normals (works with regular Mesh AND InstancedMesh!).
 */
export function createAnimeOutlineMaterial(opts: OutlineMatOptions): THREE.ShaderMaterial {
  const fadeStart = opts.fadeStart ?? 85.0;
  const fadeEnd = opts.fadeEnd ?? 320.0;
  const swayAmp = opts.swayAmp ?? 0.0;
  const useWind = Boolean(opts.useWind && opts.windTime && opts.windStrength);

  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: true,
    transparent: false,
    fog: false,
    uniforms: {
      uStrength: globalOutlineUniforms.uStrength,
      uColor: globalOutlineUniforms.uColor,
      uThickness: { value: opts.thickness },
      uFadeStart: { value: fadeStart },
      uFadeEnd: { value: fadeEnd },
      uTime: opts.windTime ?? { value: 0 },
      uWindStrength: opts.windStrength ?? { value: 0 },
    },
    vertexShader: `
      uniform float uStrength;
      uniform float uThickness;
      uniform float uFadeStart;
      uniform float uFadeEnd;
      ${useWind ? 'uniform float uTime;\nuniform float uWindStrength;' : ''}
      varying float vDistFade;

      void main() {
        vec3 pos = position;
        ${
          useWind
            ? `
          float hMask = clamp((pos.y - 1.5) / 14.0, 0.0, 1.0);
          float instPhase = 0.0;
          #ifdef USE_INSTANCING
            instPhase = instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.05;
          #endif
          float gust = sin(uTime * 0.85 + instPhase + pos.y * 0.18 + pos.x * 0.25);
          pos.x += gust * ${swayAmp.toFixed(3)} * hMask * uWindStrength;
          pos.z += gust * 0.6 * ${swayAmp.toFixed(3)} * hMask * uWindStrength;
        `
            : ''
        }
        vec4 mvPos;
        #ifdef USE_INSTANCING
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          mvPos = viewMatrix * worldPos;
        #else
          mvPos = modelViewMatrix * vec4(pos, 1.0);
        #endif

        float dist = length(mvPos.xyz);
        vDistFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
        float effThick = uThickness * uStrength * vDistFade;
        // Scale subtly with distance so near silhouettes stay razor-thin and mid-ground stays legible
        float distBoost = clamp(1.0 + dist * 0.008, 1.0, 2.2);
        vec3 nDir = length(normal) > 0.0001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
        vec3 extruded = pos + nDir * (effThick * distBoost);

        #ifdef USE_INSTANCING
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(extruded, 1.0);
        #else
          gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
        #endif
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      varying float vDistFade;
      void main() {
        if (uStrength <= 0.01 || vDistFade <= 0.03) discard;
        gl_FragColor = vec4(uColor, 1.0);
      }
    `,
  });
}

// Cached outline materials for common prop scales (zero redundant shader programs!)
let _charOutlineMat: THREE.ShaderMaterial | null = null;
let _envSmallOutlineMat: THREE.ShaderMaterial | null = null;
let _envLargeOutlineMat: THREE.ShaderMaterial | null = null;

export function getCharacterOutlineMaterial(): THREE.ShaderMaterial {
  if (!_charOutlineMat) {
    _charOutlineMat = createAnimeOutlineMaterial({
      thickness: 0.0085,
      fadeStart: 55,
      fadeEnd: 155,
    });
  }
  return _charOutlineMat;
}

export function getEnvOutlineMaterial(large = false): THREE.ShaderMaterial {
  if (large) {
    if (!_envLargeOutlineMat) {
      _envLargeOutlineMat = createAnimeOutlineMaterial({
        thickness: 0.16,
        fadeStart: 180,
        fadeEnd: 560,
      });
    }
    return _envLargeOutlineMat;
  }
  if (!_envSmallOutlineMat) {
    _envSmallOutlineMat = createAnimeOutlineMaterial({
      thickness: 0.055,
      fadeStart: 105,
      fadeEnd: 340,
    });
  }
  return _envSmallOutlineMat;
}

/**
 * Adds a sleek BackSide anime ink outline shell to every solid Mesh inside a Group/Object3D.
 * Skips transparent, additive, aura, shield, or already-outlined meshes cleanly.
 */
export function applyAnimeOutlineToObject(
  root: THREE.Object3D,
  material: THREE.ShaderMaterial,
  skipNames: string[] = []
) {
  const targets: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData.__isOutline || obj.userData.__skipOutline) return;
    if (skipNames.some((n) => obj.name.includes(n))) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) return;
    if (mat.transparent && (mat.opacity ?? 1) < 0.92) return;
    if (mat.blending === THREE.AdditiveBlending) return;
    // Skip tiny eye/detail geometry so anime faces stay razor sharp!
    const box = obj.geometry.boundingBox;
    if (!box) obj.geometry.computeBoundingBox();
    const bb = obj.geometry.boundingBox;
    if (bb) {
      const sz = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
      if (sz < 0.085) return;
    }
    targets.push(obj);
  });

  for (const mesh of targets) {
    const outline = new THREE.Mesh(mesh.geometry, material);
    outline.userData.__isOutline = true;
    outline.castShadow = false;
    outline.receiveShadow = false;
    outline.frustumCulled = mesh.frustumCulled;
    mesh.add(outline);
  }
}
