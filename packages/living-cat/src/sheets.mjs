// On-demand per-clip atlas loader with shared LRU eviction budget (zero fetch dependency: caller injects loadImage).
// Keeps only core standing/sitting/loaf/nap hubs, basic walk/turn/transitions, and prop sheets resident.
// Non-core clips load when requested and release decoded bitmaps (via close()) once idle beyond idleMs and over maxBytes.

export const DEFAULT_CORE_CLIPS = Object.freeze([
  'hub-SS',
  'hub-ST',
  'hub-LOAF',
  'hub-NAP',
  'hub-FS',
  'walk-start',
  'walk',
  'walk-stop',
  'walk-stop-far',
  'ws-turn',
  'ss-to-ws',
  'ws-to-ss',
  'ss-to-st',
  'st-to-ss',
  'ss-to-loaf',
  'loaf-to-ss',
  'loaf-to-nap',
  'nap-to-ss',
  'ss-to-fs',
  'fs-to-ss',
  'fs-to-ws',
]);

const DEFAULT_MAX_BYTES = 180 * 1024 * 1024;
const DEFAULT_IDLE_MS = 25_000;

function bitmapBytes(bitmap) {
  if (!bitmap) return 0;
  const w = Number(bitmap.width || bitmap.naturalWidth || 0);
  const h = Number(bitmap.height || bitmap.naturalHeight || 0);
  return w > 0 && h > 0 ? w * h * 4 : 0;
}

function closeBitmap(bitmap) {
  try {
    bitmap?.close?.();
  } catch {
    // Already closed or plain image stub without close().
  }
}

/** Collect every atlas index referenced by a clip's frames. */
export function clipAtlasIndices(data, clipName) {
  const clip = data?.clips?.[clipName];
  if (!clip || !Array.isArray(clip.frames)) return [];
  const out = new Set();
  for (const frameIndex of clip.frames) {
    const f = data.frames?.[frameIndex];
    if (f) out.add(f[6] || 0);
  }
  return [...out];
}

/** Collect resident core atlas indices for a world pack (core hubs/walk/turn/transitions + walk stops + props). */
export function resolveCoreAtlasIndices(data, coreClips = DEFAULT_CORE_CLIPS) {
  const names = new Set(coreClips);
  const stops = data?.clips?.walk?.stops;
  if (stops && typeof stops === 'object') {
    for (const stopName of Object.values(stops)) {
      if (typeof stopName === 'string') names.add(stopName);
    }
  }
  const indices = new Set();
  for (const name of names) {
    for (const aid of clipAtlasIndices(data, name)) indices.add(aid);
  }
  if (data?.props && typeof data.props === 'object') {
    for (const prop of Object.values(data.props)) {
      const aid = prop?.tile?.[4];
      if (Number.isInteger(aid) && aid >= 0) indices.add(aid);
    }
  }
  // If the pack has only one atlas (or a legacy monolithic pack where all frames live on <= 3 atlases with no per-clip split),
  // coreIndices naturally covers whatever core clips touch.
  if (indices.size === 0 && Array.isArray(data?.atlases) && data.atlases.length > 0) {
    indices.add(0);
  }
  return indices;
}

/** Shared memory budget across multiple cats (e.g., all 4 cats in a room or on the desktop). */
export function createAtlasPool({
  maxBytes = DEFAULT_MAX_BYTES,
  idleMs = DEFAULT_IDLE_MS,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
} = {}) {
  const caches = new Set();

  function totalBytes() {
    let sum = 0;
    for (const cache of caches) sum += cache._decodedBytes();
    return sum;
  }

  /** Evict oldest idle non-core, non-pinned atlases across all registered caches until under maxBytes. */
  function sweep(force = false) {
    const t = now();
    let sum = totalBytes();
    if (!force && sum <= maxBytes) return 0;
    const candidates = [];
    for (const cache of caches) {
      cache._collectEvictable(t, force, candidates);
    }
    candidates.sort((a, b) => a.usedAt - b.usedAt);
    let evicted = 0;
    for (const item of candidates) {
      if (!force && sum <= maxBytes) break;
      const freed = item.cache._evict(item.aid);
      if (freed > 0) {
        sum -= freed;
        evicted++;
      }
    }
    return evicted;
  }

  function stats() {
    let loadedCount = 0;
    let totalCount = 0;
    let decodedBytes = 0;
    let coreCount = 0;
    let coreBytes = 0;
    let loads = 0;
    let evictions = 0;
    let inflightCount = 0;
    for (const cache of caches) {
      const s = cache.stats();
      loadedCount += s.loadedCount;
      totalCount += s.totalCount;
      decodedBytes += s.decodedBytes;
      coreCount += s.coreCount;
      coreBytes += s.coreBytes;
      loads += s.loads;
      evictions += s.evictions;
      inflightCount += s.inflightCount;
    }
    return { loadedCount, totalCount, decodedBytes, coreCount, coreBytes, loads, evictions, inflightCount, maxBytes, idleMs };
  }

  async function whenIdle() {
    while (true) {
      const pending = [];
      for (const cache of caches) cache._collectInflight(pending);
      if (!pending.length) return;
      await Promise.allSettled(pending);
    }
  }

  function dispose() {
    for (const cache of [...caches]) cache.dispose();
  }

  return {
    maxBytes,
    idleMs,
    now,
    register(cache) {
      caches.add(cache);
      return () => caches.delete(cache);
    },
    sweep,
    stats,
    whenIdle,
    dispose,
  };
}

/**
 * Per-cat sheet cache bound to one world pack (`data`) and its `atlasUrls`.
 * Exposes `atlases` (array matching `data.atlases.length`, populated on demand) for zero-overhead frame lookup.
 */
export function createSheetCache({
  data,
  atlasUrls,
  loadImage,
  coreClips = DEFAULT_CORE_CLIPS,
  pool,
  maxBytes = DEFAULT_MAX_BYTES,
  idleMs = DEFAULT_IDLE_MS,
  now,
  onLoad = () => {},
  onError = () => {},
} = {}) {
  const ownedPool = !pool;
  const sharedPool = pool ?? createAtlasPool({ maxBytes, idleMs, now });
  const clock = now ?? sharedPool.now;
  const count = Array.isArray(data?.atlases) ? data.atlases.length : 0;
  const atlases = new Array(count).fill(null);
  const bytes = new Array(count).fill(0);
  const usedAt = new Array(count).fill(0);
  const inflight = new Map();
  const clipIndicesMap = new Map();
  const coreIndices = resolveCoreAtlasIndices(data, coreClips);
  const pinResolvers = new Set();
  const pinnedCounts = new Map();
  let loads = 0;
  let evictions = 0;
  let disposed = false;

  for (const name of Object.keys(data?.clips ?? {})) {
    clipIndicesMap.set(name, clipAtlasIndices(data, name));
  }

  function indicesOfClip(name) {
    let list = clipIndicesMap.get(name);
    if (!list) {
      list = clipAtlasIndices(data, name);
      clipIndicesMap.set(name, list);
    }
    return list;
  }

  function isPinned(aid) {
    if ((pinnedCounts.get(aid) || 0) > 0) return true;
    for (const fn of pinResolvers) {
      const active = fn();
      if (!active) continue;
      if (typeof active === 'number' ? active === aid : active.has?.(aid)) return true;
    }
    return false;
  }

  function loadAtlas(aid) {
    if (disposed || aid < 0 || aid >= count) return Promise.resolve(null);
    usedAt[aid] = clock();
    if (atlases[aid]) return Promise.resolve(atlases[aid]);
    const pending = inflight.get(aid);
    if (pending) return pending;
    const url = atlasUrls?.[aid];
    if (!url || !loadImage) return Promise.resolve(null);
    let raw;
    try {
      raw = Promise.resolve(loadImage(url, aid));
    } catch (error) {
      onError(error, aid, url);
      return Promise.resolve(null);
    }
    const p = raw.then(
        (bitmap) => {
          inflight.delete(aid);
          if (disposed) {
            closeBitmap(bitmap);
            return null;
          }
          atlases[aid] = bitmap;
          bytes[aid] = bitmapBytes(bitmap);
          usedAt[aid] = clock();
          loads++;
          onLoad(aid, bitmap);
          sharedPool.sweep(false);
          return bitmap;
        },
        (error) => {
          inflight.delete(aid);
          onError(error, aid, url);
          return null;
        },
      );
    inflight.set(aid, p);
    return p;
  }

  function touch(aid) {
    if (aid < 0 || aid >= count) return null;
    usedAt[aid] = clock();
    if (atlases[aid]) return atlases[aid];
    void loadAtlas(aid);
    return null;
  }

  function hasAtlas(aid) {
    return aid >= 0 && aid < count && Boolean(atlases[aid]);
  }

  function hasFrame(frameIndex) {
    const f = data?.frames?.[frameIndex];
    if (!f) return false;
    return hasAtlas(f[6] || 0);
  }

  function getAtlasForFrame(frameIndex) {
    const f = data?.frames?.[frameIndex];
    if (!f) return null;
    return touch(f[6] || 0);
  }

  function hasClip(clipName) {
    const list = indicesOfClip(clipName);
    if (!list.length) return false;
    for (const aid of list) if (!atlases[aid]) return false;
    return true;
  }

  function touchClip(clipName) {
    const t = clock();
    for (const aid of indicesOfClip(clipName)) usedAt[aid] = t;
  }

  function needClip(clipName) {
    const list = indicesOfClip(clipName);
    if (!list.length) return Promise.resolve(false);
    return Promise.all(list.map((aid) => loadAtlas(aid))).then((res) => res.every(Boolean));
  }

  function needClips(names) {
    const ids = new Set();
    for (const name of names) {
      for (const aid of indicesOfClip(name)) ids.add(aid);
    }
    return Promise.all([...ids].map((aid) => loadAtlas(aid))).then((res) => res.every(Boolean));
  }

  function needFrame(frameIndex) {
    const f = data?.frames?.[frameIndex];
    if (!f) return Promise.resolve(null);
    return loadAtlas(f[6] || 0);
  }

  function preloadCore() {
    return Promise.all([...coreIndices].map((aid) => loadAtlas(aid))).then((res) => res.every(Boolean));
  }

  function ready() {
    for (const aid of coreIndices) {
      if (!atlases[aid]) return false;
    }
    return coreIndices.size > 0 || count === 0;
  }

  function pinClip(clipName) {
    const list = indicesOfClip(clipName);
    for (const aid of list) pinnedCounts.set(aid, (pinnedCounts.get(aid) || 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const aid of list) {
        const next = (pinnedCounts.get(aid) || 1) - 1;
        if (next <= 0) pinnedCounts.delete(aid);
        else pinnedCounts.set(aid, next);
      }
    };
  }

  function addPinResolver(fn) {
    pinResolvers.add(fn);
    return () => pinResolvers.delete(fn);
  }

  const cache = {
    atlases,
    coreIndices,
    loadAtlas,
    touch,
    hasAtlas,
    hasFrame,
    getAtlasForFrame,
    hasClip,
    touchClip,
    needClip,
    needClips,
    needFrame,
    preloadCore,
    ready,
    pinClip,
    addPinResolver,
    sweep: (force = false) => sharedPool.sweep(force),
    stats() {
      let loadedCount = 0;
      let decodedBytes = 0;
      let coreBytes = 0;
      for (let i = 0; i < count; i++) {
        if (!atlases[i]) continue;
        loadedCount++;
        const b = bytes[i] || bitmapBytes(atlases[i]);
        decodedBytes += b;
        if (coreIndices.has(i)) coreBytes += b;
      }
      return {
        loadedCount,
        totalCount: count,
        decodedBytes,
        coreCount: coreIndices.size,
        coreBytes,
        loads,
        evictions,
        inflightCount: inflight.size,
      };
    },
    whenIdle() {
      return Promise.allSettled([...inflight.values()]).then(() => {});
    },
    _collectInflight(out) {
      for (const p of inflight.values()) out.push(p);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unregister();
      for (let i = 0; i < count; i++) {
        if (atlases[i]) {
          closeBitmap(atlases[i]);
          atlases[i] = null;
          bytes[i] = 0;
        }
      }
      inflight.clear();
      pinResolvers.clear();
      pinnedCounts.clear();
      if (ownedPool) sharedPool.dispose();
    },
    _decodedBytes() {
      let sum = 0;
      for (let i = 0; i < count; i++) if (atlases[i]) sum += bytes[i] || bitmapBytes(atlases[i]);
      return sum;
    },
    _collectEvictable(t, force, out) {
      const limit = sharedPool.idleMs;
      for (let i = 0; i < count; i++) {
        if (!atlases[i] || coreIndices.has(i) || isPinned(i)) continue;
        if (!force && t - usedAt[i] < limit) continue;
        out.push({ cache, aid: i, usedAt: usedAt[i] });
      }
    },
    _evict(aid) {
      if (!atlases[aid] || coreIndices.has(aid) || isPinned(aid)) return 0;
      const freed = bytes[aid] || bitmapBytes(atlases[aid]);
      closeBitmap(atlases[aid]);
      atlases[aid] = null;
      bytes[aid] = 0;
      evictions++;
      return freed;
    },
  };

  const unregister = sharedPool.register(cache);
  return cache;
}
