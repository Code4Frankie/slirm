import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { buildLineItems, checkoutHash, initHash, parseRemitaBody, remitaAmount, statusHash } from './remita';

const sha = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

test('amounts are naira strings, whole numbers without decimals', () => {
  assert.equal(remitaAmount(2_500_000), '25000');
  assert.equal(remitaAmount(2_500_050), '25000.50');
  assert.equal(remitaAmount(10_000), '100');
});

test('the three Remita signatures concatenate their parts in the documented order', () => {
  const c = { merchantId: 'M1', serviceTypeId: 'S1', apiKey: 'K1' };
  assert.equal(initHash(c, 'ORD', '25000'), sha('M1S1ORD25000K1')); // merchant + serviceType + order + amount + key
  assert.equal(checkoutHash('M1', '190010144722', 'K1'), sha('M1190010144722K1')); // merchant + rrr + key
  assert.equal(statusHash('190010144722', 'K1', 'M1'), sha('190010144722K1M1')); // rrr + key + merchant
});

test('Remita bodies may be JSONP or plain JSON', () => {
  assert.deepEqual(parseRemitaBody('jsonp ({"RRR":"190010144722","statuscode":"025"})'), { RRR: '190010144722', statuscode: '025' });
  assert.deepEqual(parseRemitaBody('{"status":"01","amount":25000}'), { status: '01', amount: 25000 });
  assert.throws(() => parseRemitaBody('<html>error</html>'));
});

test('split: rent to the TSA and the fee to us, exactly one line carries Remita\'s own charge, amounts add up', () => {
  const tsa = { account: '0123456789', bankCode: '058', name: 'Benue State' };
  const two = buildLineItems({ rentKobo: 4_500_000, feeKobo: 10_000, tsa, fee: { account: '9876543210', bankCode: '044' } });
  assert.equal(two.length, 2);
  assert.deepEqual(two.map((l) => l.beneficiaryAmount), ['45000', '100']);
  assert.deepEqual(two.map((l) => l.deductFeeFrom), ['0', '1']); // the state receives the full rent
  const one = buildLineItems({ rentKobo: 4_500_000, feeKobo: 0, tsa });
  assert.equal(one.length, 1);
  assert.equal(one[0].deductFeeFrom, '1');
  assert.equal(one.filter((l) => l.deductFeeFrom === '1').length, 1);
});
