import { h, mount } from '../dom.js';
import { api, ApiError } from '../api.js';
import { date, naira } from '../format.js';
import { getStates } from '../scope.js';
import { Alert, Badge, Button, Card, Field, Input, Notice, Select, Spinner, run } from '../ui.js';

const tone = { PAID: 'green', UNPAID: '', OVERDUE: 'amber' };
const label = { PAID: 'Paid', UNPAID: 'Due', OVERDUE: 'Overdue' };

/** Paystack: redirect. Remita: its checkout wants the fields POSTed, so build a form and submit it. */
export function goToProvider(r) {
  if (r.post) {
    const form = Object.assign(document.createElement('form'), { method: 'POST', action: r.post.url });
    for (const [k, v] of Object.entries(r.post.fields)) form.appendChild(Object.assign(document.createElement('input'), { type: 'hidden', name: k, value: v }));
    document.body.appendChild(form);
    form.submit();
  } else if (r.authorizationUrl) window.location.href = r.authorizationUrl;
}

const line = (k, v, strong) => h('div', { class: `kv${strong ? ' strong' : ''}` }, h('dt', null, k), h('dd', { class: 'nums' }, v));

function billCard(bill, state) {
  const paid = bill.status === 'PAID';
  const email = Input({ type: 'email', placeholder: 'you@example.com', autocomplete: 'email' });
  const notice = Notice();
  const pay = Button({ size: 'lg', block: true, onclick: () => run(pay, async () => {
    notice.clear();
    goToProvider(await api('/payments/initialize', { query: { state }, json: { billId: bill.id, email: email.value || undefined } }));
  }, (e) => notice.error(e)) }, `Pay ${naira(bill.payableKobo)}`);

  return Card('pad',
    h('div', { class: 'row between' }, h('h3', null, `${bill.year} ground rent`), Badge(tone[bill.status], label[bill.status])),
    h('p', { class: 'mt-1 small muted' }, `Due ${date(bill.dueDate)}`),
    h('dl', { class: 'mt-3 divide', style: { borderTop: '1px solid var(--line)' } },
      line('Annual rent', naira(bill.baseKobo, { decimals: true })),
      bill.penaltyKobo > 0 && line('Late payment penalty', naira(bill.penaltyKobo, { decimals: true })),
      !paid && bill.feeKobo > 0 && line('Convenience fee', naira(bill.feeKobo, { decimals: true })),
      line(paid ? 'Total paid' : 'Total to pay', naira(paid ? bill.totalKobo : bill.payableKobo, { decimals: true }), true)),
    !paid && h('div', { class: 'stack-sm mt-4' },
      Field({ label: 'Email (optional)', hint: 'Used by the payment provider to send its own confirmation.' }, email),
      notice, pay,
      h('p', { class: 'center xs muted' }, 'You will be taken to our payment partner to complete payment securely.')));
}

export default function Pay({ query, navigate }) {
  const searched = { state: query.get('state') ?? '', file: query.get('file_no') ?? '' };
  const ready = searched.state.length > 0 && searched.file.length >= 3;

  const stateSelect = Select({ id: 'state', required: true, value: searched.state }, [['', 'Loading…']]);
  const file = Input({ id: 'file', required: true, minlength: 3, placeholder: 'e.g. BN/MK/0012/2004', autocomplete: 'off', value: searched.file });
  const results = h('div', { class: 'stack mt-6', 'aria-live': 'polite' });
  let stateName = searched.state;

  const fillStates = getStates().then((all) => {
    const live = all.filter((s) => s.isActive);
    stateSelect.replaceChildren(h('option', { value: '', disabled: true }, live.length ? 'Choose state' : 'No state is live yet'), ...live.map((s) => h('option', { value: s.code }, s.name)));
    stateSelect.value = searched.state;
    stateName = live.find((s) => s.code === searched.state)?.name ?? searched.state;
  }).catch(() => {});

  async function lookup() {
    mount(results, Spinner('Looking up your title'));
    let title;
    try {
      title = await api('/titles/search', { query: { state: searched.state, file_no: searched.file } });
    } catch (e) {
      await fillStates;
      return mount(results, e instanceof ApiError && e.status === 404
        ? Alert('warn', 'We could not find that title', `Check the file number against your title document, and that you chose the right state (${stateName}). Spaces and dashes do not matter.`)
        : Alert('error', null, e.message));
    }
    const titleCard = Card('pad', h('p', { class: 'small muted' }, 'Title found'), h('p', { class: 'bold', style: { fontSize: '1.25rem' } }, title.fileNo),
      h('dl', { class: 'grid cols-3 keep small mt-3' },
        h('div', null, h('dt', { class: 'muted' }, 'Holder'), h('dd', { class: 'medium' }, title.ownerName)),
        h('div', null, h('dt', { class: 'muted' }, 'LGA'), h('dd', { class: 'medium' }, title.lga)),
        h('div', null, h('dt', { class: 'muted' }, 'Land use'), h('dd', { class: 'medium cap' }, title.landUse.toLowerCase()))));
    mount(results, titleCard, Spinner('Loading bills'));
    try {
      const { bills } = await api(`/bills/${encodeURIComponent(searched.file)}`, { query: { state: searched.state } });
      mount(results, titleCard, bills.length === 0 ? Alert('info', null, 'No bills have been issued for this title yet.') : bills.map((b) => billCard(b, searched.state)));
    } catch (e) { mount(results, titleCard, Alert('error', null, e.message)); }
  }
  if (ready) lookup();

  const submit = (e) => { e.preventDefault(); navigate(`/pay?state=${encodeURIComponent(stateSelect.value)}&file_no=${encodeURIComponent(file.value.trim())}`); };

  return h('div', { class: 'narrow w-2xl' },
    h('h1', null, 'Pay your land rent'),
    h('p', { class: 'mt-1 muted' }, 'Find your title, check what you owe and pay online.'),
    Card('pad mt-6', h('form', { class: 'pay-form', onsubmit: submit },
      Field({ label: 'State', id: 'state' }, stateSelect),
      Field({ label: 'File number', id: 'file' }, file),
      Button({ type: 'submit' }, 'Search'))),
    results);
}
