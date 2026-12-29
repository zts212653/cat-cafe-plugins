// Pure browser/host handoff choreography & coordinate projection shared between
// desktop companion (`@clowder-ai/companion`) and Cat Café web living room (`@cat-cafe/web`).
import { clamp } from './cat.mjs';

export const HANDOFF_ENTER_DELAYS = Object.freeze([60, 230, 520, 760]);
export const HANDOFF_LEAVE_DELAYS = Object.freeze([0, 70, 150, 110]);
export const HANDOFF_MIN_SPACING = 185;
export const HANDOFF_CARPET_Y = 806;
export const HANDOFF_AWAY_HOLD_MS = 15_000;
export const HANDOFF_HIDDEN_LEAVE_MS = 30_000;

/** First-to-land greeting lines (plain Chinese, no raw UI pictographs). */
export const HANDOFF_FIRST_LINES = Object.freeze({
  xianxian: '第一名是我',
  naigai: '我跑得快，体重除外',
  director: '都进来，开机！',
  yanyan: '……到家了，接着睡',
});

const smooth = u => u * u * (3 - 2 * u);

/**
 * Order entering cats: last speaker jumps first, middle cats follow in stable order,
 * and `yanyan` jumps last (matching HANDOFF.md & src13/out.js).
 */
export function orderEnterBodies(bodyIds, lastSpeakerBodyId = null) {
  return [...bodyIds].sort((a, b) => {
    const aFirst = a === lastSpeakerBodyId ? 1 : 0;
    const bFirst = b === lastSpeakerBodyId ? 1 : 0;
    if (aFirst !== bFirst) return bFirst - aFirst;
    const aLast = a === 'yanyan' ? 1 : 0;
    const bLast = b === 'yanyan' ? 1 : 0;
    return aLast - bLast;
  });
}

/**
 * Pick non-overlapping carpet landing x-coordinates inside the visible room band,
 * guaranteeing at least `minSpacing` (185 room px) separation between any two cats
 * (directly ported from src13/out.js `flock()`).
 */
export function pickCarpetLandings({
  orderedCats,
  visibleMinX,
  visibleMaxX,
  items = [],
  minSpacing = HANDOFF_MIN_SPACING,
}) {
  const lo = Math.min(visibleMinX, visibleMaxX);
  const hi = Math.max(visibleMinX, visibleMaxX);
  const taken = [];
  const result = new Map();

  for (const cat of orderedCats) {
    const preferredX = Number.isFinite(cat.preferredX) ? cat.preferredX : (lo + hi) / 2;
    const originX = Number.isFinite(cat.originX) ? cat.originX : preferredX;
    let bestCleanScore = -Infinity;
    let bestCleanX = null;
    let bestFallbackScore = -Infinity;
    let bestFallbackX = clamp(preferredX, lo, hi);

    for (let x = lo; x <= hi + 0.01; x += 15) {
      const cx = Math.min(x, hi);
      let baseScore = -Math.abs(cx - preferredX) - Math.abs(cx - originX) * 0.55;
      for (const item of items) {
        const w = item.w ?? 180;
        if (Math.abs(cx - item.x) < w / 2 + 36) baseScore -= 90;
      }
      let minDist = Infinity;
      for (const prevX of taken) {
        minDist = Math.min(minDist, Math.abs(prevX - cx));
      }
      if (minDist >= minSpacing) {
        if (baseScore > bestCleanScore) {
          bestCleanScore = baseScore;
          bestCleanX = cx;
        }
      } else {
        // Fallback when viewport is too narrow to fit all cats at full minSpacing: maximize spacing first.
        const fallbackScore = minDist * 100 + baseScore * 0.01;
        if (fallbackScore > bestFallbackScore) {
          bestFallbackScore = fallbackScore;
          bestFallbackX = cx;
        }
      }
    }

    const chosenX = Math.round(bestCleanX !== null ? bestCleanX : bestFallbackX);
    taken.push(chosenX);
    result.set(cat.bodyId, chosenX);
  }
  return result;
}

/**
 * Parabolic flight duration in ms matching Cat#hop gravity (`30 * tall` px/s^2),
 * clamped so cross-process handoff jumps stay crisp and readable.
 */
export function computeHandoffFlightMs(from, to, standHeight) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const tall = Math.max(60, standHeight || 110);
  const arcH = clamp(Math.max(54, Math.abs(dy) * 0.34 + dist * 0.14), 54, Math.max(140, tall * 2.4));
  const rawMs = Math.sqrt((8 * arcH) / (30 * tall)) * 1000;
  const durMs = Math.round(clamp(rawMs * 1.18, 340, 720));
  return { durMs, arcH };
}

/**
 * Sample one instant along a parabolic handoff leap between `from` and `to`.
 * Both desktop (`bodyWin`) and web ledge-rise call this so trajectories match seamlessly.
 */
export function sampleHandoffArc(from, to, progress, arcH) {
  const u = clamp(progress, 0, 1);
  const x = from.x + (to.x - from.x) * u;
  const y = from.y + (to.y - from.y) * u;
  const air = 4 * arcH * u * (1 - u);
  const standHeight = from.h + (to.h - from.h) * smooth(u);
  const facing = Math.abs(to.x - from.x) > 4 ? (to.x >= from.x ? 1 : -1) : (to.facing ?? from.facing ?? 1);
  const tall = Math.max(60, standHeight);
  const up = from.y - to.y + 4 * arcH * (1 - 2 * u);
  const rawAngle = clamp(Math.atan2(up, Math.max(0.35 * tall, Math.abs(to.x - from.x))), -0.9, 1.1) * 0.72;
  const lean =
    -rawAngle *
    facing *
    smooth(clamp(to.y > from.y + tall ? (u - 0.3) / 0.22 : u / 0.16, 0, 1)) *
    smooth(clamp((1 - u) / 0.24, 0, 1));
  return { x, y, air, standHeight, facing, lean };
}

/**
 * Enforce monotonic landing order for enter handoffs so the 0th cat (last speaker)
 * always lands strictly first even if it had a longer distance or needed a brief stand-up.
 */
export function normalizeEnterSchedule(entries) {
  if (!entries.length) return [];
  const sorted = entries.map((e, index) => ({ ...e, _index: index }));
  // Ensure entry[0] lands first; if any later cat would land before or within 60ms of the previous cat,
  // bump its takeoff delay slightly so landing cadence stays crisp and ordered.
  let minPrevLand = -Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    if (i > 0 && item.landAt < minPrevLand + 80) {
      const shift = Math.ceil(minPrevLand + 80 - item.landAt);
      item.startAt += shift;
      item.landAt += shift;
    }
    minPrevLand = item.landAt;
  }
  return sorted.map(({ _index: _unused, ...rest }) => rest);
}

/**
 * Convert browser viewport CSS coordinates into Electron desktop body-window CSS coordinates
 * using the exact proven zoom factor `z = browserDpr / displayScaleFactor`, and decide whether
 * direct air handoff (`direct`), browser-ledge fallback (`ledge`), or `instant` applies.
 */
export function projectBrowserToBody({
  click,
  browserDpr,
  displayBounds,
  displayScaleFactor,
  bodyBounds,
  viewportRect,
  points,
  forceMode = null,
  chromeOffset = null,
}) {
  if (!displayBounds || !bodyBounds || !viewportRect || !Array.isArray(points)) {
    return { mode: 'instant', reason: 'missing_geometry', z: 1, points: [], ledgeY: null };
  }
  const dpr = Number(browserDpr);
  const scaleFactor = Number(displayScaleFactor);
  if (!Number.isFinite(dpr) || dpr <= 0 || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    return { mode: 'instant', reason: 'invalid_scale', z: 1, points: [], ledgeY: null };
  }
  const z = dpr / scaleFactor;
  if (z < 0.5 || z > 2.5) {
    return { mode: 'instant', reason: 'extreme_zoom', z: clamp(z, 0.5, 2.5), points: [], ledgeY: null };
  }

  let contentLeftDIP = null;
  let contentTopDIP = null;
  let calibrated = false;
  let measuredChromeOffset = null;
  if (
    click &&
    Number.isFinite(click.screenX) &&
    Number.isFinite(click.screenY) &&
    Number.isFinite(click.clientX) &&
    Number.isFinite(click.clientY)
  ) {
    contentLeftDIP = click.screenX - click.clientX * z;
    contentTopDIP = click.screenY - click.clientY * z;
    calibrated = true;
    if (Number.isFinite(viewportRect.screenLeft) && Number.isFinite(viewportRect.screenTop)) {
      const cx = contentLeftDIP - viewportRect.screenLeft;
      const cy = contentTopDIP - viewportRect.screenTop;
      if (cx >= -64 && cx <= 64 && cy >= 0 && cy <= 300) {
        measuredChromeOffset = { x: cx, y: cy };
      }
    }
  } else if (Number.isFinite(viewportRect.screenLeft) && Number.isFinite(viewportRect.screenTop)) {
    // Uncalibrated fallback (reload / stale click): add remembered browser chrome offset, or estimate from outerHeight - innerHeight * z.
    let chromeX = 0;
    let chromeY = 0;
    if (chromeOffset && Number.isFinite(chromeOffset.y) && chromeOffset.y >= 0 && chromeOffset.y <= 300) {
      chromeX = Number.isFinite(chromeOffset.x) ? clamp(chromeOffset.x, -64, 64) : 0;
      chromeY = chromeOffset.y;
    } else if (Number.isFinite(viewportRect.chromeOffsetY) && viewportRect.chromeOffsetY > 0 && viewportRect.chromeOffsetY <= 300) {
      chromeX = Number.isFinite(viewportRect.chromeOffsetX) ? clamp(viewportRect.chromeOffsetX, -64, 64) : 0;
      chromeY = viewportRect.chromeOffsetY;
    } else if (Number.isFinite(viewportRect.outerHeight) && Number.isFinite(viewportRect.innerHeight) && viewportRect.innerHeight > 0) {
      chromeY = clamp(viewportRect.outerHeight - viewportRect.innerHeight * z, 0, 260);
      if (Number.isFinite(viewportRect.outerWidth) && Number.isFinite(viewportRect.innerWidth) && viewportRect.innerWidth > 0) {
        chromeX = clamp(Math.round((viewportRect.outerWidth - viewportRect.innerWidth * z) / 2), 0, 64);
      }
    }
    contentLeftDIP = viewportRect.screenLeft + chromeX;
    contentTopDIP = viewportRect.screenTop + chromeY;
  } else {
    return { mode: 'instant', reason: 'no_screen_origin', z, points: [], ledgeY: null };
  }

  const vpLeftDIP = contentLeftDIP + viewportRect.left * z;
  const vpTopDIP = contentTopDIP + viewportRect.top * z;
  const vpRightDIP = vpLeftDIP + viewportRect.width * z;
  const vpBottomDIP = vpTopDIP + viewportRect.height * z;
  const vpCenterX = (vpLeftDIP + vpRightDIP) / 2;
  const vpCenterY = (vpTopDIP + vpBottomDIP) / 2;

  // Check if the browser window is on the same display as the desktop body window.
  const onSameDisplay =
    vpCenterX >= displayBounds.x &&
    vpCenterX <= displayBounds.x + displayBounds.width &&
    vpCenterY >= displayBounds.y &&
    vpCenterY <= displayBounds.y + displayBounds.height;
  if (!onSameDisplay) {
    return { mode: 'instant', reason: 'other_display', z, points: [], ledgeY: null };
  }

  const mapped = points.map(p => ({
    ...p,
    bodyX: contentLeftDIP + p.clientX * z - bodyBounds.x,
    bodyY: contentTopDIP + p.clientY * z - bodyBounds.y,
    bodyH: p.clientH * z,
  }));

  const ledgeY = clamp(vpBottomDIP - bodyBounds.y, 40, bodyBounds.height - 6);
  const allTargetsInBody = mapped.every(
    p =>
      Number.isFinite(p.bodyX) &&
      Number.isFinite(p.bodyY) &&
      Number.isFinite(p.bodyH) &&
      p.bodyX >= 20 &&
      p.bodyX <= bodyBounds.width - 20 &&
      p.bodyY >= 60 &&
      p.bodyY <= bodyBounds.height - 4 &&
      p.bodyH >= 48 &&
      p.bodyH <= 320,
  );

  let mode;
  let reason = 'ok';
  if (forceMode === 'ledge') {
    mode = 'ledge';
    reason = 'forced_ledge';
  } else if (forceMode === 'direct' && allTargetsInBody) {
    mode = 'direct';
    reason = 'forced_direct';
  } else if (calibrated && allTargetsInBody) {
    mode = 'direct';
  } else {
    mode = 'ledge';
    reason = calibrated ? 'target_out_of_body_bounds' : 'uncalibrated_origin';
  }

  // Clamp ledge points cleanly to the browser's bottom edge inside the desktop body window.
  const clampedMapped = mapped.map(p => ({
    ...p,
    ledgeX: clamp(p.bodyX, 36, bodyBounds.width - 36),
    ledgeY,
  }));

  return {
    mode,
    reason,
    z,
    contentLeftDIP,
    contentTopDIP,
    ...(measuredChromeOffset ? { measuredChromeOffset } : {}),
    ledgeY,
    points: clampedMapped,
  };
}
