import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messages, parseChannels, parseWhatsappTemplates, payLink, reminderFor, templates, toTermiiNumber, whatsappBody } from './notifications.service';

test('Nigerian numbers are converted to the format Termii expects', () => {
  assert.equal(toTermiiNumber('08031234567'), '2348031234567');
  assert.equal(toTermiiNumber('234 803 123 4567'), '2348031234567');
  assert.equal(toTermiiNumber('+2348031234567'), '2348031234567');
  assert.equal(toTermiiNumber('12345'), null);
});

const link = payLink('https://slirms.example.org', 'BN', 'BN/MK/0012/2004');
test('pay link carries state and an encoded file number', () => {
  assert.equal(link, 'https://slirms.example.org/pay?state=BN&file_no=BN%2FMK%2F0012%2F2004');
});

test('messages are plain text with correct amounts and stay short', () => {
  const due = new Date('2026-03-31T23:59:59Z');
  const msgs = [
    templates.billGenerated({ fileNo: 'BN1042', year: 2026, amountKobo: 2_500_000, dueDate: due, link }),
    templates.reminder({ fileNo: 'BN1042', amountKobo: 2_500_000, dueDate: due, ratePercent: 10, link }),
    templates.overdue({ fileNo: 'BN1042', totalKobo: 4_500_000, link }),
    templates.paymentConfirmed({ fileNo: 'BN1042', year: 2026, paidKobo: 4_510_000, receiptNo: 'SLR-BN-2026-A1B2C3D4', verifyUrl: 'https://verify.example.org/r/SLR-BN-2026-A1B2C3D4' }),
  ];
  assert.match(msgs[0], /NGN 25,000, due 1 April 2026|NGN 25,000, due 31 March 2026/);
  assert.match(msgs[1], /10% monthly penalty/);
  assert.match(msgs[2], /NGN 45,000 including penalty/);
  assert.match(msgs[3], /NGN 45,100/);
  for (const m of msgs) {
    assert.ok(/^[\x20-\x7E]+$/.test(m), `non-GSM characters in: ${m}`);
    assert.ok(m.length <= 320, `too long (${m.length}): ${m}`); // at most two SMS pages
  }
});

test('reminders: none far ahead, one in the final 14 days, then one overdue notice per month, never when paid', () => {
  const due = new Date('2026-03-31T23:59:59Z');
  const bill = { id: 'b1', status: 'UNPAID', dueDate: due };
  assert.equal(reminderFor(bill, new Date('2026-01-15T07:00:00Z')), null);
  assert.deepEqual(reminderFor(bill, new Date('2026-03-20T07:00:00Z')), { kind: 'REMINDER', key: 'REMINDER:b1' });
  assert.deepEqual(reminderFor(bill, new Date('2026-03-31T07:00:00Z')), { kind: 'REMINDER', key: 'REMINDER:b1' });
  assert.deepEqual(reminderFor(bill, new Date('2026-04-02T07:00:00Z')), { kind: 'OVERDUE', key: 'OVERDUE:b1:2026-4' });
  assert.equal(reminderFor(bill, new Date('2026-04-02T07:00:00Z'))!.key, reminderFor(bill, new Date('2026-04-20T07:00:00Z'))!.key); // same month, same key
  assert.notEqual(reminderFor(bill, new Date('2026-05-02T07:00:00Z'))!.key, reminderFor(bill, new Date('2026-04-02T07:00:00Z'))!.key);
  assert.equal(reminderFor(bill, new Date('2026-11-09T07:00:00Z')), null); // more than six months late: stop
  assert.equal(reminderFor({ ...bill, status: 'PAID' }, new Date('2026-04-02T07:00:00Z')), null);
});

test('channels: SMS by default, WhatsApp-first when asked, junk ignored, no duplicates', () => {
  assert.deepEqual(parseChannels(undefined), ['sms']);
  assert.deepEqual(parseChannels(''), ['sms']);
  assert.deepEqual(parseChannels('whatsapp, SMS'), ['whatsapp', 'sms']);
  assert.deepEqual(parseChannels('whatsapp,whatsapp,fax'), ['whatsapp']);
});

test('WhatsApp templates: parsed leniently, bad config yields none rather than crashing', () => {
  assert.deepEqual(parseWhatsappTemplates('not json'), {});
  assert.deepEqual(parseWhatsappTemplates(undefined), {});
  const t = parseWhatsappTemplates(JSON.stringify({ OVERDUE: { id: 'tpl-1', keys: ['fileNo', 'total', 'link'] }, REMINDER: { id: 1 }, EXTRA: { id: 'x', keys: [] } }));
  assert.deepEqual(Object.keys(t), ['OVERDUE']); // malformed and unknown entries are dropped
});

test('WhatsApp request follows Termii\'s template format, positional variables by default', () => {
  const vars = messages.overdue({ fileNo: 'BN1042', totalKobo: 4_500_000, link: 'https://x.org/pay' }).vars;
  assert.deepEqual(vars, { fileNo: 'BN1042', total: 'NGN 45,000', link: 'https://x.org/pay' });
  const body = whatsappBody({ apiKey: 'K', deviceId: 'dev-1', to: '2348031234567', spec: { id: 'tpl-1', keys: ['fileNo', 'total', 'link'] }, vars });
  assert.deepEqual(body, {
    phone_number: '2348031234567', device_id: 'dev-1', template_id: 'tpl-1', api_key: 'K',
    data: { 1: 'BN1042', 2: 'NGN 45,000', 3: 'https://x.org/pay' },
  });
  const named = whatsappBody({ apiKey: 'K', deviceId: 'd', to: '1', spec: { id: 't', keys: ['fileNo', 'total'], dataKeys: ['file', 'amount'] }, vars });
  assert.deepEqual(named.data, { file: 'BN1042', amount: 'NGN 45,000' });
  assert.equal(whatsappBody({ apiKey: 'K', deviceId: 'd', to: '1', spec: { id: 't', keys: ['nope'] }, vars }).data[1], ''); // a missing variable is blank, never "undefined"
});

test('every message kind exposes the variables a template would need, and plain text still matches', () => {
  const due = new Date('2026-03-31T22:59:59Z');
  const bill = messages.billGenerated({ fileNo: 'BN1', year: 2026, amountKobo: 2_500_000, dueDate: due, link: 'L' });
  assert.deepEqual(Object.keys(bill.vars), ['fileNo', 'year', 'amount', 'dueDate', 'link']);
  assert.equal(bill.vars.dueDate, '31 March 2026');
  assert.equal(bill.text, templates.billGenerated({ fileNo: 'BN1', year: 2026, amountKobo: 2_500_000, dueDate: due, link: 'L' }));
  assert.deepEqual(Object.keys(messages.paymentConfirmed({ fileNo: 'F', year: 2026, paidKobo: 100, receiptNo: 'R', verifyUrl: 'U' }).vars), ['fileNo', 'year', 'paid', 'receiptNo', 'verifyUrl']);
});
