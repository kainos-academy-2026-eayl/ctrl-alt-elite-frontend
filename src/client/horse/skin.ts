import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

export type Profile = {
  centres: THREE.CatmullRomCurve3;
  radii: THREE.CatmullRomCurve3;
  alongBack: boolean;
};

const { clamp, smoothstep } = THREE.MathUtils;

// The muscle profiles overlap at the shoulder, withers and haunch. Blend their
// volumes once, then let the GPU animate the resulting continuous surface.
export function createSkin(
  profiles: Profile[],
  coat: THREE.Material,
  torso: THREE.Bone,
  neck: THREE.Bone,
  legs: {
    upper: THREE.Bone;
    lower: THREE.Bone;
    front: boolean;
    side: number;
  }[],
) {
  const size = 100;
  const field = new MarchingCubes(size, coat, false, false, 90000);
  field.isolation = 0;
  field.field.fill(-1);
  const scale = new THREE.Vector3(1.65, 1.49, 0.64);
  const origin = new THREE.Vector3(-0.16, 1.61, 0);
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
          const mix = clamp(0.5 + (distance - previous) / (2 * blend), 0, 1);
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
    throw new Error('Horse skin exceeds geometry capacity');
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

  const indices = new THREE.Uint16BufferAttribute(
    new Uint16Array(count * 4),
    4,
  );
  const weights = new THREE.BufferAttribute(new Float32Array(count * 4), 4);
  const colours = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  for (let i = 0; i < count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const front = x < 0;
    const leg = legs.findIndex(
      (part) => part.front === front && part.side * z >= 0,
    );
    const neckWeight = smoothstep(y - 0.62 * x, 2.48, 3.01);
    const legWeight =
      (1 - neckWeight) *
      (1 - smoothstep(y, 1.24, 2.04)) *
      smoothstep(Math.abs(x), 0.31, 0.59) *
      smoothstep(Math.abs(z), 0, 0.13);
    const lowerWeight = legWeight * (1 - smoothstep(y, 0.72, 0.94));
    indices.setXYZW(i, 0, 1, 2 + leg, 2 + legs.length + leg);
    weights.setXYZW(
      i,
      1 - neckWeight - legWeight,
      neckWeight,
      legWeight - lowerWeight,
      lowerWeight,
    );
    const shade = smoothstep(y, 0.48, 1.75);
    const bounce = 0.78 + 0.22 * smoothstep(normals.getY(i), -0.9, 0);
    colours.setXYZ(
      i,
      (0.16 + shade * 0.84) * bounce,
      (0.29 + shade * 0.71) * bounce,
      (0.5 + shade * 0.5) * bounce,
    );
  }
  geometry.setAttribute('skinIndex', indices);
  geometry.setAttribute('skinWeight', weights);
  geometry.setAttribute('color', colours);
  const mesh = new THREE.SkinnedMesh(geometry, coat);
  const bones = [
    torso,
    neck,
    ...legs.map((leg) => leg.upper),
    ...legs.map((leg) => leg.lower),
  ];
  mesh.bind(new THREE.Skeleton(bones));
  return mesh;
}
