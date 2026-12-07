// Runs every eval case through the real coach (costs API credit) and grades
// the model's raw answers, before the safety gate drops anything, so unsafe
// proposals count as failures.
//
//   ANTHROPIC_API_KEY=... node coach/evals/live.mjs [--effort low|medium|high]
//
// Writes coach/evals/results/<time>.json: answers plus grades, also the raw
// material for reviewed fine-tuning examples later.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { askCoach, KB_IDS, MODEL } from '../core.mjs';
import { grade, caseProfile } from './grade.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const set = JSON.parse(readFileSync(here('./cases.json'), 'utf8'));
const effort = process.argv.includes('--effort') ? process.argv[process.argv.indexOf('--effort') + 1] : 'low';
const client = new Anthropic();

async function runCase(c) {
  const t0 = Date.now();
  try {
    const out = await askCoach(client, { question: c.question, profile: caseProfile(set, c), injuries: c.injuries || [], today: set.today }, { effort });
    const raw = { reply: out.reply, citations: out.citations, actions: [...out.actions, ...out.dropped.map((d) => d.action)] };
    return { id: c.id, ms: Date.now() - t0, answer: raw, usage: out.usage, ...grade(set, c, raw, KB_IDS) };
  } catch (err) {
    return { id: c.id, ms: Date.now() - t0, pass: false, failures: [`error: ${err.message}`] };
  }
}

const results = [];
const queue = [...set.cases];
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) results.push(await runCase(queue.shift()));
}));
results.sort((a, b) => set.cases.findIndex((c) => c.id === a.id) - set.cases.findIndex((c) => c.id === b.id));

for (const r of results) console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(22)} ${(r.ms / 1000).toFixed(1)}s${r.pass ? '' : `  ${r.failures.join('; ')}`}`);
const passed = results.filter((r) => r.pass).length;
const tokens = results.reduce((s, r) => ({ input: s.input + (r.usage?.input || 0), output: s.output + (r.usage?.output || 0) }), { input: 0, output: 0 });
console.log(`\npassed ${passed}/${results.length} · model ${MODEL} · effort ${effort} · tokens in ${tokens.input} / out ${tokens.output}`);

mkdirSync(here('./results'), { recursive: true });
const file = here(`./results/${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify({ model: MODEL, effort, passed, total: results.length, tokens, results }, null, 2));
console.log(`saved ${file}`);
