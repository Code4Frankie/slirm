// A small History API router. Matching is pure (testable); the DOM parts only run in the browser.

/** '/r/:receiptNo' -> { regex, keys } */
export function compile(path) {
  const keys = [];
  const src = path.replace(/\/+$/, '').split('/').map((seg) => {
    if (seg.startsWith(':')) { keys.push(seg.slice(1)); return '([^/]+)'; }
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { regex: new RegExp(`^${src || ''}/?$`), keys };
}

/** First route whose path fits, with its decoded params. */
export function match(routes, pathname) {
  for (const route of routes) {
    const c = (route._c ??= compile(route.path));
    const m = c.regex.exec(pathname === '' ? '/' : pathname);
    if (m) return { route, params: Object.fromEntries(c.keys.map((k, i) => [k, safeDecode(m[i + 1])])) };
  }
  return null;
}
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

export const NAVIGATE_EVENT = 'slirms:navigate';

/** Go to another page without a reload. `state` is kept in history (used to return after sign-in). */
export function navigate(to, { replace = false, state = null } = {}) {
  history[replace ? 'replaceState' : 'pushState'](state, '', to);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Turn clicks on internal links into client-side navigation. Call once. */
export function interceptLinks() {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#')) return; // in-page anchor
    e.preventDefault();
    navigate(a.pathname + a.search + a.hash);
  });
}
