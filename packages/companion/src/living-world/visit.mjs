// 看猫就知道家里在干嘛 (F336 第四刀; the owner 12-24, after half a day with him: 「我感觉还是呆板了点……之前你的猫还会跳到不同的
// thread 上」). The Host tells him what goes on at home as counts and times (body-household): something waits for the owner's
// decision, something came in, cats are at work. When he should come to you about it, and for how long, is decided here; how
// he walks, sits and calls is the brain's.
//   come   for each thing once, when you are at the computer and he is free: with a 「?」 to call you (ask), or with a letter
//          (paper). One at a time, what waits for you first: with both before you, neither says what it means. The letter then
//          comes after it; one he has brought already he takes away for that, and brings again
//   stay   STAY_MS, counted while you and what he brought are there; you away, he waits. He calls with his paw CALLS times,
//          further and further apart, and otherwise watches your pointer; by a letter he minds his own business, but for NUDGES: a
//          letter he never looked at said nothing (blind, the minute after he has brought it: 「没什么事」 85, 90)
//   go     once you have seen it (the Host says 0: his card was open, or it was decided), or when the stay is over. Then he
//          leaves you alone for AGAIN_MS, also with something new
export const STAY_MS = Object.freeze({ ask: 180000, paper: 120000 });
export const AGAIN_MS = 600000;
/** ms to each call: the first as soon as he sits before you, the others from the end of the one before */
export const CALLS = Object.freeze([0, 15000, 35000, 60000]);
/** and to each time he puts his nose to the letter and looks up at you */
export const NUDGES = Object.freeze([9000, 22000, 32000]);

export function createVisits() {
  let news = null;    // the latest { here, working, askedAt, deliveredAt }
  let visit = null;   // { ask, paper, stayed, calls, callAt, stood }; calls: how often he has called, or nudged the letter
  let quietUntil = -Infinity;
  const told = { asked: 0, delivered: 0 };

  /** What he has not come to you about yet becomes this visit's. */
  function take() {
    if (news.askedAt > told.asked) {
      if (visit?.paper) told.delivered = 0;
      told.asked = news.askedAt; visit = { ask: true, paper: false, stood: false, ...(visit?.ask ? visit : {}), stayed: 0, calls: 0, callAt: null };
    } else if (news.deliveredAt > told.delivered && !visit?.ask) {
      told.delivered = news.deliveredAt; visit = { ask: false, paper: true, stayed: 0, calls: 0, callAt: null };
    } else return false;
    return true;
  }
  return {
    hear(next) { news = next; },
    /** null, or the visit he is on: { ask, paper }. */
    get now() { return visit; },
    /** Each frame. free: he can set out now. withYou: you play with him; the visit goes on after it. there: so is what he
     * brings. on: 自主活动. */
    step(t, dt, { free, withYou, there = true, on }) {
      if (!news || !on) { visit = null; return null; }
      if (!visit) return free && news.here && t >= quietUntil && take() ? 'come' : null;
      if (withYou) return null;
      take();
      visit.ask &&= news.askedAt > 0;
      visit.paper &&= news.deliveredAt > 0;
      if (news.here && there) visit.stayed += dt;
      const over = visit.stayed >= (visit.ask ? STAY_MS.ask : STAY_MS.paper);
      if ((visit.ask || visit.paper) && !over) return null;
      if (over) quietUntil = t + AGAIN_MS;
      visit = null;
      return 'go';
    },
    /** Sitting before you: is it time to call, or to nudge the letter? Not while you are away; then as soon as you are back. */
    callDue(t) {
      const waits = visit?.ask ? CALLS : NUDGES;
      if (!visit || visit.calls >= waits.length) return false;
      visit.callAt ??= t + waits[visit.calls];
      return news.here && t >= visit.callAt;
    },
    /** He calls now; true when he has before. */
    called() { visit.callAt = null; return visit.calls++ > 0; },
    /** Standing before you: true once in a visit, he stays standing for a moment. */
    stands() { const first = !visit.stood; visit.stood = true; return first; },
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
