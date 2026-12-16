import * as THREE from 'three';

type Point = [number, number, number];

// From poll to withers, each row traces the next stage of the fall over the neck.
const maneGuides: Point[][] = [
  [
    [-1.465, 2.893, 0],
    [-1.299, 2.868, 0],
    [-1.163, 2.812, 0],
    [-0.993, 2.656, 0],
    [-0.827, 2.42, 0],
    [-0.719, 2.254, 0],
  ],
  [
    [-1.458, 2.951, 0.034],
    [-1.296, 2.957, 0.044],
    [-1.109, 2.911, 0.05],
    [-0.917, 2.741, 0.054],
    [-0.754, 2.505, 0.048],
    [-0.619, 2.322, 0.036],
  ],
  [
    [-1.418, 2.925, 0.114],
    [-1.271, 2.906, 0.137],
    [-1.106, 2.856, 0.141],
    [-0.923, 2.701, 0.146],
    [-0.758, 2.467, 0.128],
    [-0.603, 2.309, 0.086],
  ],
  [
    [-1.386, 2.82, 0.187],
    [-1.237, 2.762, 0.216],
    [-1.059, 2.717, 0.216],
    [-0.894, 2.592, 0.203],
    [-0.741, 2.382, 0.174],
    [-0.59, 2.293, 0.119],
  ],
  [
    [-1.381, 2.66, 0.226],
    [-1.224, 2.582, 0.251],
    [-1.035, 2.51, 0.255],
    [-0.888, 2.432, 0.248],
    [-0.733, 2.306, 0.22],
    [-0.571, 2.27, 0.159],
  ],
  [
    [-1.297, 2.454, 0.276],
    [-1.129, 2.338, 0.305],
    [-0.977, 2.267, 0.318],
    [-0.822, 2.23, 0.301],
    [-0.68, 2.202, 0.29],
    [-0.519, 2.237, 0.206],
  ],
];

// A mipmapped strip resolves individual fibres close up without aliasing at a distance.
function fibreMap(random: () => number) {
  const pixels = new Uint8Array(128 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const value = 45 + random() * 210;
    pixels.set([value, value, value, 255], i);
  }
  const map = new THREE.DataTexture(pixels, 128, 1);
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function addHair(
  tail: THREE.Group,
  detailed: boolean,
  mane?: { neck: THREE.Group; head: THREE.Group },
): void {
  let seed = 3719;
  function random() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const map = detailed ? fibreMap(random) : null;
  const material = new THREE.MeshPhongMaterial({
    vertexColors: true,
    map,
    specularMap: map,
    shininess: 42,
    specular: 0x392f2c,
  });
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  function attach(parent: THREE.Group) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(normals, 3),
    );
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(colours, 3),
    );
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    parent.add(new THREE.Mesh(geometry, material));
    positions.length = 0;
    normals.length = 0;
    colours.length = 0;
    uvs.length = 0;
    indices.length = 0;
  }

  // Sweep flattened locks and a few finer, independently drifting hairs in the
  // same moving frame. The wide axis follows the crest, then turns down the neck.
  function lock(
    points: THREE.Vector3[],
    width: number,
    depth: number,
    length: number,
    crestSlope?: number,
    outward = 1,
  ) {
    const path = new THREE.CatmullRomCurve3(points);
    const steps = (points.length - 1) * (detailed ? 4 : 1);
    const tangent = new THREE.Vector3();
    const across = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const centre = new THREE.Vector3();
    const vertex = new THREE.Vector3();
    const shade = new THREE.Color(0x211615).lerp(
      new THREE.Color(0x49302a),
      random() ** 2,
    );
    const hairs = detailed && width < 0.1 ? 3 : 1;
    for (let hair = 0; hair < hairs; hair++) {
      const sides = detailed ? (hair ? 3 : 8) : 5;
      const reach = hair ? Math.min(1, length + random() * 0.12) : length;
      const phase = random() * Math.PI * 2;
      const radius = 0.001 + random() * 0.0017;
      const drift = random() * 2 - 1;
      const tint = shade.clone().multiplyScalar(hair ? 1.2 + random() : 1);
      for (let row = 0; row <= steps; row++) {
        const t = row / steps;
        const u = t * reach;
        path.getPoint(u, centre);
        path.getTangent(u, tangent);
        if (crestSlope === undefined) across.set(0, 0, 1);
        else across.set(1, -crestSlope * (1 - u) ** 2, 0);
        normal.crossVectors(tangent, across).normalize();
        across.crossVectors(normal, tangent);

        const fullness = 0.64 + 0.36 * THREE.MathUtils.smoothstep(t, 0, 0.36);
        const taper = Math.max(0.008, fullness * (1 - t ** 4));
        const wave = Math.sin(phase + 7 * t);
        if (hair) {
          centre.addScaledVector(
            across,
            width * (drift + 0.27 * wave) * fullness,
          );
          centre.addScaledVector(
            normal,
            outward * depth * (1.05 + 0.36 * wave) * fullness,
          );
        }
        const w = hair ? radius : width;
        const d = hair ? radius : depth;
        const light = 0.65 + 0.55 * t + 0.08 * wave;
        for (let i = 0; i <= sides; i++) {
          const angle = (i * Math.PI * 2) / sides;
          const a = Math.cos(angle);
          const b = Math.sin(angle);
          vertex
            .copy(centre)
            .addScaledVector(across, w * taper * a)
            .addScaledVector(normal, d * taper * b);
          positions.push(vertex.x, vertex.y, vertex.z);
          vertex
            .copy(across)
            .multiplyScalar(d * a)
            .addScaledVector(normal, w * b)
            .normalize();
          normals.push(vertex.x, vertex.y, vertex.z);
          colours.push(tint.r * light, tint.g * light, tint.b * light);
          uvs.push(i / sides + phase + wave * 0.017, t);
          if (row && i) {
            const last = positions.length / 3 - 1;
            const prev = last - sides - 1;
            indices.push(prev - 1, prev, last - 1, prev, last, last - 1);
          }
        }
      }
    }
  }

  if (mane) {
    const guides = maneGuides.map(
      (points) =>
        new THREE.CatmullRomCurve3(
          points.map((point) => new THREE.Vector3(...point)),
        ),
    );
    const count = detailed ? 32 : 8;
    for (const side of [-1, 1]) {
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const phase = 12 * t + side + random() * 0.8;
        const points = guides.map((guide, row) => {
          const p = guide.getPoint(t);
          p.x += 0.005 * row * Math.sin(phase + row * 1.6);
          // Cross the roots beneath the part so no seam opens along the crest.
          p.z =
            side * (row ? p.z + 0.003 * row * Math.cos(phase + row) : -0.029);
          return p;
        });
        const reach =
          (side > 0 ? 0.88 : 0.71) + random() * 0.11 + 0.045 * Math.sin(phase);
        lock(
          points,
          (1.12 + random() * 0.32) / count,
          0.024 + random() * 0.011,
          Math.min(1, reach),
          t * 1.9,
          side,
        );
      }
    }
    attach(mane.neck);

    const fringe = detailed ? 11 : 3;
    for (let i = 0; i < fringe; i++) {
      const s = (2 * i) / (fringe - 1) - 1;
      const curl = random() * 0.038;
      const points = [
        new THREE.Vector3(-1.457, 2.887, s * 0.045),
        new THREE.Vector3(-1.554, 2.926 + curl, s * 0.059),
        new THREE.Vector3(-1.674, 2.883 + curl, s * 0.088),
        new THREE.Vector3(-1.744 - curl, 2.827, s * 0.102 + 0.022),
        new THREE.Vector3(-1.827 - curl, 2.731, s * 0.088 + 0.044),
        new THREE.Vector3(-1.927, 2.611, s * 0.07 + 0.023 + curl),
      ];
      lock(
        points,
        0.26 / fringe,
        0.019,
        0.98 - 0.19 * Math.abs(s) + random() * 0.02,
      );
    }
    attach(mane.head);
  }

  // Keep a dense core inside the twisting outer fall, from dock to fetlocks.
  const dock = [
    new THREE.Vector3(1.072, 2.034, 0),
    new THREE.Vector3(1.208, 2.046, -0.006),
    new THREE.Vector3(1.34, 1.94, -0.012),
    new THREE.Vector3(1.406, 1.734, 0.009),
    new THREE.Vector3(1.448, 1.457, 0.023),
    new THREE.Vector3(1.482, 1.167, 0.011),
    new THREE.Vector3(1.56, 0.866, -0.015),
    new THREE.Vector3(1.604, 0.575, -0.028),
    new THREE.Vector3(1.715, 0.251, 0.008),
  ];
  lock(dock, 0.127, 0.125, 0.98);
  const fall = detailed ? 26 : 7;
  for (let i = 0; i < fall; i++) {
    const angle = (i * Math.PI * 2) / fall;
    const phase = random() * Math.PI * 2;
    const points = dock.map((p, row) => {
      const t = row / (dock.length - 1);
      const twist =
        angle + 0.45 * Math.sin(6 * t) + 0.1 * Math.sin(phase + row);
      const spread = 0.066 + 0.07 * Math.sin(Math.PI * t) - 0.021 * t ** 4;
      const r = spread * (1 + 0.14 * Math.cos(phase + row * 1.7));
      const bend = (Math.PI / 2) * THREE.MathUtils.smoothstep(row, 0, 3.4);
      return p
        .clone()
        .add(
          new THREE.Vector3(
            r * Math.cos(twist) * Math.sin(bend),
            r * Math.cos(twist) * Math.cos(bend),
            r * Math.sin(twist),
          ),
        );
    });
    const size = detailed ? 0.038 + random() * 0.016 : 0.078;
    lock(
      points,
      size,
      size,
      0.906 + random() * 0.094,
      undefined,
      Math.cos(angle) > 0 ? -1 : 1,
    );
  }
  attach(tail);
}
