// 看猫就知道家里在干嘛 (F336 第四刀; the owner 12-24, after half a day with him: 「我感觉还是呆板了点……之前你的猫还会跳到不同的
// thread 上」). The Host tells him what goes on at home as counts and times (body-household): something waits for the owner's
// decision, something came in, cats are at work. When he should come to you about it, and for how long, is decided here; how
// he walks, sits and calls is the brain's.
//   come   for each thing once, when you are at the computer and he is free: to call you (ask), to bring a sheet (paper)
//   stay   STAY_MS, counted while you are there; you away, he waits. He calls with his paw CALLS times, further and
//          further apart, and otherwise watches your pointer; by a sheet he minds his own business
//   go     once you have seen it (the Host says 0: his card was open, or it was decided), or when the stay is over. Then he
//          leaves you alone for AGAIN_MS, also with something new
export const STAY_MS = Object.freeze({ ask: 180000, paper: 120000 });
export const AGAIN_MS = 600000;
/** ms to each call: the first as soon as he sits before you, the others from the end of the one before */
export const CALLS = Object.freeze([0, 15000, 35000, 60000]);

export function createVisits() {
  let news = null;    // the latest { here, working, askedAt, deliveredAt }
  let visit = null;   // { ask, paper, laid, stayed, calls, callAt, stood }
  let quietUntil = -Infinity;
  const told = { asked: 0, delivered: 0 };

  /** What he has not come to you about yet becomes this visit's. */
  function take() {
    const ask = news.askedAt > told.asked, paper = news.deliveredAt > told.delivered;
    if (!ask && !paper) return false;
    visit = { ask: false, paper: false, laid: true, calls: 0, callAt: null, ...visit, stayed: 0 };
    if (ask) { told.asked = news.askedAt; Object.assign(visit, { ask: true, calls: 0, callAt: null }); }
    if (paper) { told.delivered = news.deliveredAt; Object.assign(visit, { paper: true, laid: false }); }
    return true;
  }
  return {
    hear(next) { news = next; },
    /** null, or the visit he is on: { ask, paper }. */
    get now() { return visit; },
    /** Each frame. free: he can set out now. withYou: you play with him; the visit goes on after it. on: 自主活动. */
    step(t, dt, { free, withYou, on }) {
      if (!news || !on) { visit = null; return null; }
      if (!visit) return free && news.here && t >= quietUntil && take() ? 'come' : null;
      if (withYou) return null;
      take();
      visit.ask &&= news.askedAt > 0;
      visit.paper &&= news.deliveredAt > 0;
      if (news.here) visit.stayed += dt;
      const over = visit.stayed >= (visit.ask ? STAY_MS.ask : STAY_MS.paper);
      if ((visit.ask || visit.paper) && !over) return null;
      if (over) quietUntil = t + AGAIN_MS;
      visit = null;
      return 'go';
    },
    /** Sitting before you: is it time to call? Not while you are away; then as soon as you are back. */
    callDue(t) {
      if (!visit?.ask || visit.calls >= CALLS.length) return false;
      visit.callAt ??= t + CALLS[visit.calls];
      return news.here && t >= visit.callAt;
    },
    /** He calls now; true when he has before. */
    called() { visit.callAt = null; return visit.calls++ > 0; },
    /** Standing before you: true once in a visit, he stays standing for a moment. */
    stands() { const first = !visit.stood; visit.stood = true; return first; },
    /** He has something to put down before you. */
    get toLay() { return !!visit && visit.paper && !visit.laid; },
    laid() { visit.laid = true; },
    lost() { if (visit) visit.laid = false; },
    /** He was put somewhere else (his saved scene was read): what he was here for brings him again, from there. */
    again() {
      if (visit?.ask) told.asked = 0;
      if (visit?.paper) told.delivered = 0;
      visit = null;
    },
    /** How likely a stay is one he studies his draft in: with cats at work more often, with nobody at work seldom. */
    draftChance: usual => (news?.working == null ? usual : news.working > 0 ? 1.5 * usual : 0.5 * usual),
  };
}
