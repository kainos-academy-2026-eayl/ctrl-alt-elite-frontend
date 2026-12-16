import { Bone, OrthographicCamera, Vector3 } from 'three';
import { assert, describe, expect, it } from 'vitest';
import { createBalloonPhysics } from '../src/client/hombat/physics';
import { createSwarm } from '../src/client/hombat/swarm';

function makeAnchors() {
  return [
    new Vector3(-0.62, 1.67, 0),
    new Vector3(-0.08, 2.02, 0),
    new Vector3(0.65, 2.23, 0),
  ];
}

describe('Hombat balloon physics', () => {
  it('pops the Johns in sequence and brings them all back while paused', () => {
    const camera = new OrthographicCamera();
    const { swarm, update } = createSwarm(false, new Bone());
    const visible = (progress: number | null) => {
      update(camera, 0, false, false, progress, false);
      return swarm
        .getObjectsByProperty('name', 'John')
        .filter((john) => john.visible).length;
    };
    expect(visible(null)).toBe(3);
    expect(visible(0.04)).toBe(2);
    expect(visible(0.35)).toBe(0);
    expect(visible(0.6)).toBe(1);
    expect(visible(null)).toBe(3);
  });

  it('keeps the same simulation time across frame rates and pauses', () => {
    const anchors = makeAnchors();
    const slow = createBalloonPhysics(anchors);
    const fast = createBalloonPhysics(anchors);
    for (let frame = 0; frame < 90; frame++) {
      if (frame % 30 === 0) {
        slow.gust();
        fast.gust();
      }
      slow.advance(1 / 30, anchors, true);
      for (let i = 0; i < 5; i++) fast.advance(1 / 150, anchors, true);
      fast.advance(0, anchors, false);
    }
    expect(fast.balloons).toEqual(slow.balloons);
  });

  it('responds to walking, wind and gusts, and trails moving anchors', () => {
    const anchors = makeAnchors();
    const idle = createBalloonPhysics(anchors);
    const walking = createBalloonPhysics(anchors);
    const gusty = createBalloonPhysics(anchors);
    const initial = idle.balloons[1]?.position.clone();
    gusty.gust();
    for (let frame = 0; frame < 30; frame++) {
      idle.advance(1 / 60, anchors, false);
      walking.advance(1 / 60, anchors, true);
      gusty.advance(1 / 60, anchors, false);
    }
    const middle = idle.balloons[1]?.position;
    const walkingMiddle = walking.balloons[1]?.position;
    const gustyMiddle = gusty.balloons[1]?.position;
    assert(middle && initial && walkingMiddle && gustyMiddle);
    expect(middle.distanceTo(initial)).toBeGreaterThan(0.02);
    expect(middle.distanceTo(walkingMiddle)).toBeGreaterThan(0.02);
    expect(middle.distanceTo(gustyMiddle)).toBeGreaterThan(0.1);

    const before = middle.clone();
    for (const anchor of anchors) anchor.y += 0.1;
    idle.advance(1 / 60, anchors, false);
    expect(middle.distanceTo(before)).toBeLessThan(0.05);
    for (const [i, { string }] of idle.balloons.entries()) {
      expect(string[0]).toEqual(anchors[i]);
      const start = string.at(0);
      const end = string.at(-1);
      assert(start && end);
      expect(string[4]).not.toEqual(start.clone().lerp(end, 0.5));
    }
  });

  it('separates coincident balloons', () => {
    const anchors = makeAnchors();
    const sim = createBalloonPhysics(anchors);
    const [, middle, right] = sim.balloons;
    assert(middle && right);
    middle.position.set(0.48, 2.97, 0);
    right.position.copy(middle.position);
    sim.advance(1 / 120, anchors, false);
    expect(middle.position.distanceTo(right.position)).toBeGreaterThan(0.95);
  });

  it('bounds the art and tethers through repeated gusts and stalls', () => {
    const anchors = makeAnchors();
    const sim = createBalloonPhysics(anchors);
    const lengths = sim.balloons.map(({ string }, i) => {
      const anchor = anchors[i];
      const end = string.at(-1);
      assert(anchor && end);
      return end.distanceTo(anchor);
    });
    for (let frame = 0; frame < 300; frame++) {
      sim.gust();
      for (const anchor of anchors) anchor.y += 0.01 * Math.cos(frame / 4);
      sim.advance(frame % 21 === 0 ? 5 : 1 / 60, anchors, true);
      for (const [i, { position, scale, string }] of sim.balloons.entries()) {
        const anchor = anchors[i];
        const length = lengths[i];
        const knot = string.at(-1);
        assert(anchor && knot && length);
        expect(Math.abs(position.x) + scale * 1.65).toBeLessThanOrEqual(1.95);
        expect(position.y + scale * 1.44).toBeLessThanOrEqual(4.3);
        expect(knot.distanceTo(anchor)).toBeLessThanOrEqual(length + 1e-8);
        expect(knot.x).toBeCloseTo(position.x);
        expect(knot.y).toBeCloseTo(position.y - 1.44 * scale);
        expect(knot.z).toBeCloseTo(position.z);
      }
    }
  });
});
