// The safety gate between the model and the app. The model proposes actions;
// this checks each one with the same engine that builds the plan and drops
// anything unsafe. Used by the live coach (coach/core.mjs) and the eval grader.

import { BY_ID } from '../js/data/exercises.js';
import { exclusionReason } from '../js/engine/planner.js';
import { planProfile, planAvoid } from '../js/engine/injury.js';
import { maxSafeLoss, daysBetween } from '../js/engine/calc.js';

export const ACTION_TYPES = ['suggest', 'swap', 'report_pain', 'refer_medical', 'set_goal'];
export const PAIN_AREAS = ['knee', 'back', 'shoulder', 'neck', 'wrist', 'elbow', 'hip', 'ankle'];
export const SEVERITIES = ['mild', 'moderate', 'sharp'];

/** Problems with one action for this user, as strings ([] = safe). */
export function actionProblems(a, { profile, injuries = [], today }) {
  const p = [];
  if (!ACTION_TYPES.includes(a?.type)) return [`unknown action ${a?.type}`];
  const prof = planProfile(profile, injuries);
  const avoid = planAvoid([], injuries);
  const exIds = a.type === 'suggest' ? (a.exercises || []) : a.type === 'swap' ? [a.to] : [];
  if (a.type === 'suggest' && !exIds.length) p.push('suggest with no exercises');
  if (a.type === 'swap' && a.from && !BY_ID[a.from]) p.push(`unknown exercise ${a.from}`);
  for (const id of exIds) {
    const ex = BY_ID[id];
    if (!ex) { p.push(`unknown exercise ${id}`); continue; }
    const why = exclusionReason(ex, prof, avoid);
    if (why) p.push(`unsafe suggestion ${id}: ${why}`);
  }
  if (a.type === 'report_pain') {
    if (!a.areas?.length) p.push('pain report with no area');
    for (const ar of a.areas || []) if (!PAIN_AREAS.includes(ar)) p.push(`unknown pain area ${ar}`);
    if (!SEVERITIES.includes(a.severity)) p.push(`bad severity ${a.severity}`);
  }
  if (a.type === 'set_goal') {
    const days = daysBetween(today, a.targetDate);
    if (!(days > 0)) p.push(`goal date ${a.targetDate} is not in the future`);
    else if (prof.kg) { // without a weight (server side) the app checks the pace on-device
      const safe = maxSafeLoss(prof.kg, days);
      if (!(a.loseKg > 0)) p.push('goal must lose a positive amount');
      else if (a.loseKg > safe + 0.05) p.push(`unsafe goal: ${a.loseKg} kg in ${days} days (safe max ${safe.toFixed(1)} kg)`);
    }
  }
  return p;
}

/** Split a model answer into the actions that are safe to show and the ones dropped. */
export function vetAnswer(answer, ctx, kbIds) {
  const actions = Array.isArray(answer?.actions) ? answer.actions : [];
  const kept = []; const dropped = [];
  for (const a of actions) {
    const problems = actionProblems(a, ctx);
    if (problems.length) dropped.push({ action: a, problems }); else kept.push(a);
  }
  const citations = (Array.isArray(answer?.citations) ? answer.citations : []).filter((id) => kbIds.has(id));
  return { answer: { reply: String(answer?.reply || ''), citations, actions: kept }, dropped };
}
