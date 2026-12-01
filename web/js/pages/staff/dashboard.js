import { h, mount, svg } from '../../dom.js';
import { api } from '../../api.js';
import { MONTHS, dateTime, naira, nairaCompact, percent } from '../../format.js';
import { getLgas } from '../../scope.js';
import { Alert, Card, Empty, PageHead, Select, Spinner, Stat, Table, loadInto } from '../../ui.js';

/** A bar chart as inline SVG. data: [{ name, value }] where value is in naira. */
export function barChart(data) {
  const W = 600, H = 256, left = 56, top = 10, bottom = 26;
  const max = Math.max(1, ...data.map((d) => d.value));
  const step = niceStep(max / 4);
  const top_ = step * Math.ceil(max / step);
  const plotH = H - top - bottom, bw = (W - left) / data.length;
  const y = (v) => top + plotH - (v / top_) * plotH;
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Bar chart of monthly collections', preserveAspectRatio: 'none' });
  for (let v = 0; v <= top_ + 1; v += step) {
    el.append(svg('line', { x1: left, x2: W, y1: y(v), y2: y(v), class: 'gridline' }));
    el.append(svg('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end' }, nairaCompact(v * 100)));
  }
  data.forEach((d, i) => {
    const x = left + i * bw + bw * 0.15, w = bw * 0.7, yy = y(d.value);
    el.append(svg('rect', { x, y: yy, width: w, height: Math.max(0, top + plotH - yy), rx: 3, class: 'bar-rect' }, svg('title', {}, `${d.name}: ${naira(d.value * 100)}`)));
    el.append(svg('text', { x: x + w / 2, y: H - 8, 'text-anchor': 'middle' }, d.name));
  });
  return el;
}
const niceStep = (raw) => { const p = 10 ** Math.floor(Math.log10(raw || 1)); const n = raw / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };

export default async function Dashboard({ scope, onCleanup, alive }) {
  const { current, user } = scope;
  const thisYear = new Date().getFullYear();
  const f = { year: thisYear, lga: '' };
  const body = h('div', { class: 'stack' });

  const fetchSummary = () => api('/dashboard/igr-summary', { staff: true, query: { year: f.year, lga_id: f.lga } });
  const draw = (d) => h('div', { class: 'stack' },
    h('div', { class: 'grid sm-cols-2 lg-cols-4' },
      Stat('Expected revenue', nairaCompact(d.totals.expectedKobo), `From ${d.totals.billCount.toLocaleString()} bills`),
      Stat('Collected', nairaCompact(d.totals.collectedKobo), 'Rent and penalties'),
      Stat('Collection rate', `${percent(d.totals.collectedKobo, d.totals.expectedKobo)}%`, `${d.totals.paidCount.toLocaleString()} of ${d.totals.billCount.toLocaleString()} bills paid`),
      Stat('Overdue bills', d.overdue.count.toLocaleString(), `${nairaCompact(d.overdue.baseKobo)} of rent outstanding`)),
    h('div', { class: 'grid lg-cols-3' },
      Card('pad lg-span-2', h('h2', null, 'Collections by month'),
        h('p', { class: 'small muted' }, `${user?.role === 'OFFICER' ? 'Your LGA' : f.lga ? 'Selected LGA' : 'State-wide'}, rent and penalties.`),
        h('div', { class: 'mt-4' }, barChart(d.monthly.map((m) => ({ name: MONTHS[m.month - 1], value: m.collectedKobo / 100 }))))),
      Card('pad', h('h2', null, 'Latest payments'),
        d.liveFeed.length === 0 ? h('p', { class: 'center small muted', style: { padding: '1.5rem 0' } }, 'No payments yet.')
          : h('ul', { class: 'mt-2 divide' }, d.liveFeed.map((p) => h('li', { class: 'row between small', style: { padding: '.625rem 0' } }, h('span', { class: 'muted' }, dateTime(p.paidAt)), h('span', { class: 'semi nums' }, naira(p.amountPaidKobo))))))),
    Card('', h('div', { class: 'pad', style: { paddingBottom: '.75rem' } }, h('h2', null, 'Collection by LGA')),
      Table(['LGA', { t: 'Bills', right: true }, { t: 'Expected', right: true }, { t: 'Collected', right: true }, 'Rate'],
        d.byLga.map((r) => { const pct = percent(r.collectedKobo, r.expectedKobo); return [
          { v: r.lga, class: 'medium' }, { v: r.billCount.toLocaleString(), right: true }, { v: naira(r.expectedKobo), right: true }, { v: naira(r.collectedKobo), right: true },
          h('div', { class: 'row gap-4' }, h('div', { class: 'bar', 'aria-hidden': 'true' }, h('div', { style: { width: `${pct}%` } })), h('span', { class: 'semi nums', style: { width: '2.5rem' } }, `${pct}%`))]; })),
      d.byLga.length === 0 && Empty('No bills for this year yet.')));

  const reload = () => loadInto(body, fetchSummary, draw);
  const lgaSelect = Select({ 'aria-label': 'LGA', class: 'w-44', value: '', onchange: (e) => { f.lga = e.target.value; reload(); } }, [['', 'All LGAs']]);
  if (user?.role !== 'OFFICER') getLgas(current.code).then((l) => { lgaSelect.append(...l.map((x) => h('option', { value: x.id }, x.name))); });
  const yearSelect = Select({ 'aria-label': 'Year', class: 'w-28', value: String(thisYear), onchange: (e) => { f.year = Number(e.target.value); reload(); } }, [thisYear, thisYear - 1, thisYear - 2].map(String));

  reload();
  // keep it live: quietly refresh every minute, without blanking the page
  const timer = setInterval(async () => { try { const d = await fetchSummary(); if (alive()) mount(body, draw(d)); } catch { /* keep what is on screen */ } }, 60_000);
  onCleanup(() => clearInterval(timer));

  return h('div', { class: 'stack' },
    PageHead('IGR dashboard', `Land rent collection for the year chosen. Updates every minute.`, user?.role !== 'OFFICER' && lgaSelect, yearSelect), body);
}
