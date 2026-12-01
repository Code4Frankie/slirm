import { h, mount } from '../dom.js';
import { icon } from '../icons.js';
import { api, publicFileUrl } from '../api.js';
import { naira } from '../format.js';
import { Alert, Button, Card, LinkButton, Spinner } from '../ui.js';

// The payment provider sends the payer back here. The webhook may land a moment later, so we poll until the receipt exists.
export default function PaymentCallback({ query, onCleanup, alive }) {
  const reference = query.get('reference') ?? query.get('trxref') ?? query.get('orderID');
  const box = Card('pad-xl center');
  const wrap = h('div', { class: 'narrow w-xl', style: { paddingTop: '3.5rem' } }, box);
  if (!reference) {
    mount(box, Alert('error', 'No payment reference', 'This page needs a payment reference. If you paid, check your SMS or email for the receipt.'));
    return wrap;
  }

  const startedAt = Date.now();
  let timer;
  onCleanup(() => clearTimeout(timer));

  const view = (s) => {
    if (s.receiptNo) return [
      icon('checkCircle', 'icon-xl green'), h('h1', { class: 'mt-4', style: { fontSize: '1.5rem' } }, 'Payment received'),
      h('p', { class: 'mt-1 muted' }, `${naira(s.amountKobo, { decimals: true })} paid. Thank you.`),
      h('p', { class: 'mt-4 small muted' }, 'Receipt number'), h('p', { class: 'bold', style: { fontFamily: 'var(--font-display)', fontSize: '1.125rem' } }, s.receiptNo),
      h('div', { class: 'row wrap mt-6', style: { justifyContent: 'center' } },
        h('a', { href: publicFileUrl(s.pdfPath), target: '_blank', rel: 'noopener noreferrer', class: 'btn btn-primary' }, 'Download receipt (PDF)'),
        LinkButton({ href: `/r/${encodeURIComponent(s.receiptNo)}`, variant: 'outline' }, 'View verification page'))];
    if (s.status === 'SUCCESS') return [Spinner('Preparing your receipt'), h('p', { class: 'small muted' }, 'Payment confirmed. Your receipt will appear in a moment.')];
    if (s.status === 'PENDING') return [
      icon('clock', 'icon-xl amber'), h('h1', { class: 'mt-4', style: { fontSize: '1.5rem' } }, 'Confirming your payment'),
      h('p', { class: 'mt-1 muted' }, 'This usually takes a few seconds. Please keep this page open.'),
      Date.now() - startedAt > 45_000 && h('div', { class: 'mt-4' }, Alert('warn', null, 'This is taking longer than usual. If your account was debited, do not pay again: your receipt will be sent by SMS once confirmed.'))];
    return [
      icon('xCircle', 'icon-xl red'), h('h1', { class: 'mt-4', style: { fontSize: '1.5rem' } }, 'Payment was not completed'),
      h('p', { class: 'mt-1 muted' }, s.status === 'MISMATCH' ? 'The amount received did not match the bill, so it was held for review.' : 'No money was taken for this attempt.'),
      LinkButton({ href: '/pay', class: 'mt-6' }, 'Try again')];
  };

  async function poll() {
    try {
      const s = await api(`/payments/status/${encodeURIComponent(reference)}`);
      if (!alive()) return;
      mount(box, view(s));
      if (!s.receiptNo && !['FAILED', 'MISMATCH'].includes(s.status)) timer = setTimeout(poll, 2500);
    } catch (e) { if (alive()) mount(box, Alert('error', null, e.message)); }
  }
  mount(box, Spinner('Checking your payment'));
  poll();
  return wrap;
}
