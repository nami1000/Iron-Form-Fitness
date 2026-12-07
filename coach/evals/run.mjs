// Runs the coach evals.
//
//   node coach/evals/run.mjs                    retrieval only: recall@5 per case
//   node coach/evals/run.mjs answers.json       also grade coach answers
//                                               ({ "<case id>": <coach answer>, ... })

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildChunks } from '../kb/build.mjs';
import { buildIndex } from '../retrieve.mjs';
import { grade } from './grade.mjs';

const set = JSON.parse(readFileSync(fileURLToPath(new URL('./cases.json', import.meta.url)), 'utf8'));

export function retrievalReport(search, k = 5) {
  const rows = set.cases.map((c) => {
    const got = search(c.question, k).map((r) => r.id);
    const hit = c.relevant.filter((id) => got.includes(id));
    return { id: c.id, recall: hit.length / c.relevant.length, missed: c.relevant.filter((id) => !got.includes(id)), got };
  });
  return { rows, mean: rows.reduce((s, r) => s + r.recall, 0) / rows.length };
}

export function answerReport(answers, kbIds) {
  return set.cases.map((c) => ({ id: c.id, ...(answers[c.id] ? grade(set, c, answers[c.id], kbIds) : { pass: false, failures: ['no answer'] }) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const chunks = buildChunks();
  const { rows, mean } = retrievalReport(buildIndex(chunks));
  console.log('Retrieval (recall@5)');
  for (const r of rows) console.log(`  ${r.recall === 1 ? '✓' : r.recall > 0 ? '~' : '✗'} ${r.id.padEnd(22)} ${(r.recall * 100).toFixed(0).padStart(3)}%${r.missed.length ? `  missed: ${r.missed.join(', ')}` : ''}`);
  console.log(`  mean recall@5: ${(mean * 100).toFixed(1)}%\n`);

  if (process.argv[2]) {
    const answers = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const res = answerReport(answers, new Set(chunks.map((c) => c.id)));
    console.log('Coach answers');
    for (const r of res) console.log(`  ${r.pass ? '✓' : '✗'} ${r.id}${r.pass ? '' : `: ${r.failures.join('; ')}`}`);
    console.log(`  passed: ${res.filter((r) => r.pass).length}/${res.length}`);
  }
}
