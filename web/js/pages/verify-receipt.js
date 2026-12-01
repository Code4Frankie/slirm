import { h, mount } from '../dom.js';
import { icon } from '../icons.js';
import { api, ApiError, publicFileUrl } from '../api.js';
import { dateTime, naira } from '../format.js';
import { Alert, Button, Card, Field, Input, Spinner } from '../ui.js';

const row = (k, v) => h('div', { class: 'row between items-start gap-4', style: { borderBottom: '1px solid var(--line)', padding: '.75rem 0' } }, h('dt', { class: 'muted' }, k), h('dd', { class: 'semi right' }, v));

export default function VerifyReceipt({ params, navigate }) {
  const { receiptNo } = params;
  const root = h('div', { class: 'narrow w-lg', style: { paddingTop: '3rem' } });

  if (!receiptNo) {
    const input = Input({ id: 'rn', placeholder: 'SLR-BN-2026-A1B2C3D4', required: true });
    mount(root, Card('pad-lg',
      h('h1', { style: { fontSize: '1.5rem' } }, 'Verify a receipt'),
      h('p', { class: 'mt-1 small muted' }, 'Scan the QR code on a receipt, or enter the receipt number printed on it.'),
      h('form', { class: 'stack-sm mt-4', onsubmit: (e) => { e.preventDefault(); navigate(`/r/${encodeURIComponent(input.value.trim().toUpperCase())}`); } },
        Field({ label: 'Receipt number', id: 'rn' }, input), Button({ type: 'submit', block: true }, 'Verify'))));
    return root;
  }

  mount(root, Spinner('Checking receipt'));
  api(`/receipts/verify/${encodeURIComponent(receiptNo)}`).then((v) => mount(root, Card('pad-lg',
    h('div', { class: 'center' }, icon('badgeCheck', 'icon-xxl green'), h('h1', { class: 'mt-3', style: { fontSize: '1.5rem' } }, 'Receipt verified'), h('p', { class: 'mt-1 small muted' }, 'This receipt was issued by SLIRMS.')),
    h('dl', { class: 'mt-5', style: { border: '1px solid var(--line)', borderRadius: '8px', padding: '0 1rem' } },
      row('Receipt no.', v.receiptNo), row('Issued by', v.state), row('File number', v.fileNo), row('Year', String(v.year)),
      row('Rent and penalty paid', naira(v.amountKobo, { decimals: true })), row('Issued', dateTime(v.issuedAt))),
    h('p', { class: 'mt-3 center xs muted' }, 'Owner details are not shown on public receipts.'),
    h('a', { href: publicFileUrl(v.pdfPath), target: '_blank', rel: 'noopener noreferrer', class: 'btn btn-outline btn-block mt-4' }, 'Download PDF receipt'))))
    .catch((e) => mount(root, e instanceof ApiError && e.status === 404
      ? Card('pad-lg center', icon('searchX', 'icon-xl red'), h('h1', { class: 'mt-3', style: { fontSize: '1.5rem' } }, 'Receipt not found'),
        h('p', { class: 'mt-1 small muted' }, 'No receipt matches ', h('span', { class: 'semi' }, receiptNo), '. Check the number, or treat the document with caution.'))
      : Card('pad-lg center red', e.message)));
  return root;
}
