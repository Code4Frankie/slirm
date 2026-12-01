import { h, mount } from '../../dom.js';
import { icon } from '../../icons.js';
import { api } from '../../api.js';
import { naira } from '../../format.js';
import { invalidateStates, getLgas } from '../../scope.js';
import { Alert, Badge, Button, Card, Field, Input, Notice, Select, Spinner, Table, run } from '../../ui.js';

const LAND_USES = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'AGRICULTURAL', 'INSTITUTIONAL'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Onboarding a state: switch it on for citizens and set the due date, penalty and fee. Platform admin only. */
function stateSettings({ isSuper }) {
  const box = h('div');
  const draw = (cfg) => {
    const f = { ...cfg };
    const notice = Notice();
    const live = h('span');
    const setLive = () => live.replaceChildren(h('b', null, 'Live for citizens. '), f.isActive ? 'This state appears on the public site and owners can look up bills and pay.' : 'Not live: this state is hidden from the public site. Complete the payment settings and load titles first.');
    setLive();
    const num = (id, key, props = {}) => Input({ id, type: 'number', disabled: !isSuper, value: f[key], ...props, oninput: (e) => { f[key] = Number(e.target.value); notice.clear(); } });
    const uses = Input({ id: 'su', disabled: !isSuper, value: cfg.landUses.join(', '), oninput: () => notice.clear() });
    const feeLabel = h('label', { for: 'sv' }, f.feeKind === 'FLAT' ? 'Fee amount (₦)' : 'Fee (%)');
    const feeKind = Select({ id: 'sk', disabled: !isSuper, value: f.feeKind, onchange: (e) => { f.feeKind = e.target.value; feeLabel.textContent = f.feeKind === 'FLAT' ? 'Fee amount (₦)' : 'Fee (%)'; } }, [['FLAT', 'A fixed amount per payment (₦)'], ['PERCENT', 'A percentage of rent and penalty']]);
    const save = Button({ onclick: () => run(save, async () => {
      await api('/settings/state', { method: 'PUT', staff: true, json: { displayName: f.displayName, isActive: f.isActive, penaltyRatePercent: f.penaltyRatePercent, dueMonth: f.dueMonth, dueDay: f.dueDay, feeKind: f.feeKind, feeValue: f.feeValue, landUses: uses.value.split(',').map((x) => x.trim()).filter(Boolean) } });
      invalidateStates(); notice.success('State settings saved.');
    }, (e) => notice.error(e)) }, 'Save state settings');
    mount(box, h('div', { class: 'stack-sm mt-4' },
      h('label', { class: 'check boxed' }, h('input', { type: 'checkbox', disabled: !isSuper, checked: f.isActive, onchange: (e) => { f.isActive = e.target.checked; setLive(); notice.clear(); } }), live),
      h('div', { class: 'grid sm-cols-2' },
        Field({ label: 'Name shown to citizens', id: 'sn' }, Input({ id: 'sn', disabled: !isSuper, value: f.displayName, oninput: (e) => { f.displayName = e.target.value; } })),
        Field({ label: 'Late penalty (% of rent per month)', id: 'sp', hint: 'Simple, not compounded. Counts each month or part-month after the due date.' }, num('sp', 'penaltyRatePercent', { min: '0', max: '100', step: 'any' })),
        Field({ label: 'Due date: month', id: 'sm' }, Select({ id: 'sm', disabled: !isSuper, value: String(f.dueMonth), onchange: (e) => { f.dueMonth = Number(e.target.value); } }, MONTH_NAMES.map((m, i) => [String(i + 1), m]))),
        Field({ label: 'Due date: day', id: 'sd', hint: 'The end of this day, Lagos time. A day past the end of the month uses the last day.' }, num('sd', 'dueDay', { min: '1', max: '31' })),
        Field({ label: 'Convenience fee', id: 'sk' }, feeKind),
        h('div', { class: 'field' }, feeLabel, num('sv', 'feeValue', { min: '0', step: 'any' }))),
      Field({ label: 'Land uses', id: 'su', hint: 'Comma-separated. Titles must use one of these.' }, uses),
      notice, isSuper && h('div', { class: 'row end' }, save)));
  };
  mount(box, Spinner());
  api('/settings/state', { staff: true }).then(draw).catch((e) => mount(box, Alert('error', null, e.message)));
  return Card('pad', h('h2', null, 'State settings'),
    h('p', { class: 'small muted' }, `Whether citizens can find and pay in this state, and the billing rules.${isSuper ? '' : ' Only the platform administrator can change these.'} Changes apply to bills and payments from now on; bills already issued keep their due date and amount.`), box);
}

/** Creating a year's bills: preview what will happen, then do it. Safe to repeat. */
function billingCard() {
  const thisYear = new Date().getFullYear();
  let year = thisYear;
  const preview = h('div', { class: 'small' });
  const notice = Notice();
  const notify = h('input', { type: 'checkbox' });
  let current = null;
  const gen = Button({ disabled: true, onclick: () => confirm(`Create ${current.toCreate.toLocaleString()} bills for ${year}${notify.checked ? ' and text the owners' : ''}?`) && run(gen, async () => {
    const r = await api('/billing/generate', { method: 'POST', staff: true, json: { year, notify: notify.checked } });
    notice.success(`${r.created.toLocaleString()} bill${r.created === 1 ? '' : 's'} created for ${year}.${r.notifying ? ' Owners are being texted in the background.' : ''}`);
    load(false);
  }, (e) => notice.error(e)) }, 'Generate bills');

  async function load(clear = true) {
    if (clear) notice.clear();
    mount(preview, Spinner());
    try {
      const p = (current = await api('/billing/preview', { staff: true, query: { year } }));
      mount(preview, h('b', null, p.toCreate.toLocaleString()), ' to create ', h('span', { class: 'muted' }, `(${p.alreadyBilled.toLocaleString()} already billed${p.needsReview > 0 ? `, ${p.needsReview.toLocaleString()} titles held for review are not billed` : ''})`));
      gen.disabled = p.toCreate === 0;
    } catch (e) { mount(preview, Alert('error', null, e.message)); gen.disabled = true; }
  }
  load();
  return Card('pad', h('h2', null, 'Bills'),
    h('p', { class: 'small muted' }, 'Bills are created automatically on 1 January. Use this to create them now, for example when a state goes live part-way through the year, or after loading more titles. Titles that already have a bill are never billed twice.'),
    h('div', { class: 'row wrap items-end gap-4 mt-4' }, Field({ label: 'Year', id: 'by' }, Select({ id: 'by', class: 'w-32', value: String(year), onchange: (e) => { year = Number(e.target.value); load(); } }, [thisYear - 1, thisYear, thisYear + 1].map(String))), preview),
    h('label', { class: 'check mt-3' }, notify, 'Also text each owner their new bill (only owners with a phone number on file)'),
    h('div', { class: 'mt-3' }, notice), h('div', { class: 'row end mt-4' }, gen));
}

/** Where the state's money lands. Editable by the platform's super admin only; everyone else sees it read-only. */
function paymentSettings({ isSuper }) {
  const box = h('div');
  const draw = (d) => {
    const notice = Notice();
    const provider = Select({ id: 'pp', disabled: !isSuper, value: d.paymentProvider }, [['paystack', 'Paystack (cards and transfers)'], ['remita', 'Remita (RRR, government collections)']]);
    const providerHint = h('div');
    const subField = h('div');
    const account = Input({ id: 'ta', inputmode: 'numeric', maxlength: 10, disabled: !isSuper, placeholder: d.tsaAccountMasked ?? '', oninput: (e) => { e.target.value = e.target.value.replace(/\D/g, ''); notice.clear(); } });
    const bank = Input({ id: 'tb', disabled: !isSuper, value: d.tsaBank ?? '' });
    const code = Input({ id: 'tc', inputmode: 'numeric', maxlength: 6, disabled: !isSuper, value: d.tsaBankCode ?? '', oninput: (e) => { e.target.value = e.target.value.replace(/\D/g, ''); } });
    const sub = Input({ id: 'ps', disabled: !isSuper, placeholder: 'ACCT_...' });
    const hint = () => {
      const p = provider.value;
      providerHint.replaceChildren(p === 'remita' && !d.available.remita ? h('p', { class: 'hint' }, 'Remita credentials are not set on the server yet.') : p === 'paystack' && !d.available.paystack ? h('p', { class: 'hint' }, 'Paystack credentials are not set on the server yet.') : '');
      subField.replaceChildren(p === 'paystack' ? Field({ label: 'Paystack subaccount code', id: 'ps', hint: d.paystackSubaccountSet ? 'A subaccount is set. Leave blank to keep it.' : 'Not set: payments settle to the platform account (fine for a demo).' }, sub) : '');
      subField.hidden = p !== 'paystack';
    };
    provider.addEventListener('change', () => { hint(); notice.clear(); });
    hint();
    const save = Button({ onclick: () => run(save, async () => {
      await api('/settings/payment', { method: 'PUT', staff: true, json: { paymentProvider: provider.value, tsaBank: bank.value || undefined, tsaBankCode: code.value || undefined, tsaAccount: account.value || undefined, paystackSubaccountCode: sub.value || undefined } });
      notice.success('Payment settings saved.'); load();
    }, (e) => notice.error(e)) }, 'Save payment settings');
    mount(box, h('div', { class: 'stack-sm mt-4' },
      h('div', { class: 'grid sm-cols-2' },
        h('div', null, Field({ label: 'Payment provider', id: 'pp' }, provider), providerHint),
        Field({ label: 'TSA account number', id: 'ta', hint: d.tsaAccountMasked ? `On file: ${d.tsaAccountMasked}. Leave blank to keep it.` : '10 digits' }, account),
        Field({ label: 'Bank name', id: 'tb' }, bank),
        Field({ label: 'Bank code', id: 'tc', hint: 'CBN bank code, for example 058.' }, code), subField),
      h('div', { class: 'row gap-2 small' }, h('span', { class: 'muted' }, 'Available on this server:'), Badge(d.available.paystack ? 'green' : '', 'Paystack'), Badge(d.available.remita ? 'green' : '', 'Remita')),
      notice, isSuper && h('div', { class: 'row end' }, save)));
  };
  const load = () => api('/settings/payment', { staff: true }).then(draw).catch((e) => mount(box, Alert('error', null, e.message)));
  mount(box, Spinner()); load();
  return Card('pad', h('h2', null, 'Payment settings'),
    h('p', { class: 'small muted' }, `How this state collects, and the Treasury Single Account (TSA) that receives the rent.${isSuper ? '' : ' Only the platform administrator can change these.'}`), box);
}

/** The rate card: used when titles have no rent amount. */
function rateCard({ current, user }) {
  const canEdit = user?.role !== 'OFFICER';
  let rows = [];
  let lgas = [];
  const box = h('div'); const exampleBox = h('div'); const notice = Notice();
  const showExample = () => {
    const ex = rows.find((r) => r.landUse === 'RESIDENTIAL' && !r.lgaId);
    mount(exampleBox, ex ? Alert('info', null, `Example: a 600 m² residential plot is charged ${naira(Math.max(Number(ex.minimumNaira) || 0, 600 * (Number(ex.ratePerSqmNaira) || 0)) * 100)} a year.`) : '');
  };
  const edit = (i, patch) => { notice.clear(); rows[i] = { ...rows[i], ...patch }; showExample(); };
  const draw = () => {
    mount(box, Table(['Land use', 'Applies to', 'Rate per m² (₦)', 'Minimum (₦)', { t: 'Remove', sr: true }], rows.map((r, i) => [
      Select({ 'aria-label': 'Land use', disabled: !canEdit, value: r.landUse, onchange: (e) => edit(i, { landUse: e.target.value }) }, LAND_USES),
      Select({ 'aria-label': 'Applies to', disabled: !canEdit, value: r.lgaId ?? '', onchange: (e) => edit(i, { lgaId: e.target.value || null }) }, [['', 'All LGAs'], ...lgas.map((l) => [l.id, `${l.name} only`])]),
      Input({ 'aria-label': 'Rate per square metre', type: 'number', min: '0', step: 'any', disabled: !canEdit, class: 'w-32 right', value: r.ratePerSqmNaira, oninput: (e) => edit(i, { ratePerSqmNaira: e.target.value }) }),
      Input({ 'aria-label': 'Minimum rent', type: 'number', min: '0', step: 'any', disabled: !canEdit, class: 'w-36 right', value: r.minimumNaira, oninput: (e) => edit(i, { minimumNaira: e.target.value }) }),
      canEdit && h('button', { 'aria-label': 'Remove rate', class: 'iconbtn red', style: { border: 0 }, onclick: () => { notice.clear(); rows.splice(i, 1); draw(); showExample(); } }, icon('trash')),
    ])),
    rows.length === 0 && h('p', { class: 'empty' }, 'No rates set. Titles without a rent amount will be held for review.'),
    canEdit && h('div', { class: 'pad' }, Button({ variant: 'outline', onclick: () => { rows.push({ landUse: 'RESIDENTIAL', lgaId: null, ratePerSqmNaira: '0', minimumNaira: '0' }); draw(); } }, icon('plus'), 'Add rate')));
  };
  const save = Button({ onclick: () => run(save, async () => {
    await api('/settings/rent-rates', { method: 'PUT', staff: true, json: { rates: rows.map((r) => ({ landUse: r.landUse, lgaId: r.lgaId || undefined, ratePerSqmNaira: Number(r.ratePerSqmNaira) || 0, minimumNaira: Number(r.minimumNaira) || 0 })) } });
    notice.success('Rates saved. They apply to future imports; existing titles keep their rent.');
  }, (e) => notice.error(e)) }, 'Save rates');

  mount(box, Spinner());
  Promise.all([api('/settings/rent-rates', { staff: true }), getLgas(current.code)]).then(([data, l]) => {
    lgas = l; rows = data.map((r) => ({ ...r, ratePerSqmNaira: String(r.ratePerSqmNaira), minimumNaira: String(r.minimumNaira) })); draw(); showExample();
  }).catch((e) => mount(box, h('div', { class: 'pad' }, Alert('error', null, e.message))));

  return h('div', { class: 'stack' },
    h('div', null, h('h2', { style: { fontSize: '1.25rem' } }, 'Ground rent rates'), h('p', { class: 'small muted' }, 'Used when titles have no rent amount. Rent is plot size times the rate, and never less than the minimum. An LGA rate overrides the state-wide rate.')),
    Card('', box), exampleBox, notice, canEdit && h('div', { class: 'row end' }, save));
}

export default function Settings({ scope }) {
  return h('div', { class: 'stack' },
    h('h1', { style: { fontSize: '1.5rem' } }, 'Settings'),
    stateSettings(scope), paymentSettings(scope), scope.user?.role !== 'OFFICER' && billingCard(), rateCard(scope));
}
