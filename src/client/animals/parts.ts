import * as THREE from 'three';

export type Treat = 'pet' | 'feed';
type Point = THREE.Vector3Tuple;

export function createParts(detailed: boolean) {
  const sphere = new THREE.SphereGeometry(
    1,
    detailed ? 40 : 8,
    detailed ? 24 : 6,
  );

  function oval(
    parent: THREE.Object3D,
    material: THREE.Material,
    centre: Point,
    size: Point,
  ) {
    const mesh = new THREE.Mesh(sphere, material);
    mesh.position.set(...centre);
    mesh.scale.set(...size);
    parent.add(mesh);
    return mesh;
  }

  function crease(
    parent: THREE.Object3D,
    points: Point[],
    width: number,
    material: THREE.Material,
  ) {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(...p)),
    );
    parent.add(
      new THREE.Mesh(new THREE.TubeGeometry(curve, 18, width, 6), material),
    );
  }

  const apple = new THREE.Group();
  const red = new THREE.MeshPhongMaterial({ color: 0xd92312, shininess: 33 });
  for (const side of [-1, 1]) {
    oval(apple, red, [side * 0.039, 0, 0], [0.098, 0.122, 0.132]);
  }
  oval(
    apple,
    new THREE.MeshPhongMaterial({ color: 0x190f0c }),
    [0, 0.124, 0],
    [0.01, 0.063, 0.01],
  ).rotation.z = 0.22;
  oval(
    apple,
    new THREE.MeshPhongMaterial({ color: 0x61902b }),
    [0.052, 0.151, 0],
    [0.074, 0.035, 0.03],
  ).rotation.z = 0.45;

  const shadow = new THREE.RingGeometry(0, 1, 32, 8);
  const shadowPosition = shadow.getAttribute('position');
  const falloff = new THREE.Float32BufferAttribute(
    new Float32Array(shadowPosition.count * 4),
    4,
  );
  const point = new THREE.Vector3();
  for (let i = 0; i < falloff.count; i++) {
    const radius = point.fromBufferAttribute(shadowPosition, i).length();
    falloff.setXYZW(i, 1, 1, 1, (1 - radius * radius) ** 4);
  }
  shadow.setAttribute('color', falloff);
  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x301c0f,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  return { oval, crease, apple, shadow, shadowMaterial };
}
