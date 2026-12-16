import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { describe, it } from 'vitest';
import { createHombat } from '../src/client/hombat/model';

describe('Hombat animation', () => {
  for (const detailed of [true, false]) {
    it(`walks on two front paws and two rear hooves (${detailed ? 'WebGL' : 'SVG'})`, () => {
      const { model, pose } = createHombat(detailed);
      const paws = model.getObjectsByProperty('name', 'paw');
      const hooves = model.getObjectsByProperty('name', 'hoof');
      assert.equal(paws.length, 2);
      assert.equal(hooves.length, 2);
      const feet = [...paws, ...hooves];
      const lifted = new Set();
      for (let step = 0; step <= 16; step++) {
        pose(0, (step * Math.PI) / 8, step > 0, null, 0);
        model.updateMatrixWorld();
        for (const foot of feet) {
          const bounds = new Box3().setFromObject(foot, true);
          assert.ok(foot.name === 'paw' ? bounds.max.x < 0 : bounds.min.x > 0);
          assert.ok(bounds.min.y > -0.001);
          if (!step) assert.ok(bounds.min.y < 0.001);
          if (bounds.min.y > 0.05) lifted.add(foot);
        }
      }
      assert.equal(lifted.size, 4);
    });
  }

  it('lowers the wombat snout to eat and returns to rest', () => {
    const { model, pose } = createHombat(true);
    const nose = model.getObjectByName('nose');
    assert.ok(nose);
    const height = (progress: number) => {
      pose(0, 0, false, 'feed', progress);
      return nose.getWorldPosition(new Vector3()).y;
    };
    const resting = height(0);
    assert.ok(height(0.5) < resting - 0.25);
    assert.ok(Math.abs(height(1) - resting) < 0.001);
  });
});
