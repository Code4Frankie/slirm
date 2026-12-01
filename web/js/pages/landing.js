import { h } from '../dom.js';
import { icon } from '../icons.js';
import { getStates } from '../scope.js';
import { Button, Card, Field, Input, LinkButton, Select } from '../ui.js';

const what = [
  { icon: 'banknote', title: 'Bills land rent', text: 'Every title in the state registry gets a clear annual bill, with late penalties worked out automatically.' },
  { icon: 'shieldCheck', title: 'Collects it directly', text: 'Citizens pay online and the rent goes straight to the state’s account. Each payment gets a receipt with a QR code.' },
  { icon: 'barChart', title: 'Shows the whole picture', text: 'Revenue officials see what is expected, what is collected and who is behind, by LGA, as it happens.' },
];
const steps = [
  { n: 1, title: 'Find your title', text: 'Enter your state and the file number on your title document.' },
  { n: 2, title: 'Check your bill', text: 'See the rent, any late penalty and the total before you pay.' },
  { n: 3, title: 'Pay and get a receipt', text: 'Pay by card or transfer. Your receipt arrives instantly and anyone can verify it.' },
];
const gov = [
  { icon: 'link', text: 'Works with your existing land information system. Titles are imported from your GIS; nothing is re-typed.' },
  { icon: 'fileSearch', text: 'Adds billing and collection only. SLIRMS does not issue, change or process titles.' },
  { icon: 'qrCode', text: 'Every receipt carries a QR code, so payments can be checked by anyone, anywhere.' },
];

export default function Landing({ navigate }) {
  const stateSelect = Select({ id: 'state', required: true, value: '' }, [['', 'Loading…']]);
  stateSelect.options[0].disabled = true;
  const file = Input({ id: 'file', placeholder: 'File number', required: true, minlength: 3, autocomplete: 'off' });
  const demo = h('p', { class: 'mt-8 small muted' });

  getStates().then((all) => {
    const live = all.filter((s) => s.isActive);
    stateSelect.replaceChildren(h('option', { value: '', disabled: true }, live.length ? 'Choose your state' : 'No state is live yet'), ...live.map((s) => h('option', { value: s.code }, s.name)));
    stateSelect.value = '';
    if (live.length) demo.replaceChildren(`Demonstration data is available for: ${live.map((s) => s.name).join(', ')}. Staff can `,
      h('a', { href: '/staff', class: 'medium', style: { color: 'var(--brand-700)', textUnderlineOffset: '2px' } }, 'sign in'), ' to see the revenue dashboard.');
  }).catch(() => stateSelect.replaceChildren(h('option', { value: '', disabled: true }, 'Could not load states')));

  const submit = (e) => {
    e.preventDefault();
    const code = stateSelect.value || stateSelect.options[1]?.value || '';
    navigate(`/pay?state=${encodeURIComponent(code)}&file_no=${encodeURIComponent(file.value.trim())}`);
  };

  return h('div', null,
    h('section', { class: 'hero' }, h('div', { class: 'container' },
      h('div', null,
        h('p', { class: 'eyebrow' }, 'State Land Information & Revenue Management System'),
        h('h1', null, 'Land rent, collected openly and paid easily.'),
        h('p', { class: 'lead' }, 'SLIRMS sits on top of a state’s land records to bill ground rent, collect payments directly into the state’s account, and give revenue officials a live view of what has come in.'),
        h('div', { class: 'row wrap mt-6' },
          LinkButton({ href: '/pay', variant: 'white' }, 'Pay your land rent', icon('arrowRight')),
          h('a', { href: '#about', class: 'btn btn-ghost-light' }, 'How it works'))),
      Card('pad-lg',
        h('h2', null, 'Check and pay your bill'),
        h('form', { class: 'stack-sm mt-4', onsubmit: submit },
          Field({ label: 'State', id: 'state' }, stateSelect),
          Field({ label: 'File number', id: 'file', hint: 'As written on your title document, for example BN/MK/0012/2004' }, file),
          Button({ type: 'submit', block: true }, 'Find my bill')),
        h('p', { class: 'mt-4 small muted' }, 'Have a receipt? ', h('a', { href: '/verify', class: 'medium', style: { color: 'var(--brand-700)', textDecoration: 'underline', textUnderlineOffset: '2px' } }, 'Verify it here'), '.')))),

    h('section', { id: 'about', class: 'container section' },
      h('h2', { class: 'big' }, 'What is SLIRMS?'),
      h('p', { class: 'mt-2 muted', style: { maxWidth: '42rem' } }, 'A revenue platform for state land administration. It handles the money side of land: billing, payment and reporting.'),
      h('div', { class: 'grid md-cols-3 mt-8' }, what.map((w) => Card('pad', h('span', { class: 'iconbox' }, icon(w.icon, 'icon icon-lg')), h('h3', { class: 'mt-3' }, w.title), h('p', { class: 'mt-1 small muted' }, w.text))))),

    h('section', { class: 'band' }, h('div', { class: 'container section' },
      h('h2', { class: 'big' }, 'Paying takes three steps'),
      h('ol', { class: 'grid md-cols-3 mt-8', style: { gap: '1.5rem' } }, steps.map((s) => h('li', { class: 'row items-start gap-4' }, h('span', { class: 'stepnum' }, s.n), h('div', null, h('h3', { style: { fontSize: '1rem' } }, s.title), h('p', { class: 'mt-1 small muted' }, s.text))))))),

    h('section', { class: 'container section' },
      h('h2', { class: 'big' }, 'For state governments'),
      h('ul', { class: 'grid md-cols-3 mt-6' }, gov.map((g) => h('li', { class: 'card pad row items-start' }, icon(g.icon, 'icon icon-lg green'), h('p', { class: 'small' }, g.text)))),
      demo));
}
