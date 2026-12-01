import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passwordHint } from '../js/password.js';

test('explains what is wrong', () => {
  assert.match(passwordHint('short1'), /at least 10/);
  assert.match(passwordHint('onlyletterslong'), /letters and numbers/);
  assert.match(passwordHint('1234567890'), /letters and numbers/);
});
test('accepts a good password', () => assert.equal(passwordHint('River-stone-482'), null));
