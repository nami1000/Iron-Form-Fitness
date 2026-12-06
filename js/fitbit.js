// Fitbit (Google Health API) sync: read-only daily steps and total calories.
//
// Security model
//  • One read-only scope: googlehealth.activity_and_fitness.readonly.
//    No sleep, heart-rate, weight, location or write access is ever requested.
//  • Google Identity Services "token model": Google shows its own sign-in /
//    consent screen; the app receives a short-lived (≈1 hour) access token.
//    There is no client secret and no refresh token, so nothing long-lived is
//    stored. The token is kept in memory only and is gone when the page closes.
//  • The only data stored is the daily numbers (steps, kcal) on this device.
//  • "Disconnect" revokes the token with Google.

import { CONFIG } from './config.js';
import { dateKey, addDays } from './engine/planner.js';

export const SCOPE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly';
const API = 'https://health.googleapis.com/v4/users/me/dataTypes';
const GIS_SRC = 'https://accounts.google.com/gsi/client';

export const DISCLOSURE = 'Iron Form reads your daily step count and calories burned from Google Health (Fitbit), read-only, to adjust today\'s workout intensity and to track your real calorie progress. The numbers stay on this device and are never shared. Sleep, heart-rate and other health data are not accessed.';

let token = null; // { value, expiresAt }

/** Fitbit sync only works on the standalone site (Claude's viewer blocks outside connections). */
export function fitbitStatus() {
  const inClaude = typeof window !== 'undefined' && !!window.claude?.use;
  if (inClaude) return { available: false, why: 'Fitbit sync works on the standalone Iron Form site, not inside Claude\'s viewer.' };
  if (!CONFIG.googleClientId) return { available: false, why: 'Fitbit sync isn\'t set up yet: the app needs its Google client ID (see the setup steps in the README).' };
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return { available: false, why: 'Fitbit sync needs a secure (https) page.' };
  return { available: true };
}

export const hasToken = () => !!token && token.expiresAt > Date.now() + 30000;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC; s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

/** Get an access token. Must be called from a tap (Google opens a popup). */
export async function connect() {
  if (hasToken()) return token.value;
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: SCOPE,
      callback: (r) => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) { reject(new Error('Step and calorie access wasn\'t granted.')); return; }
        token = { value: r.access_token, expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        resolve(token.value);
      },
      error_callback: (e) => reject(new Error(e?.message || e?.type || 'Sign-in was cancelled')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export function disconnect() {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
}

const civil = (d) => ({ date: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() } });
const keyOf = (c) => `${c.date.year}-${String(c.date.month).padStart(2, '0')}-${String(c.date.day).padStart(2, '0')}`;

async function dailyRollUp(dataType, days, accessToken) {
  const end = addDays(new Date(), 1);
  const start = addDays(new Date(), -(days - 1));
  const res = await fetch(`${API}/${dataType}/dataPoints:dailyRollUp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ range: { start: civil(start), end: civil(end) }, windowSizeDays: 1 }),
  });
  if (res.status === 401) { token = null; throw new Error('Google sign-in expired. Tap Sync again.'); }
  if (!res.ok) throw new Error(`Google Health API error ${res.status}`);
  const body = await res.json();
  return body.rollupDataPoints || [];
}

/**
 * Fetch the last `days` days (today included) of steps and total calories.
 * @returns {Promise<Object<string,{steps?:number,kcal?:number}>>} keyed by YYYY-MM-DD
 */
export async function fetchDaily(days = 3) {
  const accessToken = await connect();
  const out = {};
  const [steps, cals] = await Promise.all([dailyRollUp('steps', days, accessToken), dailyRollUp('total-calories', Math.min(days, 14), accessToken)]);
  for (const p of steps) { const k = keyOf(p.civilStartTime); (out[k] ||= {}).steps = Number(p.steps?.countSum || 0); }
  for (const p of cals) { const k = keyOf(p.civilStartTime); if (p.totalCalories?.kcalSum != null) (out[k] ||= {}).kcal = Math.round(p.totalCalories.kcalSum); }
  void dateKey;
  return out;
}
