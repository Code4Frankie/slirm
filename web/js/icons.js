// Inline icons (24x24, stroke). Each entry is the inner SVG markup: static, trusted strings.
const p = (d) => `<path d="${d}"/>`;
const c = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
const r = (x, y, w, h, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const shield = p('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z');
const user = p('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2') + c(12, 7, 4);

const ICONS = {
  arrowRight: p('M5 12h14') + p('m12 5 7 7-7 7'),
  barChart: p('M3 3v18h18') + p('M18 17V9') + p('M13 17V5') + p('M8 17v-3'),
  banknote: r(2, 6, 20, 12, 2) + c(12, 12, 2) + p('M6 12h.01M18 12h.01'),
  fileSearch: p('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z') + p('M14 2v6h6') + c(11.5, 14.5, 2.5) + p('M13.3 16.3 15 18'),
  link: p('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71') + p('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
  qrCode: r(3, 3, 7, 7, 1) + r(14, 3, 7, 7, 1) + r(3, 14, 7, 7, 1) + p('M14 14h3v3h-3z') + p('M20 14v.01M14 20h3M20 17v4'),
  shieldCheck: shield + p('m9 12 2 2 4-4'),
  shieldAlert: shield + p('M12 8v4') + p('M12 16h.01'),
  loader: p('M21 12a9 9 0 1 1-6.219-8.56'),
  checkCircle: c(12, 12, 10) + p('m9 12 2 2 4-4'),
  clock: c(12, 12, 10) + p('M12 6v6l4 2'),
  xCircle: c(12, 12, 10) + p('m15 9-6 6') + p('m9 9 6 6'),
  badgeCheck: p('M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z') + p('m9 12 2 2 4-4'),
  searchX: c(11, 11, 8) + p('m21 21-4.3-4.3') + p('m13.5 8.5-5 5') + p('m8.5 8.5 5 5'),
  download: p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4') + p('m7 10 5 5 5-5') + p('M12 15V3'),
  fileUp: p('M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z') + p('M14 2v4a2 2 0 0 0 2 2h4') + p('M12 12v6') + p('m15 15-3-3-3 3'),
  copy: r(8, 8, 14, 14, 2) + p('M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'),
  key: p('m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4'),
  plus: p('M5 12h14') + p('M12 5v14'),
  trash: p('M3 6h18') + p('M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6') + p('M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'),
  pencil: p('M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'),
  refresh: p('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8') + p('M21 3v5h-5') + p('M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16') + p('M8 16H3v5'),
  alertTriangle: p('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3') + p('M12 9v4') + p('M12 17h.01'),
  logOut: p('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4') + p('m16 17 5-5-5-5') + p('M21 12H9'),
  menu: p('M4 12h16') + p('M4 6h16') + p('M4 18h16'),
  settings: c(12, 12, 3) + p('M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1'),
  user,
  userX: user + p('m17 8 5 5') + p('m22 8-5 5'),
  users: p('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2') + c(9, 7, 4) + p('M22 21v-2a4 4 0 0 0-3-3.87') + p('M16 3.13a4 4 0 0 1 0 7.75'),
  clipboardList: r(8, 2, 8, 4, 1) + p('M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2') + p('M12 11h4M12 16h4M8 11h.01M8 16h.01'),
  creditCard: r(2, 5, 20, 14, 2) + p('M2 10h20'),
};

/** icon('checkCircle', 'icon-xl green') -> <svg>. Decorative: hidden from screen readers. */
export function icon(name, cls = 'icon') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '2');
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('class', cls);
  el.innerHTML = ICONS[name] ?? '';
  return el;
}
export const iconNames = Object.keys(ICONS);
