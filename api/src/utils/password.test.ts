import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateTempPassword, passwordProblem } from './password';

test('password policy', () => {
  assert.match(passwordProblem('short1')!, /at least 10/);
  assert.match(passwordProblem('onlyletterslong')!, /letters and numbers/);
  assert.match(passwordProblem('1234567890')!, /letters and numbers|common/);
  assert.match(passwordProblem('ChangeMe123!')!, /common/); // the demo seed password is not allowed as a real one
  assert.equal(passwordProblem('River-stone-482'), null);
});

test('temporary passwords are random, readable and always meet the policy', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    const p = generateTempPassword();
    assert.equal(p.length, 12);
    assert.equal(passwordProblem(p), null);
    assert.ok(!/[0OIl1]/.test(p), `ambiguous character in ${p}`);
    seen.add(p);
  }
  assert.equal(seen.size, 300);
});
