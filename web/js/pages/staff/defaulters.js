import { h } from '../../dom.js';
import { icon } from '../../icons.js';
import { api, download } from '../../api.js';
import { date, naira } from '../../format.js';
import { getLgas } from '../../scope.js';
import { Alert, Button, Card, Empty, PageHead, Pager, Select, Table, loadInto, run } from '../../ui.js';

export default function Defaulters({ scope }) {
  const { current, user } = scope;
  const thisYear = new Date().getFullYear();
  const f = { year: thisYear, lga: '', page: 1 };
  const list = h('div');

  const reload = () => loadInto(list, () => api('/dashboard/defaulters', { staff: true, query: { year: f.year, lga_id: f.lga, page: f.page, limit: 25 } }), (d) => h('div', null,
    Table(['File no.', 'Holder', 'Phone', 'LGA', 'Due', { t: 'Rent', right: true }, { t: 'Penalty', right: true }, { t: 'Total', right: true }],
      d.items.map((r) => [{ v: r.fileNo, class: 'medium' }, r.ownerName || h('span', { class: 'muted' }, 'Not recorded'), r.phone ?? h('span', { class: 'muted' }, 'None'), r.lga, date(r.dueDate),
        { v: naira(r.baseKobo), right: true }, { v: naira(r.penaltyKobo), right: true }, { v: naira(r.totalKobo), right: true, class: 'semi' }])),
    d.items.length === 0 && Empty(`No overdue bills for ${f.year}.`),
    Pager({ page: f.page, limit: d.limit, total: d.total, onPage: (p) => { f.page = p; reload(); } })));

  const exportBtn = Button({ variant: 'outline', onclick: () => run(exportBtn, () => download('/dashboard/defaulters', `defaulters-${f.year}.csv`, { staff: true, query: { year: f.year, lga_id: f.lga, format: 'csv' } }), (e) => alert(e.message)) }, icon('download'), 'Export CSV');
  const lgaSelect = Select({ 'aria-label': 'LGA', class: 'w-44', value: '', onchange: (e) => { f.lga = e.target.value; f.page = 1; reload(); } }, [['', 'All LGAs']]);
  if (user?.role !== 'OFFICER') getLgas(current.code).then((l) => lgaSelect.append(...l.map((x) => h('option', { value: x.id }, x.name))));
  const yearSelect = Select({ 'aria-label': 'Year', class: 'w-28', value: String(thisYear), onchange: (e) => { f.year = Number(e.target.value); f.page = 1; reload(); } }, [thisYear, thisYear - 1, thisYear - 2].map(String));

  reload();
  return h('div', { class: 'stack' }, PageHead('Defaulters', 'Unpaid bills past their due date, with today’s penalty. Largest first.', user?.role !== 'OFFICER' && lgaSelect, yearSelect, exportBtn), Card('', list));
}
