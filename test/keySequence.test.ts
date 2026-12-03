import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { createKeySequence, KONAMI_CODE } from '../src/client/keySequence';

const pressAll = (keys: readonly string[]) => {
  const press = createKeySequence(KONAMI_CODE);
  return keys.map(press);
};

describe('easter egg key sequence', () => {
  it('completes only on the final key of the Konami code', () => {
    const results = pressAll(KONAMI_CODE);
    assert.deepEqual(results, [...Array(9).fill(false), true]);
  });

  it('still completes after a false start, and with Caps Lock on', () => {
    const keys = ['ArrowUp', ...KONAMI_CODE.slice(0, -2), 'B', 'A'];
    assert.equal(pressAll(keys).at(-1), true);
  });

  it('does not complete when a key in the middle is wrong', () => {
    const keys = [...KONAMI_CODE];
    keys[4] = 'ArrowUp';
    assert.equal(pressAll(keys).includes(true), false);
  });
});
