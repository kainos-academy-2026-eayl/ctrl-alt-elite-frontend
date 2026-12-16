import * as THREE from 'three';
import { createSurface, type Profile } from '../animals/surface';

const { smoothstep } = THREE.MathUtils;

// Blend from the torso into the thigh, then across the knee to the lower leg.
export function setLegWeights(
  weights: THREE.BufferAttribute,
  i: number,
  x: number,
  y: number,
  z: number,
  neckWeight = 0,
) {
  const leg =
    (1 - neckWeight) *
    (1 - smoothstep(y, 1.24, 2.04)) *
    smoothstep(Math.abs(x), 0.31, 0.59) *
    smoothstep(Math.abs(z), 0, 0.13);
  const lower = leg * (1 - smoothstep(y, 0.72, 0.94));
  weights.setXYZW(i, 1 - neckWeight - leg, neckWeight, leg - lower, lower);
}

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
  const geometry = createSurface(
    profiles,
    coat,
    new THREE.Vector3(1.65, 1.49, 0.64),
    new THREE.Vector3(-0.16, 1.61, 0),
  );
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const count = positions.count;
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
    indices.setXYZW(i, 0, 1, 2 + leg, 2 + legs.length + leg);
    setLegWeights(weights, i, x, y, z, neckWeight);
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
