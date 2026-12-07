import { Assets, Texture } from 'pixi.js';

const inFlight = new Map<string, Promise<Texture | null>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isUsableTexture(tex: Texture | null | undefined): tex is Texture {
  return Boolean(tex && !tex.destroyed && tex.width > 0 && tex.height > 0);
}

function loadViaHtmlImage(url: string): Promise<Texture | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    let settled = false;
    const finish = (tex: Texture | null) => {
      if (settled) return;
      settled = true;
      resolve(tex);
    };

    const timer = window.setTimeout(() => finish(null), 10000);

    img.onload = async () => {
      window.clearTimeout(timer);
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // Ignore decode warning if image dimensions are already valid
      }
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        try {
          const tex = Texture.from(img);
          finish(isUsableTexture(tex) ? tex : null);
          return;
        } catch {
          // fall through
        }
      }
      finish(null);
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };

    img.src = url;
  });
}

/**
 * 可靠加载单个纹理：去重并发、指数退避重试、清理失效缓存并支持原生 Image 兜底。
 */
export async function loadTextureReliable(
  textures: Map<string, Texture>,
  assetKey: string,
  maxRetries = 3
): Promise<Texture | null> {
  if (!assetKey) return null;
  const cached = textures.get(assetKey);
  if (isUsableTexture(cached)) return cached;

  const existing = inFlight.get(assetKey);
  if (existing) return existing;

  const task = (async () => {
    const baseUrl = `./assets/${assetKey}`;
    const backoffDelays = [0, 280, 750];

    for (let attempt = 0; attempt < Math.max(1, maxRetries); attempt++) {
      const waitMs = backoffDelays[Math.min(attempt, backoffDelays.length - 1)] ?? 750;
      if (waitMs > 0) await sleep(waitMs);

      const url = attempt === 0 ? baseUrl : `${baseUrl}?r=${attempt}`;
      try {
        const tex = await Assets.load<Texture>(url);
        if (isUsableTexture(tex)) {
          textures.set(assetKey, tex);
          return tex;
        }
      } catch {
        // Clear potential failed cache entries before retry
      }
      await Assets.unload(url).catch(() => {});
      if (attempt === 0) {
        await Assets.unload(baseUrl).catch(() => {});
      }
    }

    const fallbackTex = await loadViaHtmlImage(`${baseUrl}?r=img`);
    if (isUsableTexture(fallbackTex)) {
      textures.set(assetKey, fallbackTex);
      return fallbackTex;
    }
    return null;
  })().finally(() => {
    inFlight.delete(assetKey);
  });

  inFlight.set(assetKey, task);
  return task;
}

/**
 * 限并发批量加载纹理（默认 6 并发），防止首屏海量图片同时请求导致连接池超时丢图。
 */
export async function loadTexturesBatched(
  textures: Map<string, Texture>,
  keys: Iterable<string>,
  concurrency = 6,
  maxRetries = 3
): Promise<number> {
  const uniqueMissing: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (!isUsableTexture(textures.get(k))) {
      uniqueMissing.push(k);
    }
  }
  if (uniqueMissing.length === 0) return 0;

  let cursor = 0;
  let recoveredCount = 0;
  const workerCount = Math.max(1, Math.min(concurrency, uniqueMissing.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < uniqueMissing.length) {
        const key = uniqueMissing[cursor++];
        const tex = await loadTextureReliable(textures, key, maxRetries);
        if (tex) recoveredCount += 1;
      }
    })
  );

  return recoveredCount;
}

const recoveryQueuePending = new Set<string>();

/**
 * 检测缺失贴图并在后台静默补拉；只要补回任意 1 张即触发重绘回调实现自愈。
 */
export function ensureTexturesLoaded(
  textures: Map<string, Texture>,
  keys: Iterable<string>,
  onRecovered?: () => void
): void {
  const missing: string[] = [];
  for (const k of keys) {
    if (!k || recoveryQueuePending.has(k) || isUsableTexture(textures.get(k))) continue;
    missing.push(k);
    recoveryQueuePending.add(k);
  }
  if (missing.length === 0) return;

  void loadTexturesBatched(textures, missing, 4, 3)
    .then((recovered) => {
      if (recovered > 0) {
        onRecovered?.();
      }
    })
    .finally(() => {
      missing.forEach((k) => recoveryQueuePending.delete(k));
    });
}
