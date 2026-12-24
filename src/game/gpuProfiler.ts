import { GraphicsQuality } from './types';

export interface GpuCapabilities {
  gpuLabel: string;
  webglVersion: 1 | 2 | 0;
  maxTextureSize: number;
  maxAnisotropy: number;
  isSoftwareGl: boolean;
  isLegacyGpu: boolean;
  recommendedPreset: GraphicsQuality;
  extensions: string[];
  warnings: string[];
}

export function detectGpuCapabilitiesFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null
): GpuCapabilities {
  if (!gl) {
    return {
      gpuLabel: 'WebGL Unavailable',
      webglVersion: 0,
      maxTextureSize: 1024,
      maxAnisotropy: 1,
      isSoftwareGl: true,
      isLegacyGpu: true,
      recommendedPreset: 'low',
      extensions: [],
      warnings: ['No WebGL context available — using minimal fallback mode.'],
    };
  }

  const webglVersion: 1 | 2 =
    typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? 2 : 1;

  let gpuLabel = 'Standard WebGL GPU';
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const param = dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    gpuLabel = String(gl.getParameter(param) || gpuLabel);
  } catch {
    // Keep generic label
  }

  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048);
  const anisoExt =
    gl.getExtension('EXT_texture_filter_anisotropic') ||
    gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
    gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
  const maxAnisotropy = anisoExt
    ? Math.min(8, Number(gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4))
    : 1;

  const checkExts = [
    'EXT_texture_filter_anisotropic',
    'OES_standard_derivatives',
    'WEBGL_depth_texture',
    'OES_vertex_array_object',
    'ANGLE_instanced_arrays',
    'OES_element_index_uint',
  ];
  const extensions = checkExts.filter((e) => {
    try {
      return Boolean(gl.getExtension(e));
    } catch {
      return false;
    }
  });

  const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuLabel);
  const isLegacyGpu =
    /GT\s*6[0-3]0|GT\s*5\d0|GT\s*4\d0|GT\s*2\d0|GeForce\s*(9|8|7|6)|Intel.*HD\s*(2000|3000|4000|Graphics$)|Radeon.*HD\s*(5|6|4|3)/i.test(
      gpuLabel
    ) ||
    webglVersion === 1 ||
    maxTextureSize <= 4096;

  const warnings: string[] = [];
  if (webglVersion === 1) {
    warnings.push('WebGL 1 fallback active — using legacy-safe shaders.');
  }
  if (isLegacyGpu && !isSoftwareGl) {
    warnings.push('Legacy GPU detected — Balanced/Low preset recommended for smooth FPS.');
  }
  if (maxTextureSize < 4096) {
    warnings.push(`Limited max texture size (${maxTextureSize}px) — capping textures automatically.`);
  }

  let recommendedPreset: GraphicsQuality = 'medium';
  if (isSoftwareGl) {
    recommendedPreset = 'low';
  } else if (isLegacyGpu) {
    recommendedPreset = 'low';
  } else if (/RTX|RX\s*(6|7)\d{3}|M[1-4]\s*(Pro|Max|Ultra)/i.test(gpuLabel)) {
    recommendedPreset = 'high';
  }

  return {
    gpuLabel: gpuLabel.replace(/ANGLE\s*\(|\)\s*$/g, '').slice(0, 62),
    webglVersion,
    maxTextureSize,
    maxAnisotropy,
    isSoftwareGl,
    isLegacyGpu,
    recommendedPreset,
    extensions,
    warnings,
  };
}

export function detectGpuCapabilities(): GpuCapabilities {
  if (typeof document === 'undefined') {
    return {
      gpuLabel: 'Headless',
      webglVersion: 2,
      maxTextureSize: 4096,
      maxAnisotropy: 4,
      isSoftwareGl: true,
      isLegacyGpu: false,
      recommendedPreset: 'medium',
      extensions: [],
      warnings: [],
    };
  }

  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    const probeCanvas = document.createElement('canvas');
    gl =
      (probeCanvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (probeCanvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (probeCanvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
  } catch {
    gl = null;
  }

  const caps = detectGpuCapabilitiesFromContext(gl);

  // Free the temporary probe context cleanly
  if (gl) {
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore
    }
  }

  return caps;
}

/**
 * Gradual dynamic performance scaler:
 * Adjusts renderScale, vegetation density, and shadow distance smoothly when FPS drops
 * without downgrading close-range character geometry.
 */
export class AdaptiveQualityController {
  private accumTime = 0;
  private accumFrames = 0;
  private cooldown = 0;
  public currentScaleMult = 1.0;
  public currentVegMult = 1.0;
  public currentShadowMult = 1.0;

  public reset() {
    this.accumTime = 0;
    this.accumFrames = 0;
    this.cooldown = 2.0;
    this.currentScaleMult = 1.0;
    this.currentVegMult = 1.0;
    this.currentShadowMult = 1.0;
  }

  public sample(dt: number, enabled: boolean, isSoftwareGl: boolean): boolean {
    if (!enabled || isSoftwareGl) return false;
    if (this.cooldown > 0) {
      this.cooldown -= dt;
      return false;
    }
    this.accumTime += dt;
    this.accumFrames += 1;
    if (this.accumTime < 1.5) return false;

    const avgFps = this.accumFrames / this.accumTime;
    this.accumTime = 0;
    this.accumFrames = 0;

    let changed = false;
    if (avgFps < 26) {
      if (this.currentScaleMult > 0.72) {
        this.currentScaleMult = Math.max(0.72, this.currentScaleMult - 0.1);
        changed = true;
      } else if (this.currentVegMult > 0.45) {
        this.currentVegMult = Math.max(0.45, this.currentVegMult - 0.15);
        changed = true;
      } else if (this.currentShadowMult > 0.65) {
        this.currentShadowMult = Math.max(0.65, this.currentShadowMult - 0.15);
        changed = true;
      }
      this.cooldown = 2.5;
    } else if (avgFps > 54) {
      if (this.currentScaleMult < 1.0) {
        this.currentScaleMult = Math.min(1.0, this.currentScaleMult + 0.08);
        changed = true;
      } else if (this.currentVegMult < 1.0) {
        this.currentVegMult = Math.min(1.0, this.currentVegMult + 0.12);
        changed = true;
      } else if (this.currentShadowMult < 1.0) {
        this.currentShadowMult = Math.min(1.0, this.currentShadowMult + 0.12);
        changed = true;
      }
      this.cooldown = 4.0;
    }
    return changed;
  }
}
