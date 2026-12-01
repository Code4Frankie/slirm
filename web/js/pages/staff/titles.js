import { h } from '../../dom.js';
import { api } from '../../api.js';
import { naira, sentence } from '../../format.js';
import { Alert, Badge, Button, Card, Empty, Field, Input, Notice, PageHead, Pager, Select, Table, debounce, loadInto, openModal, run } from '../../ui.js';

const LAND_USES = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'AGRICULTURAL', 'INSTITUTIONAL'];
const statusTone = { ACTIVE: 'green', NEEDS_REVIEW: 'amber', REVOKED: 'red', INACTIVE: '' };
export const flagText = {
  NO_RENT: 'No rent set', NO_RATE: 'No rate for land use', NO_AREA: 'No plot size', MISSING_OWNER: 'Owner missing', BAD_PHONE: 'Bad phone',
  BAD_RENT: 'Bad rent value', BAD_AREA: 'Bad plot size', REVOKED: 'Revoked in GIS', NOT_IN_GIS: 'Not in GIS',
};

function editTitle(t, onSaved) {
  openModal({ title: `Edit ${t.fileNo}` }, (close) => {
    const rent = Input({ id: 'rent', type: 'number', min: '1', step: 'any', value: t.annualRentKobo ? String(t.annualRentKobo / 100) : '' });
    const use = Select({ id: 'use', value: t.landUse }, LAND_USES);
    const owner = Input({ id: 'owner', value: t.ownerName });
    const phone = Input({ id: 'phone', inputmode: 'tel', value: t.phone ?? '', placeholder: '08031234567' });
    const status = Select({ id: 'status', value: t.status === 'NEEDS_REVIEW' ? '' : t.status }, [
      ...(t.status === 'NEEDS_REVIEW' ? [['', 'Activate when rent is set']] : []), ['ACTIVE', 'Active (billed)'], ['INACTIVE', 'Inactive'], ['REVOKED', 'Revoked']]);
    const notice = Notice();
    const save = Button({ type: 'submit' }, 'Save');
    const submit = (e) => {
      e.preventDefault();
      const body = {};
      if (rent.value && Number(rent.value) * 100 !== t.annualRentKobo) body.annualRentNaira = Number(rent.value);
      if (owner.value.trim() && owner.value !== t.ownerName) body.ownerName = owner.value.trim();
      if (phone.value !== (t.phone ?? '')) body.phone = phone.value;
      if (use.value !== t.landUse) body.landUse = use.value;
      if (status.value && status.value !== t.status) body.status = status.value;
      run(save, async () => { await api(`/titles/${t.id}`, { method: 'PATCH', staff: true, json: body }); close(); onSaved(); }, (err) => notice.error(err));
    };
    return h('form', { class: 'stack-sm', onsubmit: submit },
      t.reviewFlags.length > 0 && Alert('warn', 'Needs attention', t.reviewFlags.map((f) => flagText[f] ?? f).join(', ')),
      h('div', { class: 'grid sm-cols-2' },
        Field({ label: 'Annual rent (₦)', id: 'rent', hint: t.plotSizeSqm ? `Plot size ${t.plotSizeSqm} m²` : undefined }, rent),
        Field({ label: 'Land use', id: 'use' }, use)),
      Field({ label: 'Title holder', id: 'owner' }, owner),
      h('div', { class: 'grid sm-cols-2' },
        Field({ label: 'Phone', id: 'phone', hint: 'Used for bill and payment SMS.' }, phone),
        Field({ label: 'Status', id: 'status' }, status)),
      notice,
      h('div', { class: 'row end gap-2' }, Button({ variant: 'outline', onclick: close }, 'Cancel'), save));
  });
}

export default function Titles({ query }) {
  const f = { q: '', status: query.get('status') ?? '', page: 1 };
  const list = h('div');

  const reload = () => loadInto(list, () => api('/titles', { staff: true, query: { q: f.q, status: f.status, page: f.page, limit: 25 } }), (d) => h('div', null,
    Table(['File no.', 'Holder', 'LGA', 'Land use', { t: 'Rent', right: true }, 'Status', { t: 'Actions', sr: true }],
      d.items.map((t) => [
        { v: t.fileNo, class: 'medium' }, t.ownerName || h('span', { class: 'muted' }, 'Not recorded'), t.lga, { v: t.landUse.toLowerCase(), class: 'cap' },
        { v: t.annualRentKobo ? [naira(t.annualRentKobo), t.rentSource === 'CALCULATED' && h('span', { class: 'xs muted', style: { marginLeft: '.25rem' }, title: 'Calculated from the rate card' }, 'calc.')] : h('span', { class: 'muted' }, 'None'), right: true },
        h('div', { class: 'row wrap gap-1' }, Badge(statusTone[t.status], sentence(t.status)), t.reviewFlags.filter((x) => x !== 'REVOKED').slice(0, 2).map((x) => Badge('', flagText[x] ?? x))),
        { v: Button({ variant: 'outline', size: 'sm', onclick: () => editTitle(t, reload) }, 'Edit'), right: true }])),
    d.items.length === 0 && Empty('No titles match.'),
    Pager({ page: f.page, limit: d.limit, total: d.total, onPage: (p) => { f.page = p; reload(); } })));

  const search = Input({ 'aria-label': 'Search by file number or holder', placeholder: 'Search file no. or holder', class: 'w-64', oninput: debounce(() => { f.q = search.value; f.page = 1; reload(); }, 300) });
  const status = Select({ 'aria-label': 'Status', class: 'w-44', value: f.status, onchange: (e) => {
    f.status = e.target.value; f.page = 1;
    history.replaceState(history.state, '', f.status ? `/staff/titles?status=${f.status}` : '/staff/titles'); // keep the filter in the address without re-rendering
    reload();
  } }, [['', 'All statuses'], ['NEEDS_REVIEW', 'Needs review'], ['ACTIVE', 'Active'], ['REVOKED', 'Revoked'], ['INACTIVE', 'Inactive']]);

  reload();
  return h('div', { class: 'stack' }, PageHead('Titles', 'Titles held back for review are not billed until they have a rent.', search, status), Card('', list));
}
