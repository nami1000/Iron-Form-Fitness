// Vercel serverless function: POST /api/coach
//
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   ANTHROPIC_API_KEY   Claude API key (secret)
//   COACH_ACCESS_CODE   passcode the app must send in the x-coach-code header (secret)
//   ALLOWED_ORIGINS     comma-separated sites allowed to call this, e.g. https://nami1000.github.io
//
// Privacy: nothing from the request is stored or logged here.

import Anthropic from '@anthropic-ai/sdk';
import { timingSafeEqual } from 'node:crypto';
import { askCoach, CoachError } from '../coach/core.mjs';

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const origins = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

// Best-effort limit per warm instance; the Console spend limit is the hard cap.
const WINDOW_MS = 60 * 60 * 1000;
const PER_WINDOW = 60;
const hits = new Map();
function limited(key) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > PER_WINDOW;
}

function codeOk(given) {
  const want = process.env.COACH_ACCESS_CODE || '';
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given); const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  const origin = req.headers.origin;
  if (origin && origins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-coach-code');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  if (origin && !origins.includes(origin)) return res.status(403).json({ error: 'This site may not use the coach.' });
  if (!codeOk(req.headers['x-coach-code'])) return res.status(401).json({ error: 'Wrong or missing coach access code.' });
  if (limited(req.headers['x-coach-code'])) return res.status(429).json({ error: 'Too many questions this hour. Take a breather, recruit.' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { usage, ...answer } = await askCoach(client, body);
    return res.status(200).json(answer);
  } catch (err) {
    if (err instanceof CoachError) return res.status(err.status).json({ error: err.message });
    if (err instanceof SyntaxError) return res.status(400).json({ error: 'Send JSON.' });
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'The coach is busy. Try again in a minute.' });
    if (err instanceof Anthropic.AuthenticationError) { console.error('coach: API key rejected'); return res.status(500).json({ error: 'The coach is not set up correctly.' }); }
    if (err instanceof Anthropic.APIError) { console.error(`coach: API error ${err.status}`); return res.status(502).json({ error: 'The coach is unavailable right now.' }); }
    console.error('coach: unexpected error', err?.name);
    return res.status(500).json({ error: 'Something went wrong.' });
  }
}
