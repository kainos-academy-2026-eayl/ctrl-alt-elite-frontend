import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { nextHeaderState } from '../src/client/headerScroll';

const HEADER_HEIGHT = 72;

describe('hide-on-scroll header', () => {
  it('hides when scrolling down past the header and shows on scroll up', () => {
    const down = nextHeaderState(
      { hidden: false, anchorY: 100 },
      140,
      HEADER_HEIGHT,
    );
    assert.deepEqual(down, { hidden: true, anchorY: 140 });

    const up = nextHeaderState(down, 120, HEADER_HEIGHT);
    assert.deepEqual(up, { hidden: false, anchorY: 120 });
  });

  it('ignores small movements but adds up slow scrolling from the last change', () => {
    const start = { hidden: false, anchorY: 300 };
    const jitter = nextHeaderState(start, 305, HEADER_HEIGHT);
    assert.equal(jitter, start);

    assert.equal(nextHeaderState(jitter, 310, HEADER_HEIGHT).hidden, true);
  });

  it('always shows the header near the top of the page', () => {
    const state = nextHeaderState(
      { hidden: true, anchorY: 40 },
      60,
      HEADER_HEIGHT,
    );
    assert.deepEqual(state, { hidden: false, anchorY: 60 });
  });
});
