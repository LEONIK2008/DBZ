import * as THREE from 'three';

export interface ProceduralTextures {
  toonGradient: THREE.DataTexture;
  contactShadow: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  grassNormal: THREE.CanvasTexture;
  rockMap: THREE.CanvasTexture;
  rockNormal: THREE.CanvasTexture;
  cityFacade: THREE.CanvasTexture;
  woodPlank: THREE.CanvasTexture;
  cloudPuff: THREE.CanvasTexture;
  waterNormal: THREE.CanvasTexture;
  // Tree bark PBR maps + normals
  barkOak: THREE.CanvasTexture;
  barkOakNormal: THREE.CanvasTexture;
  barkPine: THREE.CanvasTexture;
  barkPineNormal: THREE.CanvasTexture;
  barkBirch: THREE.CanvasTexture;
  barkBirchNormal: THREE.CanvasTexture;
  barkAncient: THREE.CanvasTexture;
  barkAncientNormal: THREE.CanvasTexture;
  // High-detail alpha-cutout leaf/needle/understory cards
  leafOak: THREE.CanvasTexture;
  leafPine: THREE.CanvasTexture;
  leafBroad: THREE.CanvasTexture;
  leafBirch: THREE.CanvasTexture;
  leafFern: THREE.CanvasTexture;
  leafGrass: THREE.CanvasTexture;
  // High-detail curling ki-flame & branching power-vein (nerve) energy maps
  energyVeinMap: THREE.CanvasTexture;
  auraCurlMap: THREE.CanvasTexture;
  // Keep legacy aliases used elsewhere
  grassDetail: THREE.CanvasTexture;
  cliffDetail: THREE.CanvasTexture;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Convert a grayscale height canvas into a true tangent-space normal map via Sobel filter
function heightToNormal(heightCanvas: HTMLCanvasElement, strength = 2.6, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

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
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function makeBarkPair(
  style: 'oak' | 'pine' | 'birch' | 'ancient',
  maxAniso: number
): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 256;
  const rng = seededRand(style === 'oak' ? 11 : style === 'pine' ? 23 : style === 'birch' ? 37 : 53);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;

  if (style === 'birch') {
    cCtx.fillStyle = '#ddd7cb';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(0, 0, size, size);

    // Subtle papery horizontal sheen variations
    for (let i = 0; i < 420; i++) {
      const y = rng() * size;
      const w = 18 + rng() * 64;
      const x = rng() * size;
      const shade = 205 + Math.floor(rng() * 35);
      cCtx.fillStyle = `rgba(${shade},${shade - 4},${shade - 12},0.4)`;
      cCtx.fillRect(x, y, w, 1 + rng() * 2.5);
    }
    // Signature dark horizontal lenticels & diamond knots
    for (let i = 0; i < 110; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const w = 8 + rng() * 38;
      const h = 1.5 + rng() * 4.5;
      cCtx.fillStyle = rng() > 0.3 ? '#3b3732' : '#575249';
      cCtx.fillRect(x, y, w, h);
      hCtx.fillStyle = '#404040';
      hCtx.fillRect(x, y, w, h);
    }
    for (let i = 0; i < 8; i++) {
      const kx = rng() * size;
      const ky = rng() * size;
      cCtx.fillStyle = '#2c2723';
      cCtx.beginPath();
      cCtx.ellipse(kx, ky, 9 + rng() * 7, 5 + rng() * 5, 0, 0, Math.PI * 2);
      cCtx.fill();
      hCtx.fillStyle = '#181818';
      hCtx.beginPath();
      hCtx.ellipse(kx, ky, 9, 5, 0, 0, Math.PI * 2);
      hCtx.fill();
    }
  } else {
    const baseCol = style === 'pine' ? '#5c3c29' : style === 'ancient' ? '#3a342c' : '#4a3a2c';
    cCtx.fillStyle = baseCol;
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#707070';
    hCtx.fillRect(0, 0, size, size);

    // Deep vertical furrowed bark ridges
    const ridgeCount = style === 'pine' ? 56 : style === 'ancient' ? 48 : 68;
    for (let i = 0; i < ridgeCount; i++) {
      let x = (i / ridgeCount) * size + (rng() - 0.5) * 4;
      const width = style === 'pine' ? 4 + rng() * 6 : 2.5 + rng() * 4.5;
      const bright = rng();
      if (style === 'pine') {
        const r = Math.round(92 + bright * 46);
        const g = Math.round(58 + bright * 30);
        const b = Math.round(38 + bright * 18);
        cCtx.strokeStyle = `rgb(${r},${g},${b})`;
      } else if (style === 'ancient') {
        const r = Math.round(52 + bright * 40);
        const g = Math.round(48 + bright * 38);
        const b = Math.round(40 + bright * 28);
        cCtx.strokeStyle = `rgb(${r},${g},${b})`;
      } else {
        const r = Math.round(64 + bright * 42);
        const g = Math.round(52 + bright * 34);
        const b = Math.round(40 + bright * 24);
        cCtx.strokeStyle = `rgb(${r},${g},${b})`;
      }
      cCtx.lineWidth = width;
      cCtx.beginPath();
      cCtx.moveTo(x, 0);
      for (let y = 16; y <= size; y += 16) {
        x += (rng() - 0.5) * (style === 'ancient' ? 9 : 4.5);
        cCtx.lineTo(x, y);
      }
      cCtx.stroke();

      const hv = Math.round(135 + bright * 110);
      hCtx.strokeStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.lineWidth = width;
      hCtx.stroke();

      // Deep dark crack beside ridge
      cCtx.strokeStyle = 'rgba(18, 13, 10, 0.85)';
      cCtx.lineWidth = 1.6 + rng() * 1.4;
      cCtx.stroke();
      hCtx.strokeStyle = '#181818';
      hCtx.lineWidth = 2.0;
      hCtx.stroke();
    }

    // Horizontal scaly breaks (Pine & Ancient)
    for (let i = 0; i < (style === 'pine' ? 90 : 40); i++) {
      const y = rng() * size;
      const x = rng() * size;
      cCtx.fillStyle = 'rgba(20, 14, 10, 0.65)';
      cCtx.fillRect(x, y, 10 + rng() * 18, 1.5 + rng() * 2);
      hCtx.fillStyle = '#252525';
      hCtx.fillRect(x, y, 10 + rng() * 18, 2);
    }

    // Subtle organic moss patches on oak & ancient trunks
    if (style === 'ancient' || style === 'oak') {
      const mossN = style === 'ancient' ? 38 : 14;
      for (let i = 0; i < mossN; i++) {
        const mx = rng() * size;
        const my = rng() * size;
        const mr = 6 + rng() * 16;
        const mg = cCtx.createRadialGradient(mx, my, 1, mx, my, mr);
        mg.addColorStop(0, style === 'ancient' ? 'rgba(66, 98, 46, 0.72)' : 'rgba(68, 92, 46, 0.45)');
        mg.addColorStop(1, 'rgba(68, 92, 46, 0)');
        cCtx.fillStyle = mg;
        cCtx.beginPath();
        cCtx.arc(mx, my, mr, 0, Math.PI * 2);
        cCtx.fill();
      }
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 4);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, maxAniso);

  const normal = heightToNormal(hCanvas, style === 'birch' ? 1.8 : 3.4, 2, 4);
  return { map, normal };
}

function makeLeafClusterTexture(
  kind: 'oak' | 'pine' | 'broad' | 'birch' | 'fern' | 'grass',
  maxAniso: number
): THREE.CanvasTexture {
  const size = 256;
  const rng = seededRand(kind.charCodeAt(0) * 97 + kind.charCodeAt(1) * 13);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  if (kind === 'oak') {
    // Draw fine woody twig skeleton
    ctx.strokeStyle = '#3b2b1e';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(128, 245);
    ctx.quadraticCurveTo(124, 150, 128, 48);
    ctx.stroke();
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const by = 210 - i * 26;
      ctx.beginPath();
      ctx.moveTo(128, by);
      ctx.quadraticCurveTo(128 + side * 36, by - 12, 128 + side * (62 + rng() * 24), by - 28 - rng() * 14);
      ctx.stroke();
    }
    // Draw 58 individually lobed oak leaves with natural gaps & sunlit hue shifts
    for (let i = 0; i < 62; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.pow(rng(), 0.6) * 96;
      const lx = 128 + Math.cos(a) * r;
      const ly = 124 + Math.sin(a) * r * 0.96;
      const rot = a + (rng() - 0.5) * 1.4;
      const ls = 14 + rng() * 14;
      const sun = 1 - Math.hypot(lx - 128, ly - 108) / 135;
      const red = Math.round(48 + sun * 46 + rng() * 26);
      const grn = Math.round(88 + sun * 58 + rng() * 34);
      const blu = Math.round(28 + rng() * 22);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgb(${red},${grn},${blu})`;
      ctx.beginPath();
      ctx.moveTo(0, -ls * 0.72);
      ctx.bezierCurveTo(ls * 0.55, -ls * 0.55, ls * 0.55, -ls * 0.1, ls * 0.34, ls * 0.08);
      ctx.bezierCurveTo(ls * 0.58, ls * 0.3, ls * 0.36, ls * 0.68, 0, ls * 0.78);
      ctx.bezierCurveTo(-ls * 0.36, ls * 0.68, -ls * 0.58, ls * 0.3, -ls * 0.34, ls * 0.08);
      ctx.bezierCurveTo(-ls * 0.55, -ls * 0.1, -ls * 0.55, -ls * 0.55, 0, -ls * 0.72);
      ctx.fill();
      ctx.strokeStyle = `rgba(${Math.min(255, red + 28)},${Math.min(255, grn + 34)},${blu + 12},0.55)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -ls * 0.55);
      ctx.lineTo(0, ls * 0.65);
      ctx.stroke();
      ctx.restore();
    }
  } else if (kind === 'pine') {
    // Woody shoots radiating outwards with hundreds of fine pine needles
    ctx.strokeStyle = '#47301e';
    ctx.lineWidth = 4.5;
    const shoots = 9;
    for (let s = 0; s < shoots; s++) {
      const ang = -Math.PI * 0.92 + (s / (shoots - 1)) * Math.PI * 0.84 + Math.PI / 2;
      const len = 76 + rng() * 44;
      const ex = 128 + Math.sin(ang) * len;
      const ey = 218 - Math.abs(Math.cos(ang)) * len - rng() * 14;
      ctx.beginPath();
      ctx.moveTo(128, 224);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Fan hundreds of crisp evergreen needles along each shoot
      const steps = 32;
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const bx = 128 + (ex - 128) * t;
        const by = 224 + (ey - 224) * t;
        for (const side of [-1, 1]) {
          const nAng = Math.atan2(ey - 224, ex - 128) + side * (0.48 + rng() * 0.42);
          const nLen = (1 - t * 0.35) * (16 + rng() * 18);
          const g = Math.round(62 + t * 38 + rng() * 28);
          const r = Math.round(28 + t * 18 + rng() * 14);
          const b = Math.round(30 + rng() * 18);
          ctx.strokeStyle = `rgb(${r},${g},${b})`;
          ctx.lineWidth = 2.1;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(nAng) * nLen, by + Math.sin(nAng) * nLen);
          ctx.stroke();
        }
      }
    }
  } else if (kind === 'broad') {
    // Lush tropical broad leaves with distinct midribs & serrated highlights
    const fronds = 13;
    for (let i = 0; i < fronds; i++) {
      const a = -Math.PI * 0.8 + (i / (fronds - 1)) * Math.PI * 1.6 - Math.PI / 2;
      const len = 72 + rng() * 44;
      const w = 18 + rng() * 12;
      const g = Math.round(108 + rng() * 54);
      const r = Math.round(38 + rng() * 34);
      const b = Math.round(26 + rng() * 20);
      ctx.save();
      ctx.translate(128, 168);
      ctx.rotate(a);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(w, -len * 0.45, 0, -len);
      ctx.quadraticCurveTo(-w, -len * 0.45, 0, 0);
      ctx.fill();
      ctx.strokeStyle = `rgba(${Math.min(255, r + 42)},${Math.min(255, g + 46)},${b + 20},0.65)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -4);
      ctx.lineTo(0, -len * 0.88);
      ctx.stroke();
      ctx.restore();
    }
  } else if (kind === 'birch') {
    // Delicate hanging birch twigs & golden-emerald diamond leaves
    ctx.strokeStyle = '#4e4740';
    ctx.lineWidth = 2;
    for (let b = 0; b < 5; b++) {
      const ox = 60 + b * 34;
      ctx.beginPath();
      ctx.moveTo(128, 22);
      ctx.quadraticCurveTo((128 + ox) * 0.5, 92, ox + (rng() - 0.5) * 18, 220 + rng() * 22);
      ctx.stroke();
    }
    for (let i = 0; i < 68; i++) {
      const lx = 34 + rng() * 188;
      const ly = 26 + rng() * 204;
      const rot = (rng() - 0.5) * 2.2;
      const ls = 11 + rng() * 10;
      const warm = rng();
      const r = Math.round(92 + warm * 68);
      const g = Math.round(138 + warm * 54);
      const b = Math.round(40 + rng() * 24);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(0, -ls);
      ctx.lineTo(ls * 0.62, -ls * 0.1);
      ctx.lineTo(0, ls * 0.82);
      ctx.lineTo(-ls * 0.62, -ls * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  } else if (kind === 'fern') {
    // Pinnate forest fern frond
    ctx.strokeStyle = '#2d5c24';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(128, 248);
    ctx.quadraticCurveTo(126, 130, 128, 18);
    ctx.stroke();
    for (let i = 0; i < 16; i++) {
      const t = i / 15;
      const y = 232 - t * 198;
      const span = Math.sin(t * Math.PI * 0.92 + 0.18) * 68;
      for (const side of [-1, 1]) {
        const g = Math.round(96 + t * 52 + rng() * 22);
        ctx.fillStyle = `rgb(${40 + Math.round(t * 24)},${g},${28})`;
        ctx.beginPath();
        ctx.moveTo(128, y);
        ctx.quadraticCurveTo(128 + side * span * 0.55, y - 10, 128 + side * span, y - 14);
        ctx.quadraticCurveTo(128 + side * span * 0.5, y + 6, 128, y + 5);
        ctx.fill();
      }
    }
  } else {
    // Tall wild grass tuft with tapering arched blades
    for (let i = 0; i < 26; i++) {
      const bx = 38 + rng() * 180;
      const h = 115 + rng() * 128;
      const lean = (bx - 128) * 0.42 + (rng() - 0.5) * 44;
      const bw = 6 + rng() * 5;
      const gr = ctx.createLinearGradient(bx, 256, bx + lean, 256 - h);
      gr.addColorStop(0, '#2a4d22');
      gr.addColorStop(0.55, rng() > 0.35 ? '#4c8432' : '#5f9438');
      gr.addColorStop(1, rng() > 0.4 ? '#8fb048' : '#7ea844');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.moveTo(bx - bw * 0.5, 256);
      ctx.quadraticCurveTo(bx + lean * 0.4, 256 - h * 0.6, bx + lean, 256 - h);
      ctx.quadraticCurveTo(bx + lean * 0.45 + bw * 0.3, 256 - h * 0.55, bx + bw * 0.5, 256);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export function createProceduralTextures(maxAnisotropy = 4): ProceduralTextures {
  // Subtle cinematic gradient ramp (kept for compatibility)
  const gradData = new Uint8Array([108, 108, 108, 255, 160, 160, 160, 255, 215, 215, 215, 255, 255, 255, 255, 255]);
  const toonGradient = new THREE.DataTexture(gradData, 4, 1, THREE.RGBAFormat);
  toonGradient.minFilter = THREE.NearestFilter;
  toonGradient.magFilter = THREE.NearestFilter;
  toonGradient.wrapS = THREE.ClampToEdgeWrapping;
  toonGradient.wrapT = THREE.ClampToEdgeWrapping;
  toonGradient.generateMipmaps = false;
  toonGradient.colorSpace = THREE.NoColorSpace;
  toonGradient.needsUpdate = true;

  // Soft radial contact shadow
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const sCtx = shadowCanvas.getContext('2d')!;
  const grad = sCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(6, 10, 18, 0.62)');
  grad.addColorStop(0.5, 'rgba(6, 10, 18, 0.25)');
  grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
  sCtx.fillStyle = grad;
  sCtx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shadowCanvas);
  contactShadow.colorSpace = THREE.SRGBColorSpace;

  // High-detail natural meadow ground albedo + height -> normal
  const gRng = seededRand(701);
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 512;
  gCanvas.height = 512;
  const gCtx = gCanvas.getContext('2d')!;
  const ghCanvas = document.createElement('canvas');
  ghCanvas.width = 512;
  ghCanvas.height = 512;
  const ghCtx = ghCanvas.getContext('2d')!;

  gCtx.fillStyle = '#e2ebd3';
  gCtx.fillRect(0, 0, 512, 512);
  ghCtx.fillStyle = '#808080';
  ghCtx.fillRect(0, 0, 512, 512);

  // Soft organic soil, clover & sunlit meadow blotches
  for (let i = 0; i < 240; i++) {
    const x = gRng() * 512;
    const y = gRng() * 512;
    const r = 14 + gRng() * 56;
    const kind = gRng();
    const gr = gCtx.createRadialGradient(x, y, 2, x, y, r);
    if (kind < 0.38) {
      gr.addColorStop(0, 'rgba(156, 174, 132, 0.25)');
      gr.addColorStop(1, 'rgba(210, 224, 190, 0)');
    } else if (kind < 0.72) {
      gr.addColorStop(0, 'rgba(246, 250, 212, 0.28)');
      gr.addColorStop(1, 'rgba(220, 232, 198, 0)');
    } else {
      // Subtle warm earth/loam micro-patch
      gr.addColorStop(0, 'rgba(182, 170, 142, 0.2)');
      gr.addColorStop(1, 'rgba(215, 226, 198, 0)');
    }
    gCtx.fillStyle = gr;
    gCtx.beginPath();
    gCtx.arc(x, y, r, 0, Math.PI * 2);
    gCtx.fill();

    const hgr = ghCtx.createRadialGradient(x, y, 2, x, y, r);
    hgr.addColorStop(0, kind < 0.38 ? 'rgba(60,60,60,0.3)' : 'rgba(195,195,195,0.28)');
    hgr.addColorStop(1, 'rgba(128,128,128,0)');
    ghCtx.fillStyle = hgr;
    ghCtx.beginPath();
    ghCtx.arc(x, y, r, 0, Math.PI * 2);
    ghCtx.fill();
  }
  // Micro grass blades, sunlit clover tufts & tiny pebbles
  for (let i = 0; i < 12000; i++) {
    const x = gRng() * 512;
    const y = gRng() * 512;
    const isPebble = gRng() < 0.025;
    if (isPebble) {
      const pv = 175 + Math.floor(gRng() * 48);
      gCtx.fillStyle = `rgb(${pv + 8}, ${pv + 4}, ${pv - 8})`;
      gCtx.fillRect(x, y, 2 + gRng() * 2.5, 2 + gRng() * 2);
      ghCtx.fillStyle = `rgb(${215},${215},${215})`;
      ghCtx.fillRect(x, y, 2.5, 2.5);
    } else {
      const v = 192 + Math.floor(gRng() * 63);
      const warm = gRng() < 0.22 ? 12 : 0;
      gCtx.fillStyle = `rgb(${Math.min(255, v - 8 + warm)}, ${Math.min(255, v + 8)}, ${Math.max(0, v - 26)})`;
      gCtx.fillRect(x, y, 1.5 + gRng() * 2.8, 2 + gRng() * 5.2);
      const hv = 94 + Math.floor(gRng() * 128);
      ghCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      ghCtx.fillRect(x, y, 2, 3);
    }
  }
  // Scattered subtle clover/leaf clusters
  for (let i = 0; i < 320; i++) {
    const cx = gRng() * 512;
    const cy = gRng() * 512;
    const rad = 1.6 + gRng() * 2.4;
    gCtx.fillStyle = gRng() > 0.35 ? 'rgba(148, 190, 120, 0.38)' : 'rgba(244, 240, 196, 0.32)';
    gCtx.beginPath();
    gCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    gCtx.fill();
  }
  const grassMap = new THREE.CanvasTexture(gCanvas);
  grassMap.wrapS = THREE.RepeatWrapping;
  grassMap.wrapT = THREE.RepeatWrapping;
  grassMap.repeat.set(46, 46);
  grassMap.colorSpace = THREE.SRGBColorSpace;
  grassMap.anisotropy = Math.min(8, maxAnisotropy);
  const grassNormal = heightToNormal(ghCanvas, 2.35, 46, 46);

  // Stratified natural cliff granite albedo + mossy crevices + normal
  const rRng = seededRand(811);
  const rCanvas = document.createElement('canvas');
  rCanvas.width = 512;
  rCanvas.height = 512;
  const rCtx = rCanvas.getContext('2d')!;
  const rhCanvas = document.createElement('canvas');
  rhCanvas.width = 512;
  rhCanvas.height = 512;
  const rhCtx = rhCanvas.getContext('2d')!;
  rCtx.fillStyle = '#6c6862';
  rCtx.fillRect(0, 0, 512, 512);
  rhCtx.fillStyle = '#787878';
  rhCtx.fillRect(0, 0, 512, 512);

  // Multi-band sedimentary rock strata with warm/cool mineral variation
  for (let y = 0; y < 512; y += 4) {
    const wave = Math.sin(y * 0.085) * 26 + Math.sin(y * 0.023 + 1.2) * 18;
    const shade = 80 + Math.floor(wave + rRng() * 42);
    const warmShift = Math.floor(Math.sin(y * 0.045) * 10);
    rCtx.fillStyle = `rgb(${Math.min(255, Math.max(20, shade + 6 + warmShift))},${Math.min(255, Math.max(20, shade + 1))},${Math.min(255, Math.max(20, shade - 7 - warmShift))})`;
    rCtx.fillRect(0, y, 512, 4 + rRng() * 4);
    rhCtx.fillStyle = `rgb(${Math.min(255, Math.max(20, shade))},${Math.min(255, Math.max(20, shade))},${Math.min(255, Math.max(20, shade))})`;
    rhCtx.fillRect(0, y, 512, 5);
  }
  // Mineral grain & subtle mossy crevice pockets
  for (let i = 0; i < 220; i++) {
    const x = rRng() * 512;
    const y = rRng() * 512;
    const isMoss = rRng() < 0.22;
    const r = 6 + rRng() * 20;
    const mg = rCtx.createRadialGradient(x, y, 1, x, y, r);
    if (isMoss) {
      mg.addColorStop(0, 'rgba(72, 114, 62, 0.34)');
      mg.addColorStop(1, 'rgba(72, 114, 62, 0)');
    } else {
      const m = 135 + Math.floor(rRng() * 55);
      mg.addColorStop(0, `rgba(${m},${m - 4},${m - 12},0.18)`);
      mg.addColorStop(1, 'rgba(110,108,104,0)');
    }
    rCtx.fillStyle = mg;
    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();
  }
  // Crisp angular rock fractures
  for (let i = 0; i < 210; i++) {
    const x = rRng() * 512;
    const y = rRng() * 512;
    const ex = x + (rRng() - 0.5) * 72;
    const ey = y + 14 + rRng() * 52;
    rCtx.strokeStyle = 'rgba(22,20,18,0.48)';
    rCtx.lineWidth = 1 + rRng() * 2.4;
    rCtx.beginPath();
    rCtx.moveTo(x, y);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();
    rhCtx.strokeStyle = '#1d1d1d';
    rhCtx.lineWidth = 2.2;
    rhCtx.beginPath();
    rhCtx.moveTo(x, y);
    rhCtx.lineTo(ex, ey);
    rhCtx.stroke();
  }
  const rockMap = new THREE.CanvasTexture(rCanvas);
  rockMap.wrapS = THREE.RepeatWrapping;
  rockMap.wrapT = THREE.RepeatWrapping;
  rockMap.repeat.set(3, 3);
  rockMap.colorSpace = THREE.SRGBColorSpace;
  rockMap.anisotropy = Math.min(8, maxAnisotropy);
  const rockNormal = heightToNormal(rhCanvas, 4.2, 3, 3);

  // Weathered timber planks
  const wRng = seededRand(907);
  const wpCanvas = document.createElement('canvas');
  wpCanvas.width = 256;
  wpCanvas.height = 256;
  const wpCtx = wpCanvas.getContext('2d')!;
  wpCtx.fillStyle = '#5c3c24';
  wpCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) {
    const v = 78 + Math.floor(wRng() * 28);
    wpCtx.fillStyle = `rgb(${v + 18},${v - 4},${v - 28})`;
    wpCtx.fillRect(0, y, 256, 30);
    wpCtx.fillStyle = '#2a1a10';
    wpCtx.fillRect(0, y + 30, 256, 2);
  }
  const woodPlank = new THREE.CanvasTexture(wpCanvas);
  woodPlank.wrapS = THREE.RepeatWrapping;
  woodPlank.wrapT = THREE.RepeatWrapping;
  woodPlank.colorSpace = THREE.SRGBColorSpace;

  // Neo Metropolis skyscraper curtain-wall glass facade
  const cRng = seededRand(409);
  const cCanvas = document.createElement('canvas');
  cCanvas.width = 256;
  cCanvas.height = 512;
  const cCtx = cCanvas.getContext('2d')!;
  cCtx.fillStyle = '#182436';
  cCtx.fillRect(0, 0, 256, 512);
  for (let y = 8; y < 504; y += 14) {
    for (let x = 6; x < 250; x += 18) {
      const lit = cRng();
      if (lit > 0.78) cCtx.fillStyle = '#a5d8ff';
      else if (lit > 0.66) cCtx.fillStyle = '#fef0c7';
      else if (lit > 0.45) cCtx.fillStyle = '#2a425e';
      else cCtx.fillStyle = '#0e1726';
      cCtx.fillRect(x, y, 13, 8);
    }
  }
  const cityFacade = new THREE.CanvasTexture(cCanvas);
  cityFacade.wrapS = THREE.RepeatWrapping;
  cityFacade.wrapT = THREE.RepeatWrapping;
  cityFacade.colorSpace = THREE.SRGBColorSpace;
  cityFacade.anisotropy = Math.min(8, maxAnisotropy);

  // Volumetric-style soft sunlit cumulus cloud billboard
  const clCanvas = document.createElement('canvas');
  clCanvas.width = 512;
  clCanvas.height = 256;
  const clCtx = clCanvas.getContext('2d')!;
  clCtx.clearRect(0, 0, 512, 256);
  const blobs = [
    [136, 152, 74, '#f8fbff', '#cbd8ea'],
    [224, 114, 96, '#ffffff', '#c7d6eb'],
    [322, 128, 86, '#ffffff', '#cbd9ec'],
    [396, 162, 62, '#f1f5f9', '#b8c9e0'],
    [92, 174, 54, '#eef3fa', '#b7c8df'],
    [260, 164, 78, '#e3ebf5', '#b0c2da'],
  ] as const;
  for (const [bx, by, br, hi, lo] of blobs) {
    const cg = clCtx.createRadialGradient(bx - br * 0.14, by - br * 0.28, br * 0.08, bx, by, br);
    cg.addColorStop(0, hi);
    cg.addColorStop(0.58, lo);
    cg.addColorStop(1, 'rgba(180, 202, 228, 0)');
    clCtx.globalAlpha = 0.88;
    clCtx.fillStyle = cg;
    clCtx.beginPath();
    clCtx.arc(bx, by, br, 0, Math.PI * 2);
    clCtx.fill();
  }
  const cloudPuff = new THREE.CanvasTexture(clCanvas);
  cloudPuff.colorSpace = THREE.SRGBColorSpace;

  // Water ripple height -> normal map
  const wnRng = seededRand(613);
  const wCanvas = document.createElement('canvas');
  wCanvas.width = 256;
  wCanvas.height = 256;
  const wCtx = wCanvas.getContext('2d')!;
  wCtx.fillStyle = '#808080';
  wCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const x = wnRng() * 256;
    const y = wnRng() * 256;
    const rx = 8 + wnRng() * 24;
    const ry = 2 + wnRng() * 5;
    wCtx.fillStyle = wnRng() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(20,20,20,0.22)';
    wCtx.beginPath();
    wCtx.ellipse(x, y, rx, ry, wnRng() * 0.2, 0, Math.PI * 2);
    wCtx.fill();
  }
  const waterNormal = heightToNormal(wCanvas, 2.2, 16, 48);

  const barkOakPair = makeBarkPair('oak', maxAnisotropy);
  const barkPinePair = makeBarkPair('pine', maxAnisotropy);
  const barkBirchPair = makeBarkPair('birch', maxAnisotropy);
  const barkAncientPair = makeBarkPair('ancient', maxAnisotropy);

  // Seamless branching power-nerves & curled ki-vein energy map (for AdditiveBlending)
  const makeEnergyVeinTexture = (): THREE.CanvasTexture => {
    const size = 256;
    const rng = seededRand(4242);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Helper draws seamlessly wrapped stroke across edges
    const strokeWrapped = (
      pts: Array<[number, number]>,
      width: number,
      alpha: number,
      color: string
    ) => {
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          ctx.beginPath();
          ctx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i][0] + ox, pts[i][1] + oy);
          }
          ctx.stroke();
        }
      }
    };

    // Recursive organic branching nerve / lightning vein
    const buildVein = (
      x0: number,
      y0: number,
      angle: number,
      len: number,
      depth: number,
      curlDir: number
    ) => {
      const pts: Array<[number, number]> = [[x0, y0]];
      let x = x0;
      let y = y0;
      let a = angle;
      const steps = depth === 0 ? 12 : 7;
      const stepLen = len / steps;
      for (let s = 1; s <= steps; s++) {
        a += curlDir * 0.16 * Math.sin(s * 0.85) + (rng() - 0.5) * 0.62;
        x += Math.cos(a) * stepLen;
        y += Math.sin(a) * stepLen;
        pts.push([x, y]);
        if (depth < 2 && s > 1 && s < steps && rng() < 0.44) {
          const branchSide = rng() > 0.5 ? 1 : -1;
          buildVein(x, y, a + branchSide * (0.45 + rng() * 0.6), len * 0.54, depth + 1, -branchSide);
        }
      }
      if (depth === 0) {
        strokeWrapped(pts, 7.5, 0.22, '#99e9ff');
        strokeWrapped(pts, 3.2, 0.58, '#e0f7ff');
        strokeWrapped(pts, 1.35, 0.96, '#ffffff');
      } else if (depth === 1) {
        strokeWrapped(pts, 4.2, 0.2, '#b8f0ff');
        strokeWrapped(pts, 1.75, 0.62, '#f0fbff');
        strokeWrapped(pts, 0.85, 0.9, '#ffffff');
      } else {
        strokeWrapped(pts, 1.6, 0.35, '#d8f6ff');
        strokeWrapped(pts, 0.7, 0.75, '#ffffff');
      }
    };

    // Main undulating nerve filaments
    for (let i = 0; i < 14; i++) {
      const sx = rng() * size;
      const sy = rng() * size;
      const ang = -Math.PI * 0.5 + (rng() - 0.5) * 1.4;
      buildVein(sx, sy, ang, 64 + rng() * 52, 0, rng() > 0.5 ? 1 : -1);
    }

    // Tight swirling power curls (energy vortices) nestled along the vein network
    for (let i = 0; i < 18; i++) {
      const cx = rng() * size;
      const cy = rng() * size;
      const maxR = 11 + rng() * 16;
      const startA = rng() * Math.PI * 2;
      const dir = rng() > 0.5 ? 1 : -1;
      const pts: Array<[number, number]> = [];
      for (let t = 0; t <= 18; t++) {
        const u = t / 18;
        const r = maxR * (1 - u * 0.86);
        const a = startA + dir * u * Math.PI * 2.5;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      strokeWrapped(pts, 4.8, 0.18, '#a5f3fc');
      strokeWrapped(pts, 1.9, 0.56, '#ecfeff');
      strokeWrapped(pts, 0.9, 0.85, '#ffffff');
    }

    ctx.globalAlpha = 1;
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(4, maxAnisotropy);
    return t;
  };

  // Seamless rising anime ki-flame curls & spiral ribbon tendrils (for AdditiveBlending)
  const makeAuraCurlTexture = (): THREE.CanvasTexture => {
    const size = 256;
    const rng = seededRand(8808);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = 'round';

    // Soft billowing plasma glow wisps
    for (let i = 0; i < 28; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 18 + rng() * 34;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          const g = ctx.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, r);
          g.addColorStop(0, 'rgba(255,255,255,0.22)');
          g.addColorStop(0.5, 'rgba(220,245,255,0.09)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Rising sculpted S-curve flame curls & tapered tendrils
    for (let i = 0; i < 36; i++) {
      const baseX = rng() * size;
      const baseY = rng() * size;
      const h = 48 + rng() * 88;
      const amp = 10 + rng() * 20;
      const freq = 0.06 + rng() * 0.05;
      const phase = rng() * Math.PI * 2;
      const pts: Array<[number, number]> = [];
      for (let s = 0; s <= 16; s++) {
        const u = s / 16;
        const curl = u > 0.72 ? Math.pow((u - 0.72) / 0.28, 2) * (i % 2 === 0 ? 1 : -1) * 18 : 0;
        const x = baseX + Math.sin(u * h * freq + phase) * amp * (0.4 + 0.6 * u) + curl;
        const y = baseY - u * h;
        pts.push([x, y]);
      }

      const drawRibbon = (w: number, alpha: number, color: string) => {
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = w;
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            ctx.beginPath();
            ctx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
            for (let k = 1; k < pts.length; k++) {
              ctx.lineTo(pts[k][0] + ox, pts[k][1] + oy);
            }
            ctx.stroke();
          }
        }
      };

      drawRibbon(11 + rng() * 7, 0.14, '#c4f1ff');
      drawRibbon(4.2 + rng() * 2.5, 0.44, '#eefbff');
      drawRibbon(1.5, 0.88, '#ffffff');
    }

    ctx.globalAlpha = 1;
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(4, maxAnisotropy);
    return t;
  };

  const energyVeinMap = makeEnergyVeinTexture();
  const auraCurlMap = makeAuraCurlTexture();

  return {
    toonGradient,
    contactShadow,
    grassMap,
    grassNormal,
    rockMap,
    rockNormal,
    cityFacade,
    woodPlank,
    cloudPuff,
    waterNormal,
    barkOak: barkOakPair.map,
    barkOakNormal: barkOakPair.normal,
    barkPine: barkPinePair.map,
    barkPineNormal: barkPinePair.normal,
    barkBirch: barkBirchPair.map,
    barkBirchNormal: barkBirchPair.normal,
    barkAncient: barkAncientPair.map,
    barkAncientNormal: barkAncientPair.normal,
    leafOak: makeLeafClusterTexture('oak', maxAnisotropy),
    leafPine: makeLeafClusterTexture('pine', maxAnisotropy),
    leafBroad: makeLeafClusterTexture('broad', maxAnisotropy),
    leafBirch: makeLeafClusterTexture('birch', maxAnisotropy),
    leafFern: makeLeafClusterTexture('fern', maxAnisotropy),
    leafGrass: makeLeafClusterTexture('grass', maxAnisotropy),
    energyVeinMap,
    auraCurlMap,
    grassDetail: grassMap,
    cliffDetail: rockMap,
  };
}
