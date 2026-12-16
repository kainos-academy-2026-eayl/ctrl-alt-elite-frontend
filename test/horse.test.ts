import assert from 'node:assert/strict';
import { Box3, SkinnedMesh } from 'three';
import { describe, it } from 'vitest';
import { createHorse } from '../src/client/horse/model';

describe('horse animation', () => {
  it('deforms the coat with the neck during feeding and returns to the resting pose', () => {
    const { horse, pose } = createHorse(true);
    const skin = horse.children.find((child) => child instanceof SkinnedMesh);
    assert.ok(skin);
    const bounds = (progress: number) => {
      pose(0, 0, false, 'feed', progress);
      horse.updateMatrixWorld();
      return new Box3().setFromObject(skin, true);
    };
    const resting = bounds(0);
    const reaching = bounds(0.5);
    assert.ok(reaching.min.x < resting.min.x - 0.2);
    assert.ok(reaching.max.y < resting.max.y - 0.15);
    assert.ok(Math.abs(reaching.min.y - resting.min.y) < 0.001);
    assert.ok(bounds(1).max.distanceTo(resting.max) < 0.001);
  });

  it('plants all four hooves at rest and takes a step with each foot without sinking into the ground', () => {
    const { horse, pose } = createHorse(true);
    const hooves = horse.getObjectsByProperty('name', 'hoof');
    const height = (hoof: (typeof hooves)[number]) =>
      new Box3().setFromObject(hoof, true).min.y;

    pose(0, 0, false, null, 0);
    horse.updateMatrixWorld();
    assert.equal(hooves.length, 4);
    for (const hoof of hooves) assert.ok(Math.abs(height(hoof)) < 0.001);

    const lifted = new Set();
    for (let step = 0; step < 16; step++) {
      pose(0, (step * Math.PI) / 8, true, null, 0);
      horse.updateMatrixWorld();
      const planted = hooves.filter((hoof) => height(hoof) < 0.001);
      assert.ok(planted.length >= 2 && planted.length < 4);
      for (const hoof of hooves) {
        assert.ok(height(hoof) >= -0.001);
        if (height(hoof) > 0.05) lifted.add(hoof);
      }
    }
    assert.equal(lifted.size, 4);
  });
});
