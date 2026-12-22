import test from 'node:test';
import assert from 'node:assert/strict';
import {nextVersion} from '../scripts/release-version.mjs';

test('release numbers carry at 100 and advance legacy versions once', () => {
  for (const [current, next] of [
    ['0.3.81', '0.3.82'], ['1.2.98', '1.2.99'], ['1.2.99', '1.3.0'],
    ['1.2.621', '1.3.0'], ['1.99.98', '1.99.99'], ['1.99.99', '2.0.0'],
    ['99.99.99', '100.0.0']
  ]) assert.equal(nextVersion(current), next);
});

test('explicit jumps take precedence and become the next starting point', () => {
  const target = nextVersion('1.2.621', '2.0.0');
  assert.equal(target, '2.0.0');
  assert.equal(nextVersion(target), '2.0.1');
  assert.equal(nextVersion('0.3.81', '0.10.0'), '0.10.0');
  for (const bad of ['1.0', '01.0.0', '2.0.0-rc1', '0.9.9', '1.0.0', '']) {
    assert.throws(() => nextVersion('1.0.0', bad));
  }
});
