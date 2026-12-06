// Iron Form Fitness: hash router & bootstrap.
import { load } from './store.js';
import { renderOnboarding } from './ui/onboarding.js';
import { renderHome, renderSessionPreview } from './ui/home.js';
import { renderPlayer } from './ui/player.js';
import { renderSummary } from './ui/summary.js';
import { renderProgress } from './ui/progress.js';
import { renderLibrary } from './ui/library.js';
import { renderSettings } from './ui/settings.js';
import { stopPreview } from './ui/musicpicker.js';
import { currentPath, onNavigate, initialPath, go } from './nav.js';
import { connectCloud, importJSON } from './store.js';
import { takeIncoming } from './migrate.js';
import { h, modal, toast } from './ui/dom.js';

const root = document.getElementById('app');
const tabbar = document.getElementById('tabbar');
let cleanup = null;

function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  document.getElementById('modal-root').innerHTML = '';
  stopPreview();
  const st = load();
  const [path, qs] = currentPath().split('?');
  const query = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  const onboarded = !!(st.profile && st.plan);
  window.scrollTo(0, 0);

  if (!onboarded) { tabbar.hidden = true; renderOnboarding(root); return; }
  const page = parts[0] || 'home';
  tabbar.hidden = page === 'player' || page === 'edit';
  tabbar.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.tab === page));

  switch (page) {
    case 'session': renderSessionPreview(root, query); break;
    case 'player': cleanup = renderPlayer(root, query); break;
    case 'summary': renderSummary(root, parts[1]); break;
    case 'progress': renderProgress(root); break;
    case 'library': renderLibrary(root); break;
    case 'settings': renderSettings(root); break;
    case 'edit': renderOnboarding(root, { editing: true }); break;
    default: renderHome(root);
  }
}

onNavigate(route);

// Opened from the one-tap "move to the standalone site" link?
const incoming = takeIncoming(); // also removes the data from the address bar
go(initialPath());
if (incoming) {
  const st = load();
  const ok = incoming.data && 'profile' in incoming.data;
  const n = ok ? (incoming.data.logs || []).length : 0;
  modal((box, close) => {
    box.append(...[h('h2', {}, ok ? 'Bring your data over?' : 'That link didn\'t work'),
      ok ? h('p', {}, `Found your Iron Form data: ${n} workout${n === 1 ? '' : 's'}, ${(incoming.data.weighIns || []).length} weigh-ins, plan and settings.`) : h('p', {}, 'The data in the link was damaged. Open the move link again from the old app.'),
      ok && st.profile ? h('p', { class: 'small', style: { color: '#ffcf8f' } }, 'This replaces the data already on this site.') : null,
      ok ? h('button', { class: 'btn block', onclick: () => { importJSON(JSON.stringify(incoming)); close(); toast('Welcome to the standalone site! Your data is here.', 4000); go('/home'); } }, 'Import my data') : null,
      h('button', { class: 'btn ghost block', style: { marginTop: '8px' }, onclick: close }, ok ? 'Not now' : 'Close')].filter(Boolean));
  });
}
// Durable backup: when hosted with a per-user database, sync state to it.
connectCloud(() => { if (!currentPath().startsWith('/player')) route(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
