import test from 'node:test';
import assert from 'node:assert/strict';
import { employeeFullName } from '../src/utils/validation.js';

test('employee full name requires three letter-based words', () => {
  assert.equal(employeeFullName('  Test   Middle Employee  '), 'Test Middle Employee');
  const marathi = '\u0905\u092e\u094b\u0932 \u092e\u0927\u0941\u0915\u0930 \u092a\u093e\u091f\u0940\u0932';
  assert.equal(employeeFullName(marathi), marathi);
  for (const name of ['', 'Test', 'Test Employee', 'One Two Three Four', 'Test 123 Employee']) {
    assert.throws(() => employeeFullName(name), { status: 400 });
  }
});

