import * as THREE from 'three';

export interface CharacterTextureSet {
  skinNormal: THREE.CanvasTexture;
  fabricMap: THREE.CanvasTexture;
  fabricNormal: THREE.CanvasTexture;
  leatherNormal: THREE.CanvasTexture;
  metalNormal: THREE.CanvasTexture;
  hairStrandMap: THREE.CanvasTexture;
  hairNormal: THREE.CanvasTexture;
  irisCache: Map<string, THREE.CanvasTexture>;
  getIrisMap: (hexColor: string, style?: string) => THREE.CanvasTexture;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function heightCanvasToNormal(heightCanvas: HTMLCanvasElement, strength: number, rx = 1, ry = 1): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const dst = img.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      dst[i] = Math.round((dx * inv * 0.5 + 0.5) * 255);
      dst[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      dst[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      dst[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  return tex;
}

function makeIrisCanvasTexture(hexColor: string, style = 'determined'): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.52;
  const baseCol = new THREE.Color(hexColor);
  const darkCol = baseCol.clone().multiplyScalar(0.28);
  const deepCol = baseCol.clone().multiplyScalar(0.14);
  const brightCol = baseCol.clone().lerp(new THREE.Color('#ffffff'), 0.45);
  const rimCol = baseCol.clone().lerp(new THREE.Color('#bae6fd'), 0.3);

  ctx.clearRect(0, 0, size, size);

  // Subtle sclera ambient tint so edges nestle softly into 3D socket
  ctx.fillStyle = '#edf1f6';
  ctx.fillRect(0, 0, size, size);

  // Soft upper eyelid shadow across sclera
  const scleraGrad = ctx.createLinearGradient(0, 0, 0, size);
  scleraGrad.addColorStop(0, 'rgba(28, 38, 62, 0.38)');
  scleraGrad.addColorStop(0.28, 'rgba(28, 38, 62, 0.08)');
  scleraGrad.addColorStop(1, 'rgba(220, 228, 240, 0.08)');
  ctx.fillStyle = scleraGrad;
  ctx.fillRect(0, 0, size, size);

  const rx = style === 'sharp' ? 68 : style === 'fierce' ? 64 : 74;
  const ry = style === 'sharp' ? 76 : style === 'fierce' ? 72 : 84;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);

  // Outer limbal dark ring
  const irisGrad = ctx.createRadialGradient(0, -10, rx * 0.16, 0, 0, rx);
  irisGrad.addColorStop(0, `#${deepCol.getHexString()}`);
  irisGrad.addColorStop(0.45, `#${baseCol.getHexString()}`);
  irisGrad.addColorStop(0.78, `#${darkCol.getHexString()}`);
  irisGrad.addColorStop(0.95, '#0b101d');
  irisGrad.addColorStop(1, 'rgba(11,16,29,0)');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();

  // Radial anime iris striations
  const rng = seededRand(90210);
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? `rgba(255,255,255,0.22)` : `#${brightCol.getHexString()}55`;
    ctx.lineWidth = 1.2 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rx * 0.28, Math.sin(a) * rx * 0.28);
    ctx.lineTo(Math.cos(a) * rx * (0.72 + rng() * 0.16), Math.sin(a) * rx * (0.72 + rng() * 0.16));
    ctx.stroke();
  }

  // Luminous lower crescent bounce (signature cinematic anime eye!)
  const crescent = ctx.createRadialGradient(0, rx * 0.34, 2, 0, rx * 0.28, rx * 0.62);
  crescent.addColorStop(0, `#${brightCol.getHexString()}ee`);
  crescent.addColorStop(0.55, `#${rimCol.getHexString()}70`);
  crescent.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = crescent;
  ctx.beginPath();
  ctx.arc(0, rx * 0.12, rx * 0.72, 0.18 * Math.PI, 0.82 * Math.PI);
  ctx.fill();

  // Crisp deep pupil
  ctx.fillStyle = '#060911';
  ctx.beginPath();
  ctx.arc(0, 0, style === 'fierce' ? rx * 0.27 : rx * 0.32, 0, Math.PI * 2);
  ctx.fill();

  // Upper shadow under brow/lid
  const topShade = ctx.createLinearGradient(0, -rx, 0, -rx * 0.05);
  topShade.addColorStop(0, 'rgba(6,10,20,0.72)');
  topShade.addColorStop(1, 'rgba(6,10,20,0)');
  ctx.fillStyle = topShade;
  ctx.beginPath();
  ctx.arc(0, 0, rx, Math.PI, Math.PI * 2);
  ctx.fill();

  // Dual specular anime catchlights
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.beginPath();
  ctx.ellipse(-rx * 0.32, -rx * 0.32, rx * 0.18, rx * 0.13, -0.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.beginPath();
  ctx.arc(rx * 0.28, rx * 0.22, rx * 0.08, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

let cachedSet: CharacterTextureSet | null = null;

export function getCharacterTextureSet(maxAniso = 4): CharacterTextureSet {
  if (cachedSet) return cachedSet;

  // 1. Subtle skin micro-pore / grain normal map
  const sC = document.createElement('canvas');
  sC.width = 128;
  sC.height = 128;
  const sCtx = sC.getContext('2d')!;
  const sRng = seededRand(101);
  sCtx.fillStyle = '#808080';
  sCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1600; i++) {
    const v = 116 + Math.floor(sRng() * 24);
    sCtx.fillStyle = `rgb(${v},${v},${v})`;
    sCtx.fillRect(sRng() * 128, sRng() * 128, 2, 2);
  }
  const skinNormal = heightCanvasToNormal(sC, 0.45, 3, 3);

  // 2. Woven cotton martial arts gi fabric albedo + normal (with seam grain!)
  const fCol = document.createElement('canvas');
  fCol.width = 256;
  fCol.height = 256;
  const fCtx = fCol.getContext('2d')!;
  const fH = document.createElement('canvas');
  fH.width = 256;
  fH.height = 256;
  const fhCtx = fH.getContext('2d')!;
  fCtx.fillStyle = '#f2f2f2';
  fCtx.fillRect(0, 0, 256, 256);
  fhCtx.fillStyle = '#7c7c7c';
  fhCtx.fillRect(0, 0, 256, 256);
  const fRng = seededRand(202);
  // Subtle woven cross-hatch threads
  for (let y = 0; y < 256; y += 4) {
    const bright = 228 + Math.floor(fRng() * 22);
    fCtx.fillStyle = `rgb(${bright},${bright},${bright})`;
    fCtx.fillRect(0, y, 256, 2);
    const hv = 104 + Math.floor(fRng() * 48);
    fhCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    fhCtx.fillRect(0, y, 256, 2);
  }
  for (let x = 0; x < 256; x += 4) {
    fCtx.fillStyle = x % 8 === 0 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.05)';
    fCtx.fillRect(x, 0, 2, 256);
    fhCtx.fillStyle = x % 8 === 0 ? 'rgba(40,40,40,0.28)' : 'rgba(220,220,220,0.25)';
    fhCtx.fillRect(x, 0, 2, 256);
  }
  // Soft diagonal cloth drape wrinkle shading
  for (let i = 0; i < 12; i++) {
    const gx = fRng() * 256;
    const grad = fhCtx.createLinearGradient(gx - 20, 0, gx + 20, 256);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    fhCtx.fillStyle = grad;
    fhCtx.fillRect(0, 0, 256, 256);
    fCtx.fillStyle = grad;
    fCtx.fillRect(0, 0, 256, 256);
  }
  const fabricMap = new THREE.CanvasTexture(fCol);
  fabricMap.wrapS = THREE.RepeatWrapping;
  fabricMap.wrapT = THREE.RepeatWrapping;
  fabricMap.repeat.set(2, 2);
  fabricMap.colorSpace = THREE.SRGBColorSpace;
  fabricMap.anisotropy = Math.min(4, maxAniso);
  const fabricNormal = heightCanvasToNormal(fH, 1.35, 2, 2);

  // 3. Stitched leather normal map (boots, belts, gloves)
  const lC = document.createElement('canvas');
  lC.width = 128;
  lC.height = 128;
  const lCtx = lC.getContext('2d')!;
  const lRng = seededRand(303);
  lCtx.fillStyle = '#808080';
  lCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 96 + Math.floor(lRng() * 64);
    lCtx.fillStyle = `rgb(${v},${v},${v})`;
    lCtx.beginPath();
    lCtx.arc(lRng() * 128, lRng() * 128, 1.5 + lRng() * 2.5, 0, Math.PI * 2);
    lCtx.fill();
  }
  // Stitch line
  lCtx.strokeStyle = '#d8d8d8';
  lCtx.lineWidth = 1.6;
  lCtx.setLineDash([4, 4]);
  lCtx.beginPath();
  lCtx.moveTo(0, 16);
  lCtx.lineTo(128, 16);
  lCtx.moveTo(0, 112);
  lCtx.lineTo(128, 112);
  lCtx.stroke();
  const leatherNormal = heightCanvasToNormal(lC, 1.55, 2, 2);

  // 4. Brushed armor metal normal map
  const mC = document.createElement('canvas');
  mC.width = 128;
  mC.height = 128;
  const mCtx = mC.getContext('2d')!;
  const mRng = seededRand(404);
  mCtx.fillStyle = '#808080';
  mCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) {
    const v = 112 + Math.floor(mRng() * 34);
    mCtx.fillStyle = `rgb(${v},${v},${v})`;
    mCtx.fillRect(0, y, 128, 1);
  }
  // Panel bevel seam
  mCtx.strokeStyle = '#404040';
  mCtx.lineWidth = 2;
  mCtx.strokeRect(4, 4, 120, 120);
  const metalNormal = heightCanvasToNormal(mC, 1.15, 1, 1);

  // 5. Anisotropic hair strand albedo + normal
  const hCol = document.createElement('canvas');
  hCol.width = 256;
  hCol.height = 256;
  const hcCtx = hCol.getContext('2d')!;
  const hH = document.createElement('canvas');
  hH.width = 256;
  hH.height = 256;
  const hhCtx = hH.getContext('2d')!;
  hcCtx.fillStyle = '#e4e4e4';
  hcCtx.fillRect(0, 0, 256, 256);
  hhCtx.fillStyle = '#707070';
  hhCtx.fillRect(0, 0, 256, 256);
  const hRng = seededRand(505);
  for (let i = 0; i < 340; i++) {
    const x = hRng() * 256;
    const w = 1 + hRng() * 2.2;
    const tone = 165 + Math.floor(hRng() * 90);
    hcCtx.fillStyle = `rgb(${tone},${tone},${tone})`;
    hcCtx.fillRect(x, 0, w, 256);
    const hv = 65 + Math.floor(hRng() * 145);
    hhCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hhCtx.fillRect(x, 0, w, 256);
  }
  // Natural root-to-tip anime sheen band
  const sheen = hcCtx.createLinearGradient(0, 0, 0, 256);
  sheen.addColorStop(0, 'rgba(30,30,30,0.22)');
  sheen.addColorStop(0.32, 'rgba(255,255,255,0.28)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(1, 'rgba(40,40,40,0.16)');
  hcCtx.fillStyle = sheen;
  hcCtx.fillRect(0, 0, 256, 256);

  const hairStrandMap = new THREE.CanvasTexture(hCol);
  hairStrandMap.wrapS = THREE.RepeatWrapping;
  hairStrandMap.wrapT = THREE.RepeatWrapping;
  hairStrandMap.colorSpace = THREE.SRGBColorSpace;
  hairStrandMap.anisotropy = Math.min(4, maxAniso);
  const hairNormal = heightCanvasToNormal(hH, 1.85, 1, 1);

  const irisCache = new Map<string, THREE.CanvasTexture>();

  cachedSet = {
    skinNormal,
    fabricMap,
    fabricNormal,
    leatherNormal,
    metalNormal,
    hairStrandMap,
    hairNormal,
    irisCache,
    getIrisMap: (hexColor: string, style = 'determined') => {
      const key = `${hexColor.toLowerCase()}_${style}`;
      let t = irisCache.get(key);
      if (!t) {
        t = makeIrisCanvasTexture(hexColor, style);
        irisCache.set(key, t);
      }
      return t;
    },
    dispose: () => {
      skinNormal.dispose();
      fabricMap.dispose();
      fabricNormal.dispose();
      leatherNormal.dispose();
      metalNormal.dispose();
      hairStrandMap.dispose();
      hairNormal.dispose();
      irisCache.forEach((t) => t.dispose());
      irisCache.clear();
      cachedSet = null;
    },
  };
  return cachedSet;
}
