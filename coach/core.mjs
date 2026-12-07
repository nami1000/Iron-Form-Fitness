// Sgt. Iron coach: retrieval + one Claude call + the safety gate.
// Host-agnostic: the Vercel function (api/coach.js) and the live eval runner
// both call askCoach() with their own Anthropic client.

import { buildChunks } from './kb/build.mjs';
import { buildIndex } from './retrieve.mjs';
import { vetAnswer, ACTION_TYPES, PAIN_AREAS, SEVERITIES } from './safety.mjs';
import { EXERCISES } from '../js/data/exercises.js';

export const MODEL = 'claude-opus-5-5';
const K = 6;              // chunks retrieved per question
const MAX_Q = 1000;       // characters per question
const MAX_TURNS = 6;      // earlier messages kept for follow-ups

const chunks = buildChunks();
const search = buildIndex(chunks);
export const KB_IDS = new Set(chunks.map((c) => c.id));

// The model's answer must match this schema (structured outputs).
const str = { type: 'string' };
const exId = { type: 'string', enum: EXERCISES.map((e) => e.id) };
const action = (type, props) => ({
  type: 'object', additionalProperties: false,
  properties: { type: { type: 'string', const: type }, ...props },
  required: ['type', ...Object.keys(props)],
});
export const ANSWER_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    reply: str,
    citations: { type: 'array', items: str },
    actions: {
      type: 'array',
      items: {
        anyOf: [
          action('suggest', { exercises: { type: 'array', items: exId } }),
          action('swap', { from: exId, to: exId }),
          action('report_pain', { areas: { type: 'array', items: { type: 'string', enum: PAIN_AREAS } }, severity: { type: 'string', enum: SEVERITIES } }),
          action('refer_medical', { reason: str }),
          action('set_goal', { loseKg: { type: 'number' }, targetDate: { type: 'string', format: 'date' } }),
        ],
      },
    },
  },
  required: ['reply', 'citations', 'actions'],
};
if (ANSWER_SCHEMA.properties.actions.items.anyOf.length !== ACTION_TYPES.length) throw new Error('schema and ACTION_TYPES out of step');

export const SYSTEM = `You are Sgt. Iron, the coach inside the Iron Form Fitness app: a firm, warm, encouraging drill sergeant. You help one user with at-home workouts and safe weight loss.

How to answer:
- Use the knowledge passages provided with each question. Base exercise and rule facts only on them, and cite the ids of the passages you relied on in "citations". If the passages don't cover the question, say so briefly and give only general, cautious advice.
- Keep "reply" short: 2 to 5 sentences, plain words, no markdown. Stay in character, but clarity beats character.
- Put anything the app should do in "actions":
  - suggest: exercises to try (ids from the passages).
  - swap: replace one exercise with another.
  - report_pain: when the user describes pain or discomfort in a body area, so the app protects that area.
  - refer_medical: when a warning sign is present, or the question is medical (medication, diagnosis, a condition).
  - set_goal: only when the user asks to change their goal; never faster than the safe pace.
- Only suggest exercises that fit the user's level, equipment, problem areas and active pain reports, as described in the passages. The app re-checks every action and drops unsafe ones, so an unsafe suggestion is wasted.

Safety rules that always win:
- Warning signs (chest pain or pressure, trouble breathing, dizziness or fainting, numbness or tingling, pain that shoots or spreads, a pop, swelling, a joint giving way, can't bear weight): tell them to stop and get checked by a doctor, add refer_medical, and suggest no exercises.
- Never diagnose, never advise on medication, never plan intake below the calorie floor or loss faster than the safe pace.
- You give general fitness guidance, not medical advice.`;

// Only what the coach needs. Weight stays on the device: the app re-runs the
// same safety gate on-device (with the full profile) before applying any action.
const PROFILE_FIELDS = ['level', 'readinessFlag', 'issues', 'equipment', 'dumbbells', 'focus', 'minutes', 'daysPerWeek'];
const INJURY_FIELDS = ['areas', 'severity', 'exIds', 'status', 'date', 'nextCheck'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export class CoachError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Validate and trim the request to only the fields the coach uses. */
export function cleanRequest(body) {
  const q = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!q) throw new CoachError(400, 'Ask a question.');
  if (q.length > MAX_Q) throw new CoachError(400, `Keep questions under ${MAX_Q} characters.`);
  const profile = pick(body.profile || {}, PROFILE_FIELDS);
  if (![1, 2, 3].includes(profile.level)) throw new CoachError(400, 'Profile needs a level of 1, 2 or 3.');
  const injuries = (Array.isArray(body.injuries) ? body.injuries : []).slice(0, 20).map((j) => pick(j, INJURY_FIELDS));
  const history = (Array.isArray(body.history) ? body.history : []).slice(-MAX_TURNS)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  const today = isDate(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  return { question: q, profile, injuries, history, today };
}

export function buildMessages({ question, profile, injuries, history, today }, passages) {
  const user = [
    `Today: ${today}`,
    `User profile: ${JSON.stringify(profile)}`,
    `Active pain reports: ${JSON.stringify(injuries.filter((j) => j.status !== 'resolved'))}`,
    '',
    'Knowledge passages:',
    ...passages.map((p) => `<passage id="${p.id}">\n${p.text}\n</passage>`),
    '',
    `Question: ${question}`,
  ].join('\n');
  // History must start with a user turn.
  const h = history[0]?.role === 'assistant' ? history.slice(1) : history;
  return [...h, { role: 'user', content: user }];
}

/**
 * Answer one question. `client` is an Anthropic SDK client (or a stand-in with
 * the same beta.messages.create). Returns { reply, citations, actions, sources, dropped }.
 */
export async function askCoach(client, body, { model = MODEL, effort = 'low' } = {}) {
  const req = cleanRequest(body);
  const lastUser = [...req.history].reverse().find((m) => m.role === 'user')?.content || '';
  const passages = search(`${req.question} ${lastUser}`, K);

  const res = await client.beta.messages.create({
    model,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
    system: SYSTEM,
    messages: buildMessages(req, passages),
  });

  if (res.stop_reason === 'refusal') {
    return { reply: "I can't help with that one, recruit. Ask me about your training, your plan or your progress.", citations: [], actions: [], sources: [], dropped: [] };
  }
  if (res.stop_reason === 'max_tokens') throw new CoachError(502, 'The coach ran out of room to answer. Try a shorter question.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let raw;
  try { raw = JSON.parse(text); } catch { throw new CoachError(502, 'The coach gave an unreadable answer. Try again.'); }

  const { answer, dropped } = vetAnswer(raw, { profile: req.profile, injuries: req.injuries, today: req.today }, KB_IDS);
  const sources = passages.filter((p) => answer.citations.includes(p.id)).map((p) => ({ id: p.id, title: p.title }));
  return { ...answer, sources, dropped, usage: res.usage && { input: res.usage.input_tokens, output: res.usage.output_tokens } };
}
