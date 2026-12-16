import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';

const { smoothstep } = THREE.MathUtils;

function horseBlend(x: number) {
  return smoothstep(x, -0.2, 0.04);
}

// Colour the undercoat in the resting pose so the markings move with the skin.
export function shadeCoat(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute('position');
  const colours = new THREE.BufferAttribute(new Float32Array(3 * p.count), 3);
  const colour = new THREE.Color();
  const brown = new THREE.Color(0x796454);
  const grey = new THREE.Color(0xa49885);
  const buff = new THREE.Color(0xd4bda0);
  const chestnut = new THREE.Color(0x994723);
  const points = new THREE.Color(0x291812);
  const bay = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const cheek = 1 - smoothstep(Math.hypot(x + 1.59, y - 0.75), 0.13, 0.44);
    const orbit = smoothstep(Math.hypot(x + 1.53, y - 1.07), 0.055, 0.17);
    const ripple = Math.sin(14 * y + 3 * x) * Math.sin(9 * z - 11 * x);
    colour
      .copy(brown)
      .lerp(grey, 0.22 + 0.38 * smoothstep(y, 0.55, 1.55) + 0.1 * ripple)
      .lerp(buff, cheek * 0.76)
      .multiplyScalar(
        (0.42 + 0.58 * orbit) * (0.3 + 0.7 * smoothstep(y, 0.16, 0.71)),
      );
    bay.copy(points).lerp(chestnut, smoothstep(y, 0.55, 1.68));
    colour.lerp(bay, horseBlend(x));
    colours.setXYZ(i, colour.r, colour.g, colour.b);
  }
  geometry.setAttribute('color', colours);
}

// Each guard hair is a tapered ribbon, swept back over the shoulders and
// downward at the haunches. Sample by area rather than by vertex density.
export function guardHairs(
  skin: THREE.Mesh,
  count: number,
  baseColour?: THREE.Color,
) {
  const sampler = new MeshSurfaceSampler(skin).build();
  const positions = new THREE.BufferAttribute(new Float32Array(count * 9), 3);
  const colours = new THREE.BufferAttribute(new Float32Array(count * 9), 3);
  const normals = new THREE.BufferAttribute(new Float32Array(count * 9), 3);
  const root = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const width = new THREE.Vector3();
  const colour = new THREE.Color();
  const tip = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    sampler.sample(root, normal, colour);
    const { x, y, z } = root;
    // Small patches use unit-sphere coordinates and inherit their parent's scale.
    if (baseColour) colour.copy(baseColour);
    const length =
      (baseColour
        ? 0.12 * smoothstep(y, -0.9, 0)
        : (0.018 + 0.058 * smoothstep(x, -1.6, -0.66)) *
          (1 - 0.86 * horseBlend(x)) *
          smoothstep(y, 0.1, 0.45)) *
      (0.6 + Math.random() * 0.8);
    const down = 1 - smoothstep(y, 0.45, 1.65);
    tangent.set(
      1 - down * 0.85,
      -down + 0.25 * Math.sin(9 * z) + Math.random() * 0.34,
      z * 0.55 + Math.random() * 0.35 - 0.175,
    );
    tangent.projectOnPlane(normal).normalize();
    width
      .crossVectors(tangent, normal)
      .multiplyScalar((0.0012 + Math.random() * 0.002) * (baseColour ? 7 : 1));
    tip
      .copy(root)
      .addScaledVector(tangent, length)
      .addScaledVector(normal, length * (0.23 + 0.38 * Math.random()));
    const base = i * 3;
    positions.setXYZ(base, x - width.x, y - width.y, z - width.z);
    positions.setXYZ(base + 1, x + width.x, y + width.y, z + width.z);
    positions.setXYZ(base + 2, tip.x, tip.y, tip.z);
    colour.multiplyScalar(0.38 + 1.14 * Math.random());
    for (let j = base; j < base + 3; j++) {
      normals.setXYZ(j, normal.x, normal.y, normal.z);
      if (j === base + 2) colour.multiplyScalar(1.28 + Math.random() * 0.9);
      colours.setXYZ(j, colour.r, colour.g, colour.b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('color', colours);
  return geometry;
}
