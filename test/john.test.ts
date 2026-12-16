import assert from 'node:assert/strict';
import { Box3, Mesh } from 'three';
import { describe, it } from 'vitest';
import { createJohn } from '../src/client/john/model';

describe('John animation', () => {
  it('floats, bursts, disappears and reinflates to full size', () => {
    const { john, pose } = createJohn(true);
    const bounds = (time: number, progress: number | null) => {
      pose(time, progress, false);
      john.updateMatrixWorld();
      const box = new Box3();
      john.traverseVisible((part) => {
        if (part instanceof Mesh) box.expandByObject(part, true);
      });
      return box;
    };
    const resting = bounds(0, null);
    assert.ok(bounds(1, null).max.y > resting.max.y);
    const burst = bounds(0, 0.2);
    assert.ok(!burst.isEmpty() && burst.min.y > resting.min.y);
    assert.ok(bounds(0, 0.5).isEmpty());
    const returning = bounds(0, 0.7);
    assert.ok(!returning.isEmpty() && returning.max.y < resting.max.y);
    assert.ok(bounds(0, null).equals(resting));
  });

  it('skips the burst and bounce with reduced motion but still returns', () => {
    const { john, pose } = createJohn(false);
    const visible = (progress: number | null) => {
      pose(0, progress, true);
      return john.children.some((part) => part.visible);
    };
    assert.equal(visible(0.1), false);
    assert.equal(visible(0.9), false);
    assert.equal(visible(null), true);
  });
});
