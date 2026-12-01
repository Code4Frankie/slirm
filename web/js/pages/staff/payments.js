import { h } from '../../dom.js';
import { api } from '../../api.js';
import { dateTime, naira, sentence } from '../../format.js';
import { Badge, Card, Empty, PageHead, Pager, Select, Table, loadInto } from '../../ui.js';

const tone = { SUCCESS: 'green', PENDING: '', FAILED: 'red', MISMATCH: 'amber' };

export default function Payments() {
  const f = { status: '', page: 1 };
  const list = h('div');
  const reload = () => loadInto(list, () => api('/payments', { staff: true, query: { status: f.status, page: f.page, limit: 25 } }), (d) => h('div', null,
    Table(['When', 'File no.', 'LGA', 'Year', { t: 'Amount', right: true }, { t: 'Fee', right: true }, 'Status', 'Reference'],
      d.items.map((p) => [dateTime(p.paidAt ?? p.createdAt), { v: p.fileNo ?? '', class: 'medium' }, p.lga ?? '', p.year ?? '',
        { v: naira(p.amountPaidKobo, { decimals: true }), right: true }, { v: naira(p.convenienceFeeKobo, { decimals: true }), right: true },
        Badge(tone[p.status], sentence(p.status)), h('span', { class: 'mono xs muted truncate', style: { display: 'block', maxWidth: '10rem' }, title: p.reference }, p.reference)])),
    d.items.length === 0 && Empty('No payments yet.'),
    Pager({ page: f.page, limit: d.limit, total: d.total, onPage: (p) => { f.page = p; reload(); } })));

  const status = Select({ 'aria-label': 'Status', class: 'w-44', value: '', onchange: (e) => { f.status = e.target.value; f.page = 1; reload(); } },
    [['', 'All statuses'], ['SUCCESS', 'Successful'], ['PENDING', 'Pending'], ['FAILED', 'Failed'], ['MISMATCH', 'Mismatch']]);
  reload();
  return h('div', { class: 'stack' }, PageHead('Payments', 'Newest first. A “Mismatch” means the amount received differed from the bill and needs checking.', status), Card('', list));
}
