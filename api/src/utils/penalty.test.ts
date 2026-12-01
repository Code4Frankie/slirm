import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateConvenienceFeeKobo, calculatePenaltyKobo, dueDateFor } from './penalty';

const due = dueDateFor(2027, { dueMonth: 3, dueDay: 31 });
const pen = (d: string) => calculatePenaltyKobo(10_000_000, due, 10, new Date(d));

test('no penalty on or before the due date', () => {
  assert.equal(pen('2027-03-31T10:00:00Z'), 0);
});
test('10% per started month after the due date (simple)', () => {
  assert.equal(pen('2027-04-01T00:00:00Z'), 1_000_000);
  assert.equal(pen('2027-04-30T00:00:00Z'), 1_000_000);
  assert.equal(pen('2027-05-02T00:00:00Z'), 2_000_000);
});
test('the due date is the end of the day in Lagos, so it displays as the same calendar day', () => {
  assert.equal(dueDateFor(2027, { dueMonth: 3, dueDay: 31 }).toISOString(), '2027-03-31T22:59:59.000Z');
  const shown = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' }).format(dueDateFor(2027, { dueMonth: 3, dueDay: 31 }));
  assert.equal(shown, '31 March');
});
test('due date clamps for short months', () => {
  assert.equal(dueDateFor(2027, { dueMonth: 2, dueDay: 31 }).getUTCDate(), 28);
});
test('convenience fee: flat and percent', () => {
  assert.equal(calculateConvenienceFeeKobo({ convenienceFee: { kind: 'FLAT', value: 10000 } }, 5_000_000), 10000);
  assert.equal(calculateConvenienceFeeKobo({ convenienceFee: { kind: 'PERCENT', value: 1.5 } }, 1_000_000), 15000);
});
