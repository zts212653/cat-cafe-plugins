// F336 Package 2: desktop-side enter/leave leap handoff runner for all four cats
// (`director`, `xianxian`, `yanyan`, `naigai`). Uses @clowder-ai/living-cat's single-source
// `drawCatFrame`, `pickJumpClip`, `computeHandoffFlightMs`, `normalizeEnterSchedule`, and `sampleHandoffArc`.
import {
  HANDOFF_ENTER_DELAYS,
  HANDOFF_LEAVE_DELAYS,
  clamp,
  computeHandoffFlightMs,
  drawCatFrame,
  normalizeEnterSchedule,
  pickJumpClip,
  sampleHandoffArc,
} from '@clowder-ai/living-cat';

const BODIES = Object.freeze(['director', 'xianxian', 'yanyan', 'naigai']);
const BODY_TO_ROOM = Object.freeze({ director: 'dd', xianxian: 'xx', yanyan: 'yy', naigai: 'ss' });
const LEAVE_REST_HUB = Object.freeze({ director: 'SS', xianxian: 'LOAF', yanyan: 'NAP', naigai: 'SS' });

function normalizeHubClip(hub, fallback = 'hub-ST') {
  if (typeof hub !== 'string' || !hub) return fallback;
  return hub.startsWith('hub-') ? hub : `hub-${hub}`;
}

export function createDesktopHandoff({
  engine,
  room,
  lines,
  host,
  reduced = () => false,
  now = () => Date.now(),
  onActivity = () => {},
}) {
  /** Per-cat state: 'desktop' | 'entering' | 'in-room' | 'leaving'. */
  const state = Object.fromEntries(BODIES.map(who => [who, 'desktop']));
  /** Active parabolic flights keyed by body id. */
  const flights = new Map();
  /** Chained next handoff leg for a cat currently mid-air, so an airborne jump finishes cleanly before reversing. */
  const queuedNext = new Map();
  /** Current latest handoff id so rapid clicks always resolve to the newest intent. */
  let activeHandoffId = null;
  /** Desktop `here` roster announced by `body-gang` (defaults to all four until announced). */
  let allowedOnDesktop = new Set(BODIES);

  function getPack(who) {
    if (who === 'director') {
      const brain = engine.brain;
      return {
        world: brain.WD,
        sheets: engine.sheets ?? null,
        atlases: brain.atlases,
        standPx: brain.S.size,
      };
    }
    const id = BODY_TO_ROOM[who];
    const entry = room?.getCastPack?.(id);
    if (!entry) return null;
    return {
      world: entry.world,
      sheets: entry.world.sheets ?? null,
      atlases: entry.world.img ?? null,
      standPx: room.room.S,
    };
  }

  function currentPose(who) {
    const active = flights.get(who);
    if (active) {
      const sample = sampleFlight(active, now());
      return {
        x: sample.x,
        y: sample.y - sample.air,
        h: sample.standHeight,
        facing: sample.facing,
        air: sample.air,
        fromHub: active.fromHub ?? 'hub-ST',
      };
    }
    const W = engine.view.W || 1200;
    const H = engine.view.H || 800;
    const floorY = room?.room?.B || H - 6;
    const defaultH = room?.room?.S || engine.brain.S.size || 96;
    if (who === 'director') {
      const cat = engine.brain.cat;
      return {
        x: clamp(Number.isFinite(cat.fx) ? cat.fx : W * 0.42, 48, W - 48),
        y: clamp(Number.isFinite(cat.fy) && cat.fy > 20 ? cat.fy : floorY, 48, H - 4),
        h: engine.brain.S.size || defaultH,
        facing: cat.facing < 0 ? -1 : 1,
        fromHub: 'hub-ST',
      };
    }
    const id = BODY_TO_ROOM[who];
    const cat = room?.room?.cats?.find(c => c.id === id);
    if (cat) {
      return {
        x: clamp(cat.x, 48, W - 48),
        y: clamp(cat.y - (cat.air || 0), 48, H - 4),
        h: cat.standSize || defaultH,
        facing: cat.facing < 0 ? -1 : 1,
        fromHub: normalizeHubClip(cat.hub, 'hub-ST'),
      };
    }
    const slotIdx = BODIES.indexOf(who);
    return {
      x: W * [0.22, 0.4, 0.62, 0.78][Math.max(0, slotIdx)],
      y: floorY,
      h: defaultH,
      facing: slotIdx < 2 ? 1 : -1,
      fromHub: 'hub-ST',
    };
  }

  function allInRoom() {
    return allowedOnDesktop.size > 0 && [...allowedOnDesktop].every(who => state[who] === 'in-room');
  }

  function syncRoomHidden() {
    if (!room) return;
    if (room.setHandoffHidden) {
      const hidden = [];
      for (const who of BODIES) {
        if (who === 'director') continue;
        if (state[who] !== 'desktop') hidden.push(BODY_TO_ROOM[who]);
      }
      room.setHandoffHidden(hidden);
    }
    room.setPropsHidden?.(allInRoom());
  }

  function sampleFlight(flight, tNow) {
    const rawU = flight.durMs > 0 ? (tNow - flight.startAt) / flight.durMs : 1;
    const u = clamp(rawU, 0, 1);
    const arc = sampleHandoffArc(flight.from, flight.to, u, flight.arcH);
    return { ...arc, u, started: tNow >= flight.startAt, finished: tNow >= flight.landAt };
  }

  function pickDesktopReturnSpots(orderedItems) {
    const W = Math.max(320, engine.view.W || 1200);
    const floorY = room?.room?.B || Math.max(120, (engine.view.H || 800) - 6);
    const S = room?.room?.S || engine.brain.S.size || 96;
    const minGap = Math.max(120, S * 1.45);
    const margin = Math.max(64, S * 0.75);
    const basketX = room?.room?.basket?.x ?? W - 120;
    const taken = [];
    const out = new Map();
    for (const item of orderedItems) {
      const preferX = clamp(
        Number.isFinite(item.originX) ? item.originX : W * ([0.25, 0.42, 0.58, 0.75][BODIES.indexOf(item.who)] ?? 0.5),
        margin,
        W - margin,
      );
      let bestX = preferX;
      let bestScore = -Infinity;
      for (let x = margin; x <= W - margin; x += 24) {
        let score = -Math.abs(x - preferX);
        if (Math.abs(x - basketX) < S * 1.1) score -= 240;
        let minDist = Infinity;
        for (const px of taken) minDist = Math.min(minDist, Math.abs(px - x));
        if (minDist < minGap) score -= 2000 + (minGap - minDist) * 10;
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
        }
      }
      taken.push(bestX);
      const standH = item.who === 'director' ? (engine.brain.S.size || S) : S;
      out.set(item.who, { x: Math.round(bestX), y: Math.round(floorY), h: standH });
    }
    return out;
  }

  function warmJump(who, goingUp) {
    const pack = getPack(who);
    if (pack?.sheets) {
      const jumpClip = pickJumpClip(pack.world.clips, goingUp);
      if (jumpClip) void pack.sheets.needClip(jumpClip).catch(() => {});
    }
  }

  function handleEnter(event) {
    const tNow = now();
    const handoffId = event.handoffId;
    activeHandoffId = handoffId;
    const incoming = Array.isArray(event.cats) ? event.cats.filter(c => BODIES.includes(c.who)) : [];

    // Clear desktop overhead bubbles right away since cats are entering the room.
    lines?.keep([]);

    // Non-animated enter (other display, extreme zoom, missing screen origin): hide desktop cats immediately
    // so no cat ever exists in both the room and the desktop at the same time.
    if (event.mode === 'instant') {
      const targets = incoming.length > 0 ? incoming.map(c => c.who) : BODIES;
      for (const who of targets) {
        queuedNext.delete(who);
        flights.delete(who);
        if (!allowedOnDesktop.has(who)) continue;
        state[who] = 'in-room';
      }
      syncRoomHidden();
      onActivity();
      return;
    }

    const mode = event.mode === 'ledge' ? 'ledge' : 'direct';
    const ledgeY = Number.isFinite(event.ledgeY) ? event.ledgeY : null;

    if (reduced()) {
      const planned = [];
      for (const item of incoming) {
        queuedNext.delete(item.who);
        flights.delete(item.who);
        if (!allowedOnDesktop.has(item.who)) continue;
        state[item.who] = 'in-room';
        planned.push({
          who: item.who,
          handoffAt: tNow,
          startAt: tNow,
          mode,
          x: item.targetX,
          y: item.targetY,
          h: item.targetH,
          facing: item.facing < 0 ? -1 : 1,
        });
      }
      syncRoomHidden();
      void host.reportHandoff?.({ handoffId, event: 'planned', mode, cats: planned });
      for (const p of planned) {
        void host.reportHandoff?.({ handoffId, event: 'landed', who: p.who, at: tNow, mode, x: p.x, y: p.y, h: p.h, facing: p.facing });
      }
      onActivity();
      return;
    }

    const viewH = engine.view.H || 800;
    const rawSchedule = [];
    const prePlanned = [];

    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      const who = item.who;
      const to =
        mode === 'ledge' && ledgeY !== null
          ? {
              x: Number.isFinite(item.ledgeX) ? item.ledgeX : item.targetX,
              y: ledgeY < viewH - 40 ? ledgeY - 10 : viewH + 28,
              h: Math.round(((room?.room?.S || engine.brain.S.size || 96) + item.targetH) * 0.5),
              facing: item.facing < 0 ? -1 : 1,
            }
          : {
              x: item.targetX,
              y: item.targetY,
              h: item.targetH,
              facing: item.facing < 0 ? -1 : 1,
            };

      if (!allowedOnDesktop.has(who)) {
        queuedNext.delete(who);
        flights.delete(who);
        rawSchedule.push({
          who,
          alreadyInRoom: true,
          startAt: tNow,
          landAt: tNow,
          mode,
          x: item.targetX,
          y: item.targetY,
          h: item.targetH,
          facing: item.facing < 0 ? -1 : 1,
        });
        continue;
      }

      const existing = flights.get(who);
      if (existing && tNow >= existing.startAt && tNow < existing.landAt) {
        // Already mid-air: NEVER freeze or stand upright mid-air — finish the current arc cleanly first.
        if (existing.action === 'enter') {
          queuedNext.delete(who);
          existing.handoffId = handoffId;
          prePlanned.push({
            who,
            handoffAt: existing.landAt,
            startAt: existing.startAt,
            mode: existing.mode,
            x: existing.to.x,
            y: existing.to.y,
            h: existing.to.h,
            facing: existing.to.facing,
            ...(existing.mode === 'ledge'
              ? { ledgeBodyX: existing.to.x, ledgeBodyY: existing.ledgeY, ledgeBodyH: existing.to.h }
              : {}),
          });
        } else {
          // Mid-air leaving back to desktop: finish landing on desktop floor, then immediately leap back in (delay 0).
          warmJump(who, true);
          const chainFrom = existing.to;
          const chainTo =
            mode === 'ledge' && ledgeY !== null
              ? { ...to, h: Math.round((chainFrom.h + item.targetH) * 0.5) }
              : to;
          const { durMs, arcH } = computeHandoffFlightMs(chainFrom, chainTo, Math.max(chainFrom.h, chainTo.h));
          const chainStartAt = existing.landAt;
          const chainLandAt = chainStartAt + durMs;
          queuedNext.set(who, {
            action: 'enter',
            handoffId,
            mode,
            ledgeY,
            to: chainTo,
            durMs,
            arcH,
          });
          prePlanned.push({
            who,
            handoffAt: chainLandAt,
            startAt: chainStartAt,
            mode,
            x: chainTo.x,
            y: chainTo.y,
            h: chainTo.h,
            facing: chainTo.facing,
            ...(mode === 'ledge' ? { ledgeBodyX: chainTo.x, ledgeBodyY: ledgeY, ledgeBodyH: chainTo.h } : {}),
          });
        }
        continue;
      }

      if (existing && tNow < existing.startAt) {
        // Queued flight has not taken off yet: cancel immediately.
        queuedNext.delete(who);
        flights.delete(who);
        if (existing.action === 'leave') {
          // Never left the room -> remain cleanly in-room.
          state[who] = 'in-room';
          rawSchedule.push({
            who,
            alreadyInRoom: true,
            startAt: tNow,
            landAt: tNow,
            mode,
            x: item.targetX,
            y: item.targetY,
            h: item.targetH,
            facing: item.facing < 0 ? -1 : 1,
          });
          continue;
        }
        // Was waiting on desktop floor to enter: fall through to schedule fresh enter from floor.
        state[who] = 'desktop';
      } else {
        queuedNext.delete(who);
      }

      if (state[who] === 'in-room' && !flights.has(who)) {
        rawSchedule.push({
          who,
          alreadyInRoom: true,
          startAt: tNow,
          landAt: tNow,
          mode,
          x: item.targetX,
          y: item.targetY,
          h: item.targetH,
          facing: item.facing < 0 ? -1 : 1,
        });
        continue;
      }

      warmJump(who, true);

      const from = currentPose(who);
      const enterTo =
        mode === 'ledge' && ledgeY !== null
          ? { ...to, h: Math.round((from.h + item.targetH) * 0.5) }
          : to;
      const delayMs = Number.isFinite(item.delayMs) ? Math.max(0, item.delayMs) : (HANDOFF_ENTER_DELAYS[i] ?? i * 200);
      const { durMs, arcH } = computeHandoffFlightMs(from, enterTo, Math.max(from.h, enterTo.h));
      rawSchedule.push({
        who,
        alreadyInRoom: false,
        from,
        to: enterTo,
        startAt: tNow + delayMs,
        landAt: tNow + delayMs + durMs,
        durMs,
        arcH,
        mode,
        ledgeY,
      });
    }

    const activeRaw = rawSchedule.filter(s => !s.alreadyInRoom);
    const normalized = normalizeEnterSchedule(activeRaw);
    const plannedCats = [...prePlanned];

    for (const entry of rawSchedule) {
      if (entry.alreadyInRoom) {
        plannedCats.push({
          who: entry.who,
          handoffAt: tNow,
          startAt: tNow,
          mode,
          x: entry.x,
          y: entry.y,
          h: entry.h,
          facing: entry.facing,
        });
      }
    }

    for (const entry of normalized) {
      state[entry.who] = 'entering';
      flights.set(entry.who, {
        handoffId,
        action: 'enter',
        who: entry.who,
        mode: entry.mode,
        ledgeY: entry.ledgeY,
        from: entry.from,
        to: entry.to,
        fromHub: entry.from.fromHub ?? 'hub-ST',
        startAt: entry.startAt,
        landAt: entry.landAt,
        durMs: entry.durMs,
        arcH: entry.arcH,
      });
      plannedCats.push({
        who: entry.who,
        handoffAt: entry.landAt,
        startAt: entry.startAt,
        mode: entry.mode,
        x: entry.to.x,
        y: entry.to.y,
        h: entry.to.h,
        facing: entry.to.facing,
        ...(entry.mode === 'ledge' ? { ledgeBodyX: entry.to.x, ledgeBodyY: entry.ledgeY, ledgeBodyH: entry.to.h } : {}),
      });
    }

    syncRoomHidden();
    void host.reportHandoff?.({ handoffId, event: 'planned', mode, cats: plannedCats });
    for (const entry of rawSchedule) {
      if (entry.alreadyInRoom) {
        void host.reportHandoff?.({
          handoffId,
          event: 'landed',
          who: entry.who,
          at: tNow,
          mode,
          x: entry.x,
          y: entry.y,
          h: entry.h,
          facing: entry.facing,
        });
      }
    }
    onActivity();
  }

  function handleLeave(event) {
    const tNow = now();
    const handoffId = event.handoffId;
    activeHandoffId = handoffId;
    const leavingRaw = Array.isArray(event.cats) ? event.cats.filter(c => BODIES.includes(c.who)) : [];
    const leaving = leavingRaw.length > 0 ? leavingRaw : BODIES.map((who, idx) => ({ who, delayMs: HANDOFF_LEAVE_DELAYS[idx] ?? idx * 90 }));
    const targets = pickDesktopReturnSpots(leaving);

    if (event.mode === 'instant' || reduced()) {
      for (const item of leaving) {
        const who = item.who;
        queuedNext.delete(who);
        flights.delete(who);
        if (!allowedOnDesktop.has(who)) {
          state[who] = 'desktop';
          continue;
        }
        if (state[who] !== 'desktop') {
          const dst = targets.get(who);
          if (dst) landOnDesktop(who, dst.x, dst.y, item.facing < 0 ? -1 : 1);
          else state[who] = 'desktop';
        }
      }
      syncRoomHidden();
      onActivity();
      return;
    }

    const mode = event.mode === 'ledge' ? 'ledge' : 'direct';
    const ledgeY = Number.isFinite(event.ledgeY) ? event.ledgeY : null;
    const viewH = engine.view.H || 800;

    leaving.forEach((item, idx) => {
      const who = item.who;
      if (!allowedOnDesktop.has(who)) {
        queuedNext.delete(who);
        flights.delete(who);
        state[who] = 'desktop';
        return;
      }
      const dst = targets.get(who);
      if (!dst) return;

      const existing = flights.get(who);
      if (existing && tNow >= existing.startAt && tNow < existing.landAt) {
        // Already mid-air: NEVER freeze or stand upright mid-air — finish current flight cleanly first.
        if (existing.action === 'leave') {
          // Already flying back to desktop: cancel any queued re-enter and let him land cleanly.
          queuedNext.delete(who);
        } else {
          // Mid-air entering into room: finish enter arc, then immediately jump back down to desktop (delay 0).
          warmJump(who, false);
          queuedNext.set(who, {
            action: 'leave',
            handoffId,
            mode,
            ledgeY,
            to: { ...dst, facing: dst.x >= existing.to.x ? 1 : -1 },
          });
        }
        return;
      }

      if (existing && tNow < existing.startAt) {
        queuedNext.delete(who);
        if (existing.action === 'enter') {
          // Never left desktop floor: cancel queued enter immediately and stay calmly on desktop.
          flights.delete(who);
          state[who] = 'desktop';
          return;
        }
        // Still waiting in room to leave: keep waiting cleanly without flicker.
        return;
      }

      queuedNext.delete(who);
      if (state[who] === 'desktop') {
        // Already on desktop: do not spawn a ghost jump from the room.
        return;
      }

      const from =
        mode === 'ledge' && ledgeY !== null
          ? {
              x: Number.isFinite(item.ledgeX) ? item.ledgeX : (Number.isFinite(item.originX) ? item.originX : dst.x),
              y: ledgeY < viewH - 40 ? ledgeY - 10 : viewH + 24,
              h: Number.isFinite(item.originH) ? item.originH : dst.h,
              facing: item.facing < 0 ? -1 : 1,
            }
          : {
              x: Number.isFinite(item.originX) ? item.originX : dst.x,
              y: Number.isFinite(item.originY) ? item.originY : Math.max(80, viewH - 160),
              h: Number.isFinite(item.originH) ? item.originH : dst.h,
              facing: item.facing < 0 ? -1 : 1,
            };

      warmJump(who, false);

      const delayMs = Number.isFinite(item.delayMs) ? Math.max(0, item.delayMs) : (HANDOFF_LEAVE_DELAYS[idx] ?? idx * 90);
      const { durMs, arcH } = computeHandoffFlightMs(from, dst, Math.max(from.h, dst.h));
      state[who] = 'leaving';
      flights.set(who, {
        handoffId,
        action: 'leave',
        who,
        mode,
        ledgeY,
        from,
        to: { ...dst, facing: dst.x >= from.x ? 1 : -1 },
        fromHub: normalizeHubClip(item.hub, 'hub-SS'),
        startAt: tNow + delayMs,
        landAt: tNow + delayMs + durMs,
        durMs,
        arcH,
      });
    });

    syncRoomHidden();
    onActivity();
  }

  function landOnDesktop(who, x, y, facing) {
    state[who] = 'desktop';
    flights.delete(who);
    queuedNext.delete(who);
    if (who === 'director') {
      engine.placeOnFloor?.(x, facing);
    } else {
      room?.placeFromHandoff?.(BODY_TO_ROOM[who], x, y, facing, LEAVE_REST_HUB[who] ?? 'SS');
    }
    syncRoomHidden();
  }

  function handleCancel(event) {
    if (event?.handoffId && activeHandoffId && event.handoffId !== activeHandoffId) return;
    const tNow = now();
    for (const [who, flight] of [...flights]) {
      if (tNow < flight.startAt) {
        // Has not jumped yet -> cancel cleanly back to resting side.
        flights.delete(who);
        queuedNext.delete(who);
        state[who] = flight.action === 'enter' ? 'desktop' : 'in-room';
      }
      // If already mid-air, let the jump finish so no cat freezes mid-air.
    }
    syncRoomHidden();
    onActivity();
  }

  function onGang(here) {
    allowedOnDesktop = new Set(Array.isArray(here) ? here : []);
    if (allowedOnDesktop.size === 0) {
      // Owner explicitly sent the whole gang home (resting=true): release any handoff hold.
      flights.clear();
      queuedNext.clear();
      for (const who of BODIES) state[who] = 'desktop';
      syncRoomHidden();
    } else {
      for (const who of BODIES) {
        if (!allowedOnDesktop.has(who) && state[who] !== 'desktop') {
          flights.delete(who);
          queuedNext.delete(who);
          state[who] = 'desktop';
        }
      }
      syncRoomHidden();
    }
  }

  function onHandoff(event) {
    if (!event || typeof event !== 'object') return;
    if (event.action === 'enter') handleEnter(event);
    else if (event.action === 'leave') handleLeave(event);
    else if (event.action === 'cancel') handleCancel(event);
  }

  function step() {
    if (flights.size === 0) return false;
    const tNow = now();
    let changed = false;
    for (const [who, flight] of [...flights]) {
      if (tNow >= flight.landAt) {
        flights.delete(who);
        changed = true;
        const chained = queuedNext.get(who);
        if (chained) {
          queuedNext.delete(who);
          const from = flight.to;
          const to = chained.to;
          const computed =
            Number.isFinite(chained.durMs) && Number.isFinite(chained.arcH)
              ? { durMs: chained.durMs, arcH: chained.arcH }
              : computeHandoffFlightMs(from, to, Math.max(from.h, to.h));
          const chainStartAt = flight.landAt;
          const chainLandAt = chainStartAt + computed.durMs;
          if (tNow >= chainLandAt) {
            if (chained.action === 'enter') {
              state[who] = 'in-room';
              syncRoomHidden();
              void host.reportHandoff?.({
                handoffId: chained.handoffId,
                event: 'landed',
                who,
                at: tNow,
                mode: chained.mode,
                x: to.x,
                y: to.y,
                h: to.h,
                facing: to.facing,
              });
            } else {
              landOnDesktop(who, to.x, to.y, to.facing);
            }
          } else {
            state[who] = chained.action === 'enter' ? 'entering' : 'leaving';
            flights.set(who, {
              handoffId: chained.handoffId,
              action: chained.action,
              who,
              mode: chained.mode,
              ledgeY: chained.ledgeY,
              from,
              to,
              fromHub: 'hub-ST',
              startAt: chainStartAt,
              landAt: chainLandAt,
              durMs: computed.durMs,
              arcH: computed.arcH,
            });
            syncRoomHidden();
          }
          continue;
        }
        if (flight.action === 'enter') {
          state[who] = 'in-room';
          syncRoomHidden();
          void host.reportHandoff?.({
            handoffId: flight.handoffId,
            event: 'landed',
            who,
            at: tNow,
            mode: flight.mode,
            x: flight.to.x,
            y: flight.to.y,
            h: flight.to.h,
            facing: flight.to.facing,
          });
        } else {
          landOnDesktop(who, flight.to.x, flight.to.y, flight.to.facing);
        }
      }
    }
    return changed || flights.size > 0;
  }

  function draw(ctx) {
    if (flights.size === 0) return;
    const tNow = now();
    for (const flight of flights.values()) {
      const pack = getPack(flight.who);
      if (!pack?.world) continue;
      const sample = sampleFlight(flight, tNow);
      if (!sample.started) {
        // In Scheme B (ledge) leave, the cat is behind the browser bottom sill before emerging.
        // In direct leave and enter, keep drawing the cat calmly in place at `from` until takeoff so he never vanishes.
        if (flight.action === 'leave' && flight.mode === 'ledge') continue;
      }
      const goingUp = flight.to.y < flight.from.y - 8;
      const waitClip = flight.fromHub && pack.world.clips[flight.fromHub] ? flight.fromHub : 'hub-ST';
      const clipName = sample.started ? pickJumpClip(pack.world.clips, goingUp) : waitClip;
      const clip = pack.world.clips[clipName] ?? pack.world.clips['hub-ST'] ?? pack.world.clips['hub-SS'];
      if (!clip?.frames?.length) continue;

      let frameIdx;
      if (!sample.started) {
        frameIdx = clip.frames[0];
      } else if (Number.isFinite(clip.takeoff) && Number.isFinite(clip.landing) && clip.landing > clip.takeoff) {
        const span = clip.landing - clip.takeoff;
        const localIdx = clip.takeoff + Math.min(span - 1, Math.floor(sample.u * span));
        frameIdx = clip.frames[localIdx];
      } else {
        frameIdx = clip.frames[Math.min(clip.frames.length - 1, Math.floor(sample.u * clip.frames.length))];
      }

      const W = pack.world;
      const drawWorld = pack.sheets ? { ...W, sheets: pack.sheets } : { ...W, img: pack.atlases };
      const k = (sample.standHeight * (W.heightRatio || 1)) / W.standH;

      ctx.save();
      const viewH = engine.view.H || 2000;
      if (flight.mode === 'ledge' && flight.ledgeY !== null && flight.ledgeY < viewH - 40) {
        // In Scheme B (ledge), keep only the strip BELOW the browser bottom edge visible so the cat
        // cleanly disappears behind (on enter) or emerges from behind (on leave) the window sill.
        ctx.beginPath();
        ctx.rect(0, flight.ledgeY, engine.view.W || 4000, viewH - flight.ledgeY);
        ctx.clip();
      }
      if (sample.started && sample.lean) {
        const px = sample.x;
        const py = sample.y - sample.air - sample.standHeight * (W.heightRatio || 1) * 0.45;
        ctx.translate(px, py);
        ctx.rotate(sample.lean);
        ctx.translate(-px, -py);
      }
      const drew = drawCatFrame(ctx, drawWorld, frameIdx, {
        x: sample.x,
        y: sample.y,
        k,
        facing: sample.facing,
        air: sample.air,
      });
      if (!drew) {
        // Never draw blank if jump sheet is still decoding: draw resident hub-ST / hub-SS frame along the same arc.
        const fallbackClip = W.clips['hub-ST'] ?? W.clips['hub-SS'] ?? W.clips['hub-FS'];
        if (fallbackClip?.frames?.length) {
          drawCatFrame(ctx, drawWorld, fallbackClip.frames[0], {
            x: sample.x,
            y: sample.y,
            k,
            facing: sample.facing,
            air: sample.air,
          });
        }
      }
      ctx.restore();
    }
  }

  function renderKey() {
    if (flights.size === 0) {
      const hidden = BODIES.filter(who => state[who] !== 'desktop').join(',');
      return hidden ? `h:${hidden}` : '';
    }
    return `f:${now()}:${flights.size}`;
  }

  return {
    onHandoff,
    onGang,
    step,
    draw,
    renderKey,
    allInRoom,
    hides: who => state[who] !== 'desktop',
    active: () => flights.size > 0,
    debug: () => ({
      activeHandoffId,
      propsHidden: allInRoom(),
      state: { ...state },
      flights: [...flights.values()].map(f => ({
        who: f.who,
        action: f.action,
        mode: f.mode,
        startAt: f.startAt,
        landAt: f.landAt,
      })),
      queued: [...queuedNext.entries()].map(([who, q]) => ({ who, action: q.action, handoffId: q.handoffId })),
    }),
  };
}
