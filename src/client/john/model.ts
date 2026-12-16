import * as THREE from 'three';

type Point = [number, number, number];

const height = 1.44;

// Keep the off-centre crown and narrower neck of the drawing.
function centre(h: number) {
  return -0.1 * h - (h > 0 ? 0.23 : 0.05) * h ** 5;
}

function width(h: number) {
  return 1 + 0.065 * h - 0.08 * h ** 2;
}

function onFace(x: number, y: number): Point {
  const h = y / height;
  const u = (x - centre(h)) / width(h);
  return [x, y, 0.94 * Math.sqrt(1 - h * h - u * u)];
}

export function createJohn(detailed: boolean) {
  const john = new THREE.Group();
  const balloon = new THREE.Group();
  const burst = new THREE.Group();
  john.add(balloon, burst);
  burst.visible = false;

  const latex = new THREE.MeshPhysicalMaterial({
    color: 0x0352cf,
    roughness: 0.3,
    clearcoat: 0.45,
    clearcoatRoughness: 0.17,
  });
  const black = new THREE.MeshStandardMaterial({
    color: 0x100e14,
    roughness: 0.68,
  });
  const eye = new THREE.MeshStandardMaterial({
    color: 0x05050a,
    roughness: 0.18,
  });
  const skin = new THREE.SphereGeometry(
    1,
    detailed ? 96 : 24,
    detailed ? 80 : 18,
  );
  const vertices = skin.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const h = vertices.getY(i);
    vertices.setXYZ(
      i,
      centre(h) + vertices.getX(i) * width(h),
      height * h,
      vertices.getZ(i) * 0.94,
    );
  }
  skin.computeVertexNormals();
  balloon.add(new THREE.Mesh(skin, latex));

  const sphere = new THREE.SphereGeometry(
    1,
    detailed ? 24 : 8,
    detailed ? 16 : 6,
  );
  function bead(
    at: Point,
    radius: number,
    material: THREE.Material,
    parent: THREE.Object3D = balloon,
  ) {
    const mesh = new THREE.Mesh(sphere, material);
    mesh.position.set(...at);
    mesh.scale.setScalar(radius);
    parent.add(mesh);
    return mesh;
  }

  function stroke(points: Point[], radius: number, taper = false) {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(...p)),
    );
    const steps = detailed ? 64 : 24;
    const sides = detailed ? 12 : 5;
    const tube = new THREE.TubeGeometry(curve, steps, radius, sides);
    if (taper) {
      // Pull each ring towards the centreline to round the moustache tips.
      const positions = tube.getAttribute('position');
      const point = new THREE.Vector3();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const axis = curve.getPointAt(t);
        const scale =
          (0.63 + 0.37 * Math.sin(Math.PI * t)) * Math.sqrt(1 - t ** 20);
        for (let j = 0; j <= sides; j++) {
          const index = i * (sides + 1) + j;
          point.fromBufferAttribute(positions, index).lerp(axis, 1 - scale);
          positions.setXYZ(index, point.x, point.y, point.z);
        }
      }
      tube.computeVertexNormals();
    }
    return new THREE.Mesh(tube, black);
  }

  for (const side of [-1, 1]) {
    bead(onFace(side * 0.245 - 0.075, 0.51), 0.05, eye);
    balloon.add(
      stroke(
        [
          [-0.1, 0.105, 0.98],
          [side * 0.28 - 0.09, -0.07, 0.99],
          [side * 0.68 - 0.06, -0.2, 0.87],
          [side * 1.13, -0.27, 0.68],
          side < 0 ? [-1.56, 0.02, 0.58] : [1.69, -0.29, 0.55],
        ],
        0.142,
        true,
      ),
    );
  }
  bead([-0.1, 0.105, 0.98], 0.09, black);
  const left = onFace(-0.34, -0.61);
  const right = onFace(0.35, -0.61);
  const smile = [
    left,
    onFace(-0.17, -0.72),
    onFace(0.14, -0.8),
    onFace(0.3, -0.74),
    right,
  ];
  balloon.add(stroke(smile, 0.044));
  bead(left, 0.044, black);
  bead(right, 0.044, black);

  const knot = bead([centre(-1), -height, 0], 0.075, latex);
  knot.scale.y = 0.055;
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.085, 0.11, 16),
    latex,
  );
  neck.position.set(centre(-1), -height - 0.084, 0);
  balloon.add(neck);
  const tip: Point = [0.03, -2.18, 0.02];
  const string = stroke(
    [
      [0, 0, 0],
      [-0.04, -0.6, 0.04],
      [0.08, -0.89, 0.08],
      [-0.1, -1.19, 0],
      [0.02, -1.75, -0.08],
      tip,
    ],
    0.034,
  );
  bead(tip, 0.034, black, string);
  string.position.copy(knot.position);
  balloon.add(string);

  const scrap = new THREE.OctahedronGeometry(1);
  for (let i = 0; i < 22; i++) burst.add(new THREE.Mesh(scrap, latex));

  function pose(time: number, pop: number | null, reducedMotion: boolean) {
    john.position.y = 0.14 * Math.sin(1.6 * time);
    john.position.x = 0.07 * Math.sin(time);
    balloon.rotation.z = 0.045 * Math.sin(1.3 * time);
    string.rotation.z = 0.1 * Math.sin(1.3 * time - 0.9);
    string.rotation.x = 0.07 * Math.sin(1.1 * time);
    balloon.visible = pop === null || (!reducedMotion && pop > 0.63);
    balloon.scale.setScalar(1);
    burst.visible = pop !== null && !reducedMotion && pop < 0.38;
    if (pop === null || reducedMotion) return;
    if (burst.visible) {
      const t = pop / 0.38;
      burst.children.forEach((piece, i) => {
        const angle = i * 2.4;
        const distance = 0.75 + (1.9 + Math.sin(i)) * t;
        piece.position.set(
          Math.cos(angle) * distance,
          Math.sin(angle) * distance - t * t,
          Math.cos(i * 4) * distance,
        );
        piece.rotation.set(i + t * 8, angle, angle + t * 5);
        piece.scale.set(0.16, 0.08, 0.025).multiplyScalar(1 - t);
      });
    } else if (balloon.visible) {
      const t = (pop - 0.63) / 0.37;
      balloon.scale.setScalar(1 + (t - 1) ** 2 * (2.4 * t - 1));
    }
  }

  return { john, pose };
}
