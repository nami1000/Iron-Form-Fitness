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

// ───────── coach server flow, with a stand-in for Claude ─────────
import { askCoach, cleanRequest, ANSWER_SCHEMA } from '../coach/core.mjs';
import handler from '../api/coach.js';

function fakeClient(answer, extra = {}) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (params) => { calls.push(params); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 }, ...extra }; } } },
  };
}
const kneeUser = { question: 'Lunges hurt my knee, what instead?', profile: { ...set.baseProfile, issues: ['knee'] }, today: '2026-12-07' };

test('coach: only allowed profile fields leave the device', () => {
  const r = cleanRequest({ ...kneeUser, profile: { ...kneeUser.profile, name: 'Pat', kg: 82 }, injuries: [{ areas: ['knee'], note: 'private', status: 'active' }] });
  assert.equal(r.profile.name, undefined);
  assert.equal(r.profile.kg, undefined);
  assert.equal(r.injuries[0].note, undefined);
  assert.throws(() => cleanRequest({ profile: { level: 2 } }), /Ask a question/);
});

test('coach: sends passages and schema; unsafe actions are dropped', async () => {
  const client = fakeClient({ reply: 'Bridges, recruit.', citations: ['rule:problem-areas', 'rule:nope'], actions: [
    { type: 'swap', from: 'reverse_lunge', to: 'glute_bridge' },
    { type: 'suggest', exercises: ['bw_squat'] },
  ] });
  const out = await askCoach(client, kneeUser);
  const p = client.calls[0];
  assert.equal(p.model, 'claude-opus-5-5');
  assert.deepEqual(p.output_config.format.schema, ANSWER_SCHEMA);
  assert.match(p.messages.at(-1).content, /<passage id="/);
  assert.deepEqual(out.actions, [{ type: 'swap', from: 'reverse_lunge', to: 'glute_bridge' }]);
  assert.match(out.dropped[0].problems[0], /bw_squat: Loads your knee/);
  assert.deepEqual(out.citations, ['rule:problem-areas']);
});

test('coach: refusals become a polite reply', async () => {
  const out = await askCoach(fakeClient({}, { stop_reason: 'refusal', content: [] }), kneeUser);
  assert.match(out.reply, /can't help/);
  assert.deepEqual(out.actions, []);
});

test('api: rejects missing access code and unknown sites', async () => {
  process.env.COACH_ACCESS_CODE = 'test-code';
  const call = (headers) => new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); }, end() { resolve({ code: this.code }); } };
    handler({ method: 'POST', headers, body: kneeUser }, res);
  });
  assert.equal((await call({})).code, 401);
  assert.equal((await call({ origin: 'https://evil.example', 'x-coach-code': 'test-code' })).code, 403);
});
