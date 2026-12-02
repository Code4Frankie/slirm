import { auth } from './store.js';
import { getScope } from './scope.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';
import { navigate } from './router.js';
import { Select } from './ui.js';
import { FRANKIECODE, whatsappUrl } from './brand.js';

const linkClass = (on, base) => [base, on ? 'on' : ''].filter(Boolean).join(' ');

const external = { target: '_blank', rel: 'noopener noreferrer' };

/** Footer for every page: SLIRMS by FrankieCode Solutions, with all of FrankieCode's contact details. */
function footer() {
  const f = FRANKIECODE;
  const item = (ic, label, link) => h('li', { class: 'row gap-2 items-start' }, icon(ic, 'icon footer-icon'), h('div', null, h('span', { class: 'xs muted block' }, label), link));
  const wa = whatsappUrl('Hello FrankieCode Solutions, I am contacting you about SLIRMS.');
  return h('footer', { class: 'footer' },
    h('div', { class: 'container footer-grid' },
      h('section', { 'aria-label': 'About' },
        h('p', { class: 'footer-title' }, h('strong', null, 'SLIRMS'), ' by ', h('a', { href: f.website, ...external }, f.name)),
        h('p', { class: 'small muted mt-2' }, 'State Land Information & Revenue Management System. A product of ', f.legalName, '.'),
        h('p', { class: 'small muted mt-2' }, f.about, ' ', h('em', null, f.tagline)),
        h('a', { href: wa, ...external, class: 'wa-btn', 'aria-label': `Chat with ${f.name} on WhatsApp` }, icon('whatsapp', 'icon icon-lg'), 'Chat on WhatsApp')),
      h('section', { 'aria-labelledby': 'footer-contact' },
        h('h2', { class: 'footer-h', id: 'footer-contact' }, 'Get in touch'),
        h('ul', { class: 'stack-sm' },
          item('phone', 'Calls', h('a', { href: f.phone.href }, f.phone.label)),
          item('whatsapp', 'WhatsApp', h('a', { href: wa, ...external, 'aria-label': `WhatsApp ${f.whatsapp.label}` }, f.whatsapp.label)),
          item('mail', 'Email', h('a', { href: `mailto:${f.email}` }, f.email)),
          item('globe', 'Website', h('a', { href: f.website, ...external }, f.websiteLabel)))),
      h('section', { 'aria-labelledby': 'footer-hours' },
        h('h2', { class: 'footer-h', id: 'footer-hours' }, 'Business hours'),
        h('ul', { class: 'stack-sm' }, item('clock', 'Open', h('span', null, f.hours))),
        h('p', { class: 'small muted mt-3' }, 'Urgent issue? Call or message us on WhatsApp for a faster response.'))),
    h('div', { class: 'footer-base' }, h('div', { class: 'container' },
      h('p', null, `© ${new Date().getFullYear()} ${f.legalName}. All rights reserved. RC ${f.rc}`),
      h('p', null, 'SLIRMS by ', h('a', { href: f.website, ...external }, f.name), ' ', f.tagline))));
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
  const { isSuper, current, states, user } = getScope();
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

  const stateSelect = Select({ 'aria-label': 'State', class: 'w-56', value: current?.id ?? '', onchange: (e) => { auth.setScope(e.target.value); onScopeChange(); } }, states.map((s) => [s.id, s.isActive ? s.name : `${s.name} (not live)`]));
  const header = h('header', { class: 'staffbar' },
    h('div', { class: 'row' },
      h('button', { class: 'iconbtn hide-md-up', 'aria-label': 'Open menu', onclick: () => setOpen(true) }, icon('menu', 'icon-lg icon')),
      isSuper ? stateSelect : h('span', { class: 'small medium muted' }, current?.name ?? '')),
    h('div', { class: 'row small' },
      h('a', { href: '/staff/account', class: 'row gap-1 muted hide-sm', style: { textDecoration: 'none' } }, icon('user'), user?.name),
      h('button', { class: 'btn btn-outline', onclick: signOut }, icon('logOut'), 'Sign out')));

  const root = h('div', { class: 'shell' }, h('div', { class: 'staff' }, sidebar, scrim, h('div', { class: 'main-col' }, header, main)), footer());
  return { root, main };
}

/** A deliberate sign-out starts clean: the next person to sign in is not sent back to this page. (An expired session does remember it.) */
function signOut() {
  history.replaceState(null, '', '/staff/login'); // so the auth listener in main.js does not remember where we were
  auth.signOut();
  navigate('/staff/login', { replace: true });
}

export const goLogin = (from) => navigate('/staff/login', { replace: true, state: from ? { from } : null });
