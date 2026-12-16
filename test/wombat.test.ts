import assert from 'node:assert/strict';
import { Box3, SkinnedMesh, Vector3 } from 'three';
import { describe, it } from 'vitest';
import { createWombat } from '../src/client/wombat/model';

describe('wombat animation', () => {
  it('keeps the coat above ground and each paw planted until its step', () => {
    const { model, pose } = createWombat(true);
    const paws = model.getObjectsByProperty('name', 'paw');
    const lifted = new Set();
    assert.equal(paws.length, 4);
    for (const child of model.children) {
      if (child instanceof SkinnedMesh) {
        child.geometry.computeBoundingBox();
        assert.ok(
          child.geometry.boundingBox && child.geometry.boundingBox.min.y >= 0,
        );
      }
    }
    for (let step = 0; step < 16; step++) {
      pose(0, (step * Math.PI) / 8, true, null, 0);
      model.updateMatrixWorld();
      const heights = paws.map(
        (paw) => new Box3().setFromObject(paw, true).min.y,
      );
      assert.ok(heights.every((height) => height >= -0.001));
      assert.ok(heights.filter((height) => height < 0.001).length >= 2);
      for (const [index, height] of heights.entries()) {
        if (height > 0.05) lifted.add(index);
      }
    }
    assert.equal(lifted.size, 4);
  });

  it('lowers its head to eat, leans into petting and returns to rest in the SVG fallback', () => {
    const { model, pose } = createWombat(false);
    const nose = model.getObjectByName('nose');
    assert.ok(nose);
    const position = () => nose.getWorldPosition(new Vector3());
    const start = position();
    pose(0, 0, false, 'feed', 0.5);
    assert.ok(position().y < start.y - 0.25);
    pose(0, 0, false, 'pet', 0.5);
    assert.ok(position().y > start.y + 0.1);
    pose(0, 0, false, null, 0);
    assert.ok(position().distanceTo(start) < 0.001);
  });
});
