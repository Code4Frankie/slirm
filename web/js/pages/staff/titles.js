import { h } from '../../dom.js';
import { api } from '../../api.js';
import { naira, sentence } from '../../format.js';
import { getLgas } from '../../scope.js';
import { icon } from '../../icons.js';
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

/** Add one title by hand: for a title that is not in the GIS or a file. Calls onSaved(createdTitle). */
function addTitle(scope, onSaved) {
  const { current, user } = scope;
  const ownLga = user?.role === 'OFFICER' ? user.lgaId : null; // officers can only add titles in their own LGA
  openModal({ title: 'Add a title' }, (close) => {
    const fileNo = Input({ id: 'nf', required: true, minlength: 3, maxlength: 60, placeholder: 'e.g. BN/MK/0012/2004', autocomplete: 'off' });
    const owner = Input({ id: 'no', maxlength: 120, autocomplete: 'off' });
    const phone = Input({ id: 'np', inputmode: 'tel', placeholder: '08031234567' });
    const lga = Select({ id: 'nl', required: true, value: '', disabled: !!ownLga }, [['', 'Loading…']]);
    const use = Select({ id: 'nu', required: true, value: '' }, [['', 'Loading…']]);
    const plot = Input({ id: 'ns', type: 'number', min: '0', step: 'any', inputmode: 'decimal', placeholder: 'e.g. 600' });
    const rent = Input({ id: 'nr', type: 'number', min: '0', step: 'any', inputmode: 'decimal', placeholder: 'Leave empty to calculate' });
    const notice = Notice();
    const save = Button({ type: 'submit' }, 'Add title');

    getLgas(current.code).then((l) => {
      lga.replaceChildren(h('option', { value: '' }, 'Choose LGA'), ...l.map((x) => h('option', { value: x.id }, x.name)));
      lga.value = ownLga ?? '';
    }).catch((e) => notice.error(e));
    api('/settings/state', { staff: true }).then((st) => {
      use.replaceChildren(h('option', { value: '' }, 'Choose land use'), ...st.landUses.map((u) => h('option', { value: u }, sentence(u))));
      use.value = '';
    }).catch((e) => notice.error(e));

    const submit = (e) => {
      e.preventDefault();
      const body = { fileNo: fileNo.value.trim(), ownerName: owner.value.trim(), phone: phone.value.trim(), lgaId: lga.value, landUse: use.value };
      if (plot.value) body.plotSizeSqm = Number(plot.value);
      if (rent.value) body.annualRentNaira = Number(rent.value);
      run(save, async () => { const created = await api('/titles', { staff: true, json: body }); close(); onSaved(created); }, (err) => notice.error(err));
    };
    return h('form', { class: 'stack-sm', onsubmit: submit },
      Field({ label: 'File number', id: 'nf', hint: 'As written on the title document.' }, fileNo),
      Field({ label: 'Title holder', id: 'no' }, owner),
      h('div', { class: 'grid sm-cols-2' },
        Field({ label: 'Phone', id: 'np', hint: 'For bill and payment SMS.' }, phone),
        Field({ label: 'LGA', id: 'nl' }, lga)),
      h('div', { class: 'grid sm-cols-2' },
        Field({ label: 'Land use', id: 'nu' }, use),
        Field({ label: 'Plot size (m²)', id: 'ns', hint: 'Needed to calculate the rent.' }, plot)),
      Field({ label: 'Annual rent (₦)', id: 'nr', hint: 'Leave empty to work it out from the rate card. Without a rent the title is held for review and not billed.' }, rent),
      notice,
      h('div', { class: 'row end gap-2' }, Button({ variant: 'outline', onclick: close }, 'Cancel'), save));
  });
}

export default function Titles({ query, scope }) {
  const f = { q: '', status: query.get('status') ?? '', page: 1 };
  const list = h('div');
  const flash = Notice(); // result of adding a title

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

  const onAdded = (t) => {
    if (t.status === 'NEEDS_REVIEW') flash.warn(`Added ${t.fileNo}, but it is held for review (${t.reviewFlags.map((x) => flagText[x] ?? x).join(', ') || 'no rent'}). Press Edit to set a rent so it can be billed.`);
    else flash.success(`Added ${t.fileNo} with an annual rent of ${naira(t.annualRentKobo)}.${t.billCreated ? ` This year’s bill was created, so the owner can now find it on the public site and pay online.` : ''}`);
    f.q = t.fileNo; f.page = 1; search.value = t.fileNo; // show the new title straight away
    reload();
  };
  const add = Button({ onclick: () => addTitle(scope, onAdded) }, icon('plus'), 'Add title');

  reload();
  return h('div', { class: 'stack' }, PageHead('Titles', 'Titles held back for review are not billed until they have a rent.', search, status, add), flash, Card('', list));
}
