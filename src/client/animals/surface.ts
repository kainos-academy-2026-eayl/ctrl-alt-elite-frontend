import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

export type Ring = [
  x: number,
  y: number,
  radius: number,
  depth: number,
  z?: number,
];
export type Profile = ReturnType<typeof profile>;

export function profile(rings: Ring[], alongBack = false) {
  return {
    centres: new THREE.CatmullRomCurve3(
      rings.map(([x, y, , , z]) => new THREE.Vector3(x, y, z)),
      false,
      'catmullrom',
    ),
    radii: new THREE.CatmullRomCurve3(
      rings.map(([, , r, d]) => new THREE.Vector3(r, d, 0)),
      false,
      'catmullrom',
    ),
    alongBack,
  };
}

// The muscle profiles overlap at the shoulder, withers and haunch. Blend their
// volumes once, then let the GPU animate the resulting continuous surface.
export function createSurface(
  profiles: Profile[],
  coat: THREE.Material,
  scale: THREE.Vector3,
  origin: THREE.Vector3,
  size = 100,
) {
  const field = new MarchingCubes(size, coat, false, false, 10 * size * size);
  field.isolation = 0;
  field.field.fill(-1);
  const step = scale.clone().multiplyScalar(2 / size);
  const start = origin.clone().sub(scale);
  for (const { centres, radii, alongBack } of profiles) {
    const axis = alongBack ? 'x' : 'y';
    const across = alongBack ? 'y' : 'x';
    const centre = new THREE.Vector3();
    const radius = new THREE.Vector3();
    const min = centres.getPoint(0)[axis];
    const max = centres.getPoint(1)[axis];
    for (let row = 0; row < size; row++) {
      const height = start[axis] + row * step[axis];
      const endDistance = Math.max(min - height, height - max, 0);
      if (endDistance > 0.12) continue;
      // The spline knots are not evenly spaced in world coordinates.
      let lo = 0;
      let hi = 1;
      for (let n = 0; n < 14; n++) {
        const t = (lo + hi) / 2;
        centres.getPoint(t, centre);
        if (centre[axis] < height) lo = t;
        else hi = t;
      }
      radii.getPoint(lo, radius);
      const blend = 0.115;
      for (let col = 0; col < size; col++) {
        const dx =
          (start[across] + col * step[across] - centre[across]) / radius.x;
        if (Math.abs(dx) > 1 + blend / radius.x) continue;
        const x = alongBack ? row : col;
        const y = alongBack ? col : row;
        for (let k = 0; k < size; k++) {
          const dz = (start.z + k * step.z - centre.z) / radius.y;
          const radialDistance =
            (1 - Math.sqrt(dx * dx + dz * dz)) * Math.min(radius.x, radius.y);
          const distance = radialDistance - endDistance;
          const previous = field.getCell(x, y, k);
          const mix = THREE.MathUtils.clamp(
            0.5 + (distance - previous) / (2 * blend),
            0,
            1,
          );
          field.setCell(
            x,
            y,
            k,
            previous + (distance - previous) * mix + blend * mix * (1 - mix),
          );
        }
      }
    }
  }
  field.update();
  const count = field.count;
  if (count > field.positionArray.length / 3)
    throw new Error('Animal skin exceeds geometry capacity');
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(
    field.positionArray.slice(0, count * 3),
    3,
  );
  const normals = new THREE.BufferAttribute(
    field.normalArray.slice(0, count * 3),
    3,
  );
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.scale(scale.x, scale.y, scale.z);
  geometry.translate(origin.x, origin.y, origin.z);
  return geometry;
}
