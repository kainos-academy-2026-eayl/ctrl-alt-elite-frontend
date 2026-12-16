import { Vector3 } from 'three';

const step = 1 / 120;
const lift = 14 - 9.81; // Buoyancy minus gravity, in model units/s².
const segments = 8;
const offsets = [
  new Vector3(-0.7, 0.7, 0),
  new Vector3(-0.07, 0.98, -0.14),
  new Vector3(0.55, 0.54, 0.12),
];

export function createBalloonPhysics(anchors: Vector3[]) {
  const bodies = offsets.map((offset, i) => {
    const anchor = anchors[i];
    if (!anchor) throw new Error('Three balloon anchors are required');
    const scale = i === 1 ? 0.36 : 0.3;
    const height = 1.44 * scale;
    const position = anchor.clone().add(offset);
    const string = Array.from({ length: segments + 1 }, (_, j) =>
      anchor.clone().lerp(position, j / segments),
    );
    position.y += height;
    return {
      i,
      scale,
      height,
      position,
      string,
      previous: string.map((point) => point.clone()),
      offset,
      length: offset.length(),
      anchor: anchor.clone(),
      velocity: new Vector3(),
    };
  });

  const delta = new Vector3();
  const relative = new Vector3();
  let time = 0;
  let remainder = 0;

  function resolveCollisions() {
    for (const a of bodies) {
      for (const b of bodies) {
        if (a.i >= b.i) continue;
        delta.subVectors(b.position, a.position);
        const distance = delta.length();
        const overlap = 1.55 * (a.scale + b.scale) - distance;
        if (overlap <= 0) continue;
        if (distance === 0) delta.set(1, 0, 0);
        else delta.normalize();
        a.position.addScaledVector(delta, -overlap / 2);
        b.position.addScaledVector(delta, overlap / 2);
        const speed = relative.subVectors(b.velocity, a.velocity).dot(delta);
        if (speed < 0) {
          a.velocity.addScaledVector(delta, 0.55 * speed);
          b.velocity.addScaledVector(delta, -0.55 * speed);
        }
      }
    }
  }

  // Verlet integration keeps slack sections moving when the balloon changes direction.
  function moveStrings(wind: number) {
    for (const {
      anchor,
      position,
      height,
      string,
      previous,
      length,
    } of bodies) {
      for (const [j, point] of string.entries()) {
        if (j === 0) {
          point.copy(anchor);
        } else if (j === segments) {
          point.copy(position);
          point.y -= height;
        } else {
          const last = previous[j];
          if (!last) throw new Error('Missing tether position');
          delta.subVectors(point, last);
          last.copy(point);
          point.addScaledVector(delta, 0.96);
          point.x += wind * step * step;
          point.y -= 9.81 * step * step;
        }
      }
      for (let pass = 0; pass < 5; pass++) {
        for (const [j, point] of string.entries()) {
          const next = string[j + 1];
          if (!next) break;
          delta.subVectors(next, point);
          const stretch = delta.length() - length / segments;
          if (stretch <= 0) continue;
          const fixed = j === 0 || j + 1 === segments;
          delta.normalize().multiplyScalar(stretch * (fixed ? 1 : 0.5));
          if (j !== 0) point.add(delta);
          if (j + 1 !== segments) next.sub(delta);
        }
      }
    }
  }

  function constrainTethers() {
    for (const b of bodies) {
      const { position, velocity, anchor, height, length } = b;
      // A taut cord removes outward motion but leaves the swing intact.
      delta.subVectors(position, anchor);
      delta.y -= height;
      const excess = delta.length() - length;
      if (excess > 0) {
        delta.normalize();
        position.addScaledVector(delta, -excess);
        velocity.addScaledVector(delta, -Math.max(0, velocity.dot(delta)));
      }
      const limit = 1.95 - 1.65 * b.scale;
      if (Math.abs(position.x) > limit) {
        position.x = Math.sign(position.x) * limit;
        velocity.x = 0;
      }
      if (position.y + height > 4.3) {
        position.y = 4.3 - height;
        velocity.y = 0;
      }
    }
  }

  function advance(dtSeconds: number, anchors: Vector3[], walking: boolean) {
    if (!(dtSeconds > 0)) return;
    remainder += Math.min(dtSeconds, 0.1);
    let steps = Math.floor((remainder + 1e-10) / step);
    remainder -= steps * step;
    for (; steps > 0; steps--) {
      time += step;
      const wind = 1.3 * Math.sin(1.7 * time) + 0.7 * Math.sin(3.4 * time);
      const stride = walking ? Math.sin(7 * time) : 0;
      for (const b of bodies) {
        const { i, position, anchor, offset, velocity } = b;
        const target = anchors[i];
        if (!target) throw new Error('Three balloon anchors are required');
        anchor.lerp(target, 1 / steps);
        // Bias the airflow along each resting cord to fan the balloons out.
        const bias = lift / offset.y;
        delta.set(
          bias * offset.x + wind + 3 * stride,
          lift + 0.6 * Math.cos(time * 2.3 + i) + stride,
          bias * offset.z + Math.sin(time * 1.9 + i) - 1.5 * stride,
        );
        velocity.addScaledVector(delta, step).multiplyScalar(1 - 2.7 * step);
        position.addScaledVector(velocity, step);
      }
      for (let pass = 0; pass < 4; pass++) {
        resolveCollisions();
        constrainTethers();
      }
      moveStrings(wind);
    }
  }

  function gust() {
    for (const b of bodies) {
      b.velocity.x += 2.3;
      b.velocity.z += 1.2 - b.i;
      b.velocity.clampLength(0, 2.8);
    }
  }

  const balloons = bodies.map(({ position, scale, string }) => ({
    position,
    scale,
    string,
  }));
  return { balloons, advance, gust };
}
