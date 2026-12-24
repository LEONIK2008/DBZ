import { GLTFLoader, GLTF } from 'three/addons/loaders/GLTFLoader.js';

export const ASSET_DIRECTORIES = {
  characters: '/assets/characters/',
  animations: '/assets/animations/',
  trees: '/assets/trees/',
  grass: '/assets/grass/',
  terrain: '/assets/terrain/',
  sky: '/assets/sky/',
  environment: '/assets/environment/',
  effects: '/assets/effects/',
  audio: '/assets/audio/',
} as const;

export type AssetCategory = keyof typeof ASSET_DIRECTORIES;

/**
 * Lazy-loading cached GLB/GLTF asset manager.
 * Deduplicates in-flight downloads so models are never loaded twice.
 * Falls back gracefully if an optional external model file is not present yet.
 */
class AssetManager {
  private loader = new GLTFLoader();
  private cache = new Map<string, GLTF>();
  private inflight = new Map<string, Promise<GLTF | null>>();
  private proceduralAssetCount = 0;

  public registerProceduralAssets(count: number) {
    this.proceduralAssetCount = count;
  }

  public getLoadedAssetCount(): number {
    return this.cache.size + this.proceduralAssetCount;
  }

  public getCachedGltfCount(): number {
    return this.cache.size;
  }

  public resolveUrl(category: AssetCategory, filename: string): string {
    return `${ASSET_DIRECTORIES[category]}${filename}`;
  }

  public async loadGltf(url: string): Promise<GLTF | null> {
    if (this.cache.has(url)) return this.cache.get(url)!;
    if (this.inflight.has(url)) return this.inflight.get(url)!;

    const promise = new Promise<GLTF | null>((resolve) => {
      this.loader.load(
        url,
        (gltf) => {
          this.cache.set(url, gltf);
          this.inflight.delete(url);
          resolve(gltf);
        },
        undefined,
        () => {
          // Graceful fallback when optional .glb/.gltf is absent
          this.inflight.delete(url);
          resolve(null);
        }
      );
    });
    this.inflight.set(url, promise);
    return promise;
  }

  public async loadFromCategory(category: AssetCategory, filename: string): Promise<GLTF | null> {
    return this.loadGltf(this.resolveUrl(category, filename));
  }

  public disposeAll() {
    this.cache.clear();
    this.inflight.clear();
  }
}

export const assetManager = new AssetManager();
