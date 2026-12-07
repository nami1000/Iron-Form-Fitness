// Builds the coach's knowledge base: one chunk per exercise (from the app's own
// library, so it can never drift from what the app schedules) plus one chunk
// per hand-written rule in rules.md.
//
//   node coach/kb/build.mjs      → writes coach/kb/chunks.jsonl

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXERCISES, ISSUE_AREAS } from '../../js/data/exercises.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const LEVEL = { 1: 'beginner', 2: 'intermediate', 3: 'advanced' };
const AREA = Object.fromEntries(ISSUE_AREAS.map((a) => [a.id, a.label.toLowerCase()]));
const STRESS = { 1: 'minimal', 2: 'moderate', 3: 'high' };

export function exerciseChunk(ex) {
  const loads = Object.entries(ex.stress).filter(([, v]) => v > 0);
  const gentle = Object.keys(AREA).filter((a) => (ex.stress[a] || 0) < 2 && !(ex.impact && ['knee', 'ankle', 'hip', 'back'].includes(a)));
  const levels = ex.lv[0] === ex.lv[1] ? LEVEL[ex.lv[0]] : `${LEVEL[ex.lv[0]]} to ${LEVEL[ex.lv[1]]}`;
  const text = [
    `${ex.name} (${ex.cat}, ${ex.region} body). Works: ${ex.muscles.join(', ')}.`,
    `Equipment: ${ex.equip.length ? ex.equip.join(', ') : 'none'}. Level: ${levels}.${ex.impact ? ' Impact move (jumping).' : ' Low impact, no jumping.'}`,
    `Joint load: ${loads.length ? loads.map(([a, v]) => `${STRESS[v]} on ${AREA[a]}`).join(', ') : 'none'}.`,
    `Suitable with problem areas: ${gentle.map((a) => AREA[a]).join(', ') || 'none'}.`,
    `How: ${ex.steps.join(' ')} Cues: ${ex.cues.join('; ')}.`,
  ].join('\n');
  return { id: `ex:${ex.id}`, kind: 'exercise', title: ex.name, text };
}

export function ruleChunks(md) {
  return md.split(/^## /m).slice(1).map((sec) => {
    const [head, ...body] = sec.split('\n');
    const m = head.match(/^(rule:[\w-]+):\s*(.+)$/);
    if (!m) throw new Error(`Bad rule heading: ${head}`);
    return { id: m[1], kind: 'rule', title: m[2].trim(), text: `${m[2].trim()}. ${body.join(' ').replace(/\s+/g, ' ').trim()}` };
  });
}

export function buildChunks() {
  return [...ruleChunks(readFileSync(here('./rules.md'), 'utf8')), ...EXERCISES.map(exerciseChunk)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const chunks = buildChunks();
  writeFileSync(here('./chunks.jsonl'), chunks.map((c) => JSON.stringify(c)).join('\n') + '\n');
  console.log(`Wrote ${chunks.length} chunks to coach/kb/chunks.jsonl`);
}
