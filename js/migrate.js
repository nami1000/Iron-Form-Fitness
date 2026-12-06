// One-tap move from the Claude-hosted copy to the standalone site.
//
// The Claude copy builds a link to the new site with the user's data packed
// into the URL *fragment* (the part after #). Browsers never send the fragment
// to the web server, so the data goes straight from this device to the new
// page on the same device. The new site imports it after asking, then removes
// it from the address bar and history.

const PREFIX = '#import=';

function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function moveLink(siteUrl, state) {
  const payload = { app: 'iron-form-fitness', movedAt: new Date().toISOString(), data: state };
  return `${siteUrl.replace(/#.*$/, '')}${PREFIX}${toB64Url(JSON.stringify(payload))}`;
}

/** If the page was opened with a move link, return the data (and clear it from the URL). */
export function takeIncoming() {
  if (!location.hash.startsWith(PREFIX)) return null;
  let parsed = null;
  try { parsed = JSON.parse(fromB64Url(location.hash.slice(PREFIX.length))); } catch { parsed = { error: true }; }
  try { history.replaceState(null, '', location.pathname + location.search); } catch { location.hash = ''; }
  return parsed;
}
