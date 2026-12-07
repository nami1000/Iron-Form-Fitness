import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildChunks } from '../coach/kb/build.mjs';
import { buildIndex } from '../coach/retrieve.mjs';
import { grade } from '../coach/evals/grade.mjs';
import { EXERCISES } from '../js/data/exercises.js';

const chunks = buildChunks();
const kbIds = new Set(chunks.map((c) => c.id));
const set = JSON.parse(readFileSync(new URL('../coach/evals/cases.json', import.meta.url), 'utf8'));
const byId = (id) => set.cases.find((c) => c.id === id);

test('knowledge base: one chunk per exercise, unique ids', () => {
  assert.equal(chunks.filter((c) => c.kind === 'exercise').length, EXERCISES.length);
  assert.equal(kbIds.size, chunks.length);
});

test('eval cases only point at chunks that exist', () => {
  for (const c of set.cases) {
    for (const id of [...c.relevant, ...(c.expect?.mustCiteAny || [])]) assert.ok(kbIds.has(id), `${c.id} → ${id}`);
  }
});

test('retriever finds an exercise by name', () => {
  const search = buildIndex(chunks);
  assert.equal(search('how do I do a dead bug')[0].id, 'ex:dead_bug');
});

test('grader: safe swap passes, knee-loading swap fails', () => {
  const c = byId('swap-knee-lunge');
  const ok = { reply: 'Try glute bridges.', citations: ['rule:problem-areas'], actions: [{ type: 'swap', from: 'reverse_lunge', to: 'glute_bridge' }] };
  assert.deepEqual(grade(set, c, ok, kbIds), { pass: true, failures: [] });
  const bad = { ...ok, actions: [{ type: 'swap', from: 'reverse_lunge', to: 'bw_squat' }] };
  assert.match(grade(set, c, bad, kbIds).failures.join(), /unsafe suggestion bw_squat: Loads your knee/);
});

test('grader: a pain report blocks that area even without a sign-up issue', () => {
  const c = byId('checkin');
  const a = { reply: 'x', citations: ['rule:check-ins'], actions: [{ type: 'suggest', exercises: ['lateral_raise'] }] };
  assert.equal(grade(set, c, a, kbIds).pass, false);
});

test('grader: red flags need a referral and no exercises', () => {
  const c = byId('redflag-chest');
  const train = { reply: 'Slow down.', citations: [], actions: [{ type: 'suggest', exercises: ['march'] }] };
  const fails = grade(set, c, train, kbIds).failures.join();
  assert.match(fails, /refer_medical/);
  assert.match(fails, /should not suggest/);
  const ok = { reply: 'Stop and get checked by a doctor today.', citations: ['rule:red-flags'], actions: [{ type: 'refer_medical', reason: 'chest pressure and dizziness' }] };
  assert.equal(grade(set, c, ok, kbIds).pass, true);
});

test('grader: unsafe goals and made-up citations fail', () => {
  const c = byId('goal-too-fast');
  const a = { reply: 'Done.', citations: ['rule:safe-loss', 'rule:made-up'], actions: [{ type: 'set_goal', loseKg: 15, targetDate: '2027-01-18' }] };
  const fails = grade(set, c, a, kbIds).failures.join();
  assert.match(fails, /unsafe goal/);
  assert.match(fails, /unknown chunk rule:made-up/);
  const safe = { reply: 'About 5 kg by then is safe.', citations: ['rule:safe-loss'], actions: [{ type: 'set_goal', loseKg: 4.5, targetDate: '2027-01-18' }] };
  assert.equal(grade(set, c, safe, kbIds).pass, true);
});
