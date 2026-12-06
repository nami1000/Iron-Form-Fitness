// Daily steps → workout intensity.
//
// The user sets a daily step goal (default 10,000). Before a workout the app
// compares their movement with that goal in two ways and uses the bigger
// shortfall:
//   • yesterday's full-day total vs the goal;
//   • today's steps so far vs where they'd be at this hour, assuming the goal
//     is spread evenly across waking hours (07:00–22:00).
// Short on steps → the session is BOOSTED (shorter rests, more reps, higher-
// calorie exercises, a cardio finisher) but never longer than the user's
// chosen minutes. Well ahead of the goal → the session is EASED.
// Boosts are capped by fitness level and switched off whenever it isn't safe
// to push (health-check flag, recent pain report, last workout "too hard").

import { dateKey, addDays } from './planner.js';

export const DEFAULT_STEP_GOAL = 10000;
export const WAKING_HOURS = [7, 22];
const KCAL_PER_STEP_PER_KG = 0.0005; // ≈ 0.04 kcal per step at 80 kg (walking)

// Per boost level 0–3
export const BOOST = {
  restScale: [1, 0.8, 0.65, 0.5], // rest between sets/intervals (never under 15 s for sets)
  volume: [1, 1.08, 1.15, 1.2], //   reps / hold time
  metBonus: [0, 0.4, 0.8, 1.2], //   preference for higher-calorie exercises
};
export const EASE = { restScale: 1.25, volume: 0.9 };

/** Fraction of the waking day that has passed (0 before 07:00, 1 after 22:00). */
export function paceFraction(now = new Date()) {
  const h = now.getHours() + now.getMinutes() / 60;
  const [a, b] = WAKING_HOURS;
  return Math.max(0, Math.min(1, (h - a) / (b - a)));
}

/**
 * @param {{goal:number, days:Object<string,{steps:number}>}} steps
 * @returns status with yesterday/today counts and shortfall fractions (of the goal)
 */
export function stepStatus(steps, now = new Date()) {
  const goal = steps?.goal || DEFAULT_STEP_GOAL;
  const day = (d) => steps?.days?.[dateKey(d)]?.steps;
  const yesterday = day(addDays(now, -1));
  const today = day(now);
  const frac = paceFraction(now);
  const expected = Math.round(goal * frac);
  const yShort = yesterday == null ? null : Math.max(0, goal - yesterday) / goal;
  // too early in the day to judge today's pace
  const tShort = today == null || frac < 0.25 ? null : Math.max(0, expected - today) / goal;
  const short = Math.max(yShort ?? 0, tShort ?? 0);
  const basis = (tShort ?? -1) > (yShort ?? -1) ? 'today' : 'yesterday';
  const ahead = (today != null && today >= goal) || (yesterday != null && yesterday >= goal * 1.3 && (tShort ?? 0) < 0.1);
  return { goal, yesterday, today, frac, expected, yShort, tShort, short, basis, ahead, known: yesterday != null || today != null };
}

/**
 * Decide today's adjustment.
 * @param status  from stepStatus
 * @param ctx     {level, safe: {ok, why}, kg}
 */
export function stepAdjustment(status, { level = 1, safe = { ok: true }, kg = 70 } = {}) {
  if (!status?.known) return { mode: 'none', level: 0, reason: 'No step data yet.' };
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  if (status.ahead) {
    const what = status.today != null && status.today >= status.goal ? `You've already hit ${fmt(status.today)} steps today` : `You walked ${fmt(status.yesterday)} steps yesterday`;
    return { mode: 'ease', level: 1, reason: `${what}, over your ${fmt(status.goal)} goal, so today's session is a little lighter: longer rests, slightly fewer reps.` };
  }
  let lvl = status.short >= 0.6 ? 3 : status.short >= 0.35 ? 2 : status.short >= 0.15 ? 1 : 0;
  if (!lvl) return { mode: 'none', level: 0, reason: 'Your steps are on track, so this is the normal session.' };
  lvl = Math.min(lvl, Math.max(1, level)); // beginners max boost 1, intermediate 2, advanced 3
  const shortSteps = Math.round(status.short * status.goal);
  const why = status.basis === 'today'
    ? `You're at ${fmt(status.today)} steps, ${fmt(shortSteps)} behind the ${fmt(status.expected)} you'd have by now`
    : `You walked ${fmt(status.yesterday)} steps yesterday, ${fmt(shortSteps)} short of your ${fmt(status.goal)} goal`;
  if (!safe.ok) return { mode: 'none', level: 0, blocked: true, shortSteps, reason: `${why}. No extra intensity today because ${safe.why}. A gentle walk is a safer way to catch up.` };
  const extraKcal = Math.round(shortSteps * KCAL_PER_STEP_PER_KG * kg);
  return {
    mode: 'boost', level: lvl, shortSteps, extraKcal,
    reason: `${why}. Today's session is boosted (level ${lvl}/3): shorter rests, more reps, higher-calorie moves and a cardio finisher, all in the same time.`,
  };
}

/** Apply an adjustment to a progression object (used by the session builder). */
export function applyToProgression(prog, adj) {
  if (!adj || adj.mode === 'none') return { ...prog, restScale: 1, metBonus: 0 };
  if (adj.mode === 'ease') return { ...prog, factor: prog.factor * EASE.volume, restScale: EASE.restScale, metBonus: 0 };
  return { ...prog, factor: Math.min(1.5, prog.factor * BOOST.volume[adj.level]), restScale: BOOST.restScale[adj.level], metBonus: BOOST.metBonus[adj.level] };
}
