import { auth } from './store.js';
import { getScope } from './scope.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';
import { navigate } from './router.js';
import { Select } from './ui.js';

const linkClass = (on, base) => [base, on ? 'on' : ''].filter(Boolean).join(' ');

function footer() {
  return h('footer', { class: 'footer' }, h('div', { class: 'container' },
    h('p', null, 'Product of ', h('span', { class: 'semi', style: { color: 'var(--ink)' } }, 'FrankieCode Solutions'), ' ',
      h('a', { href: 'https://www.frankiecode.org.ng', target: '_blank', rel: 'noopener noreferrer' }, 'www.frankiecode.org.ng')),
    h('p', null, `© ${new Date().getFullYear()} SLIRMS. All rights reserved.`)));
}

/** Public pages: header, content, footer. Returns { root, main }. */
export function publicLayout(path) {
  const main = h('main');
  const root = h('div', { class: 'shell' },
    h('header', { class: 'topbar' }, h('div', { class: 'container' },
      h('a', { href: '/', 'aria-label': 'SLIRMS home' }, h('img', { src: '/assets/slirms-logo-compact.svg', alt: 'SLIRMS: State Land Information & Revenue Management System', style: { height: '2.25rem' } })),
      h('nav', { 'aria-label': 'Main', class: 'row gap-1' },
        h('a', { href: '/pay', class: linkClass(path === '/pay', 'navlink hide-sm') }, 'Pay rent'),
        h('a', { href: '/verify', class: linkClass(path === '/verify' || path.startsWith('/r/'), 'navlink') }, 'Verify receipt'),
        h('a', { href: '/staff', class: 'navlink outline' }, 'Staff sign in')))),
    main, footer());
  return { root, main };
}

const NAV = [
  { to: '/staff', label: 'Dashboard', icon: 'barChart', end: true },
  { to: '/staff/defaulters', label: 'Defaulters', icon: 'userX' },
  { to: '/staff/titles', label: 'Titles', icon: 'clipboardList' },
  { to: '/staff/payments', label: 'Payments', icon: 'creditCard' },
  { to: '/staff/upload', label: 'Upload titles', icon: 'fileUp' },
  { to: '/staff/gis', label: 'GIS sync', icon: 'refresh', admin: true },
  { to: '/staff/settings', label: 'Settings', icon: 'settings' },
  { to: '/staff/users', label: 'Users', icon: 'users', admin: true },
];

/** The staff console: sidebar, state picker, sign-out. Returns { root, main }. `onScopeChange` re-renders the page. */
export function staffLayout(path, onScopeChange) {
  const { isSuper, current, active, user } = getScope();
  const main = h('main', { class: 'staff-main' });
  const sidebar = h('aside', { class: 'sidebar' });
  const scrim = h('button', { class: 'scrim', 'aria-label': 'Close menu', hidden: true, onclick: () => setOpen(false) });
  function setOpen(open) { sidebar.classList.toggle('open', open); scrim.hidden = !open; }

  mount(sidebar,
    h('div', { class: 'brand' }, h('img', { src: '/assets/slirms-logo-mark.svg', alt: 'SLIRMS' }), h('span', null, 'SLIRMS')),
    h('nav', { 'aria-label': 'Staff' }, NAV.filter((n) => !n.admin || user?.role !== 'OFFICER').map((n) => {
      const on = n.end ? path === n.to : path === n.to || path.startsWith(`${n.to}/`);
      return h('a', { href: n.to, class: on ? 'on' : '', 'aria-current': on ? 'page' : undefined, onclick: () => setOpen(false) }, icon(n.icon, 'icon'), n.label);
    })));

  const stateSelect = Select({ 'aria-label': 'State', class: 'w-56', value: current?.id ?? '', onchange: (e) => { auth.setScope(e.target.value); onScopeChange(); } }, active.map((s) => [s.id, s.name]));
  const header = h('header', { class: 'staffbar' },
    h('div', { class: 'row' },
      h('button', { class: 'iconbtn hide-md-up', 'aria-label': 'Open menu', onclick: () => setOpen(true) }, icon('menu', 'icon-lg icon')),
      isSuper ? stateSelect : h('span', { class: 'small medium muted' }, current?.name ?? '')),
    h('div', { class: 'row small' },
      h('a', { href: '/staff/account', class: 'row gap-1 muted hide-sm', style: { textDecoration: 'none' } }, icon('user'), user?.name),
      h('button', { class: 'btn btn-outline', onclick: () => auth.signOut() }, icon('logOut'), 'Sign out')));

  const root = h('div', { class: 'shell' }, h('div', { class: 'staff' }, sidebar, scrim, h('div', { class: 'main-col' }, header, main)), footer());
  return { root, main };
}

export const goLogin = (from) => navigate('/staff/login', { replace: true, state: from ? { from } : null });
