// SLIRMS website entry: routes, layouts and the render loop.
import { h, mount } from './dom.js';
import { auth } from './store.js';
import { getScope, loadScope } from './scope.js';
import { goLogin, publicLayout, staffLayout } from './layouts.js';
import { NAVIGATE_EVENT, interceptLinks, match, navigate } from './router.js';
import { Alert, Spinner } from './ui.js';

// layout: 'public' pages are open to everyone; 'staff' pages need a signed-in member of staff.
const routes = [
  { path: '/', layout: 'public', load: () => import('./pages/landing.js') },
  { path: '/pay', layout: 'public', load: () => import('./pages/pay.js') },
  { path: '/payment/callback', layout: 'public', load: () => import('./pages/payment-callback.js') },
  { path: '/verify', layout: 'public', load: () => import('./pages/verify-receipt.js') },
  { path: '/r/:receiptNo', layout: 'public', load: () => import('./pages/verify-receipt.js') },
  { path: '/staff/login', layout: 'public', load: () => import('./pages/staff/login.js') },
  { path: '/staff', layout: 'staff', load: () => import('./pages/staff/dashboard.js') },
  { path: '/staff/defaulters', layout: 'staff', load: () => import('./pages/staff/defaulters.js') },
  { path: '/staff/titles', layout: 'staff', load: () => import('./pages/staff/titles.js') },
  { path: '/staff/payments', layout: 'staff', load: () => import('./pages/staff/payments.js') },
  { path: '/staff/upload', layout: 'staff', load: () => import('./pages/staff/upload.js') },
  { path: '/staff/settings', layout: 'staff', load: () => import('./pages/staff/settings.js') },
  { path: '/staff/gis', layout: 'staff', load: () => import('./pages/staff/gis-sync.js') },
  { path: '/staff/users', layout: 'staff', load: () => import('./pages/staff/users.js') },
  { path: '/staff/account', layout: 'staff', load: () => import('./pages/staff/account.js') },
];

const app = document.getElementById('app');
let cleanups = [];
let seq = 0;

const runCleanups = () => { for (const fn of cleanups.splice(0)) try { fn(); } catch { /* ignore */ } };

async function render() {
  const mine = ++seq;
  runCleanups();
  const url = new URL(location.href);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const hit = match(routes, path);

  // the page's own helpers: anything started with onCleanup (timers, polling) is stopped when the user leaves
  const ctx = {
    params: hit?.params ?? {}, query: url.searchParams, path, navigate, refresh: () => render(),
    onCleanup: (fn) => cleanups.push(fn), alive: () => seq === mine,
  };

  if (!hit) {
    const { root, main } = publicLayout(path);
    mount(main, h('p', { class: 'center muted', style: { padding: '5rem 1rem' } }, 'Page not found.'));
    return mount(app, root);
  }

  if (hit.route.layout === 'staff') {
    if (!auth.token) return goLogin(path);
    // someone holding a temporary password can do nothing else until they have chosen their own
    if (auth.user?.mustChangePassword && path !== '/staff/account') return navigate('/staff/account', { replace: true });
    let scope;
    const shell = staffLayout(path, () => render()); // painted immediately, so the page never looks blank
    mount(app, shell.root);
    mount(shell.main, Spinner());
    try { scope = await loadScope(); } catch (e) { if (seq === mine) mount(shell.main, Alert('error', null, e.message)); return; }
    if (seq !== mine) return;
    if (!scope.current) { mount(shell.main, Alert('warn', null, 'No state is available for this account.')); return; }
    // the state picker depends on the scope that has just loaded
    const real = staffLayout(path, () => render());
    mount(app, real.root);
    return showPage(hit, ctx, real.main, mine);
  }

  if (path === '/staff/login' && auth.token) return navigate('/staff', { replace: true });
  const { root, main } = publicLayout(path);
  mount(app, root);
  window.scrollTo(0, 0);
  return showPage(hit, ctx, main, mine);
}

async function showPage(hit, ctx, main, mine) {
  mount(main, Spinner());
  try {
    const mod = await hit.route.load();
    const node = await mod.default({ ...ctx, scope: getScope() });
    if (seq === mine) mount(main, node);
  } catch (e) {
    console.error(e);
    if (seq === mine) mount(main, h('div', { class: 'narrow w-xl' }, Alert('error', 'Something went wrong', e.message)));
  }
}

window.addEventListener(NAVIGATE_EVENT, render);
window.addEventListener('popstate', render);
// signing out (here or after an expired session) sends staff pages back to the sign-in screen
window.addEventListener('slirms:auth', () => { if (!auth.token && location.pathname.startsWith('/staff') && location.pathname !== '/staff/login') render(); });
interceptLinks();
render();
