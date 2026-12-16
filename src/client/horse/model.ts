import * as THREE from 'three';
import { createCoat } from './coat';
import { addHair } from './hair';
import { createSkin, type Profile } from './skin';

type Ring = [x: number, y: number, radius: number, depth: number, z?: number];
type Point = [number, number, number];

export type Treat = 'pet' | 'feed';

function profile(rings: Ring[], alongBack: boolean): Profile {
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

export function createHorse(detailed: boolean) {
  const horse = new THREE.Group();
  const body = new THREE.Bone();
  const profiles: Profile[] = [];
  horse.add(body);
  const coat = detailed
    ? createCoat()
    : new THREE.MeshPhongMaterial({
        color: 0x984320,
        shininess: 19,
        specular: 0x42291b,
        vertexColors: true,
      });
  const charcoal = new THREE.MeshPhongMaterial({
    color: 0x32282a,
    specular: 0x161212,
  });
  const white = new THREE.MeshPhongMaterial({ color: 0xf4e4cd });
  const dark = new THREE.MeshPhongMaterial({ color: 0x190f0c });
  const horn = new THREE.MeshPhongMaterial({ color: 0x453930, shininess: 11 });
  const eye = new THREE.MeshPhongMaterial({
    color: 0x44240f,
    specular: 0x977f6e,
    shininess: 110,
  });
  const pupil = new THREE.MeshPhongMaterial({
    color: 0x090809,
    shininess: 96,
    specular: 0xccc9c4,
  });
  const glint = new THREE.MeshBasicMaterial({ color: 0xfffaf2 });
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
    parent: THREE.Group,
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

  // Profiles use standing coordinates. Move the pivot without moving the mesh.
  function joint(parent: THREE.Object3D, x: number, y: number) {
    const pivot = new THREE.Bone();
    pivot.position.set(x, y, 0);
    const part = new THREE.Group();
    part.position.set(-x, -y, 0);
    pivot.add(part);
    parent.add(pivot);
    return { pivot, part };
  }

  // Interpolate both the centreline and the two radii between cross-sections.
  function shape(
    parent: THREE.Object3D,
    material: THREE.Material,
    rings: Ring[],
    alongBack = false,
  ) {
    const sides = detailed ? 48 : 8;
    const steps = (rings.length - 1) * (detailed ? 7 : 1);
    const { centres, radii } = profile(rings, alongBack);
    const vertices: number[] = [];
    const colours: number[] = [];
    const faces: number[] = [];
    for (let row = 0; row <= steps; row++) {
      const centre = centres.getPoint(row / steps);
      const radius = radii.getPoint(row / steps);
      for (let i = 0; i < sides; i++) {
        const angle = (i * 2 * Math.PI) / sides;
        const offset = Math.cos(angle) * radius.x;
        const x = alongBack ? centre.x : centre.x + offset;
        const y = alongBack ? centre.y - offset : centre.y;
        const z = centre.z + Math.sin(angle) * radius.y;
        vertices.push(x, y, z);
        if (material === coat) {
          const shade = THREE.MathUtils.smoothstep(y, 0.48, 1.75);
          const dapple =
            0.04 * Math.sin(29 * x + 13 * z) * Math.sin(31 * y - 17 * x);
          colours.push(
            0.16 + shade * 0.84 + dapple,
            0.29 + shade * 0.71 + dapple,
            0.5 + shade * 0.5,
          );
        }
        if (!row) continue;
        const a = row * sides + i;
        const b = row * sides + ((i + 1) % sides);
        faces.push(a - sides, a, b, a - sides, b, b - sides);
      }
    }
    const top = steps * sides;
    for (let i = 1; i < sides - 1; i++) {
      faces.push(0, i, i + 1, top, top + i + 1, top + i);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    if (colours.length)
      geometry.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(colours, 3),
      );
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  function muscle(parent: THREE.Object3D, rings: Ring[], alongBack = false) {
    if (detailed) profiles.push(profile(rings, alongBack));
    else shape(parent, coat, rings, alongBack);
  }

  // Chest, withers, rib cage, flank and hindquarters.
  muscle(
    body,
    [
      [-1.24, 1.79, 0.02, 0.04],
      [-1.17, 1.78, 0.24, 0.26],
      [-0.97, 1.8, 0.43, 0.382],
      [-0.71, 1.84, 0.48, 0.406],
      [-0.33, 1.755, 0.475, 0.44],
      [0.06, 1.73, 0.448, 0.439],
      [0.51, 1.815, 0.394, 0.365],
      [0.8, 1.817, 0.45, 0.449],
      [1.05, 1.792, 0.397, 0.406],
      [1.23, 1.76, 0.227, 0.262],
      [1.28, 1.74, 0.02, 0.035],
    ],
    true,
  );
  const neck = joint(body, -0.85, 1.93);
  muscle(neck.part, [
    [-0.86, 1.54, 0.084, 0.12],
    [-0.94, 1.74, 0.262, 0.245],
    [-0.92, 1.92, 0.33, 0.33],
    [-1.01, 2.15, 0.399, 0.329],
    [-1.12, 2.39, 0.346, 0.259],
    [-1.24, 2.66, 0.29, 0.205],
    [-1.392, 2.86, 0.21, 0.156],
    [-1.476, 2.91, 0.024, 0.035],
  ]);
  const head = joint(neck.part, -1.51, 2.77);
  const face = shape(head.part, coat, [
    [-2.106, 2.066, 0.102, 0.107],
    [-2.082, 2.16, 0.165, 0.149],
    [-2.005, 2.232, 0.161, 0.134],
    [-1.898, 2.36, 0.179, 0.147],
    [-1.754, 2.427, 0.267, 0.174],
    [-1.625, 2.536, 0.297, 0.212],
    [-1.616, 2.647, 0.231, 0.194],
    [-1.593, 2.73, 0.207, 0.181],
    [-1.525, 2.853, 0.163, 0.152],
    [-1.498, 2.907, 0.079, 0.077],
  ]);
  const cheeks = face.geometry.getAttribute('position');
  const pigment = face.geometry.getAttribute('color');
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < cheeks.count; i++) {
    const x = cheeks.getX(i);
    const y = cheeks.getY(i);
    const z = cheeks.getZ(i);
    const orbit = Math.hypot(x + 1.76, y - 2.65);
    const brow = Math.exp(
      -((x + 1.744) ** 2 / 0.008 + (y - 2.709) ** 2 / 0.001),
    );
    const cheekbone = Math.exp(
      -((x + 1.558) ** 2 / 0.016 + (y - 2.526) ** 2 / 0.012),
    );
    cheeks.setZ(i, z * (1 + 0.125 * brow + 0.104 * cheekbone));
    const muzzle = smoothstep(y, 2.124, 2.329);
    const shade = 0.18 + 0.82 * smoothstep(orbit, 0.04, 0.13);
    pigment.setXYZ(
      i,
      (0.086 + 0.914 * muzzle) * shade,
      (0.31 + 0.69 * muzzle) * shade,
      (0.65 + 0.35 * muzzle) * shade,
    );
  }
  face.geometry.computeVertexNormals();
  oval(
    head.part,
    charcoal,
    [-2.144, 2.104, 0],
    [0.141, 0.083, 0.14],
  ).rotation.z = -0.28;
  const lip = oval(
    head.part,
    charcoal,
    [-2.054, 2.047, 0],
    [0.121, 0.064, 0.112],
  );
  shape(head.part, white, [
    [-2.165, 2.232, 0.005, 0.009],
    [-2.074, 2.36, 0.009, 0.015],
    [-2.018, 2.427, 0.011, 0.019],
    [-1.918, 2.536, 0.012, 0.016],
    [-1.84, 2.647, 0.016, 0.032],
    [-1.82, 2.681, 0.016, 0.047],
    [-1.794, 2.73, 0.012, 0.025],
    [-1.776, 2.758, 0.006, 0.008],
  ]);
  const eyes: THREE.Bone[] = [];
  const ears: THREE.Bone[] = [];
  for (const side of [-1, 1]) {
    const ear = joint(head.part, -1.48, 2.84);
    ears.push(ear.pivot);
    shape(ear.part, coat, [
      [-1.49, 2.812, 0.057, 0.052, 0.1 * side],
      [-1.489, 2.93, 0.074, 0.048, 0.122 * side],
      [-1.513, 3.039, 0.043, 0.031, 0.152 * side],
      [-1.564, 3.112, 0.006, 0.005, 0.159 * side],
    ]);
    oval(
      ear.part,
      charcoal,
      [-1.548, 2.978, 0.144 * side],
      [0.016, 0.081, 0.03],
    ).rotation.z = 0.1;
    oval(
      head.part,
      charcoal,
      [-2.166, 2.161, 0.097 * side],
      [0.067, 0.043, 0.039],
    ).rotation.z = -0.55;
    oval(
      head.part,
      dark,
      [-2.182, 2.166, 0.123 * side],
      [0.049, 0.026, 0.013],
    ).rotation.z = -0.63;
    if (detailed) {
      crease(
        head.part,
        [
          [-2.192, 2.059, 0.064 * side],
          [-2.145, 2.054, 0.111 * side],
          [-2.068, 2.078, 0.112 * side],
          [-1.996, 2.126, 0.088 * side],
        ],
        0.005,
        dark,
      );
    }
    const eyelid = joint(head.part, -1.761, 2.653);
    eyes.push(eyelid.pivot);
    oval(
      eyelid.part,
      charcoal,
      [-1.755, 2.651, 0.148 * side],
      [0.064, 0.041, 0.028],
    );
    oval(
      eyelid.part,
      eye,
      [-1.768, 2.653, 0.156 * side],
      [0.048, 0.031, 0.026],
    );
    oval(
      eyelid.part,
      glint,
      [-1.787, 2.667, 0.178 * side],
      [0.008, 0.004, 0.003],
    );
    if (detailed) {
      oval(
        eyelid.part,
        pupil,
        [-1.771, 2.651, 0.172 * side],
        [0.036, 0.016, 0.012],
      );
      crease(
        eyelid.part,
        [
          [-1.819, 2.64, 0.098 * side],
          [-1.795, 2.672, 0.167 * side],
          [-1.755, 2.687, 0.177 * side],
          [-1.694, 2.661, 0.16 * side],
        ],
        0.006,
        dark,
      );
    }
  }

  const tail = joint(body, 1.12, 2.04);
  addHair(neck.part, head.part, tail.part, detailed);

  // Fade a small contact shadow under each foot as it lifts off the floor.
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
  if (detailed) {
    const ambient = new THREE.Mesh(shadow, shadowMaterial);
    ambient.rotation.x = -Math.PI / 2;
    ambient.scale.set(2.65, 1.27, 1);
    ambient.material.opacity = 0.16;
    horse.add(ambient);
  }
  const solePoint = new THREE.Vector3();
  const legs: {
    upper: THREE.Bone;
    lower: THREE.Bone;
    foot: THREE.Bone;
    sole: THREE.Vector3;
    contact: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    front: boolean;
    side: number;
  }[] = [];
  for (const side of [-1, 1]) {
    for (const front of [true, false]) {
      const z = side * 0.23;
      const knee = front ? -0.915 : 1.03;
      const ankle = knee + (front ? 0.031 : -0.054);
      const upper = joint(horse, front ? -0.85 : 0.83, 1.73);
      const lower = joint(upper.part, knee, 0.82);
      const cannon: Ring[] = [
        [ankle, 0.316, 0.069, 0.059, z],
        [ankle, 0.441, 0.061, 0.055, z],
        [knee, 0.69, 0.068, 0.057, z],
      ];
      const thigh: Ring[] = [
        [knee, 0.84, 0.093, 0.078, z],
        [front ? -0.885 : 0.962, 1.01, 0.094, 0.093, z],
        [front ? -0.83 : 0.775, 1.28, front ? 0.164 : 0.224, 0.133, z],
        [front ? -0.856 : 0.831, 1.491, front ? 0.228 : 0.327, 0.185, z],
        [front ? -0.872 : 0.869, 1.739, front ? 0.303 : 0.38, 0.22, z],
        [front ? -0.826 : 0.85, 1.915, 0.284, 0.207, z],
        [front ? -0.755 : 0.798, 2.073, 0.194, 0.143, z],
        [front ? -0.678 : 0.782, 2.163, 0.055, 0.045, z],
      ];
      if (detailed) {
        muscle(upper.part, [...cannon, ...thigh]);
      } else {
        shape(upper.part, coat, [[knee, 0.758, 0.061, 0.055, z], ...thigh]);
        shape(lower.part, coat, [...cannon, [knee, 0.845, 0.09, 0.079, z]]);
      }
      const foot = joint(lower.part, ankle, 0.13);
      const contact = new THREE.Mesh(shadow, shadowMaterial.clone());
      contact.rotation.x = -Math.PI / 2;
      contact.scale.set(0.39, 0.27, 1);
      if (detailed) horse.add(contact);
      legs.push({
        upper: upper.pivot,
        lower: lower.pivot,
        foot: foot.pivot,
        sole: new THREE.Vector3(-0.091, -0.13, z),
        contact,
        front,
        side,
      });
      const hoof = shape(foot.part, horn, [
        [ankle - 0.091, 0, 0.147, 0.102],
        [ankle - 0.09, 0.034, 0.149, 0.104],
        [ankle - 0.059, 0.129, 0.111, 0.091],
      ]);
      hoof.position.z = z;
      hoof.name = 'hoof';
      shape(lower.part, front === (side === 1) ? white : charcoal, [
        [ankle - 0.062, 0.112, 0.106, 0.088],
        [ankle - 0.034, 0.183, 0.079, 0.069],
        [ankle, 0.259, 0.09, 0.08],
        [ankle, 0.344, 0.071, 0.061],
      ]).position.z = z;
    }
  }

  if (detailed) {
    horse.updateMatrixWorld();
    const skin = createSkin(profiles, coat, body, neck.pivot, legs);
    skin.receiveShadow = true;
    horse.add(skin);
  }

  const apple = new THREE.Group();
  horse.add(apple);
  const red = new THREE.MeshPhongMaterial({ color: 0xd92312, shininess: 33 });
  for (const side of [-1, 1]) {
    oval(apple, red, [side * 0.039, 0, 0], [0.098, 0.122, 0.132]);
  }
  oval(apple, dark, [0, 0.124, 0], [0.01, 0.063, 0.01]).rotation.z = 0.22;
  oval(
    apple,
    new THREE.MeshPhongMaterial({ color: 0x61902b }),
    [0.052, 0.151, 0],
    [0.074, 0.035, 0.03],
  ).rotation.z = 0.45;
  horse.traverse((object) => {
    if (object instanceof THREE.Mesh && object.geometry !== shadow)
      object.castShadow = true;
  });

  function pose(
    time: number,
    stride: number,
    walking: boolean,
    treat: Treat | null,
    progress: number,
  ) {
    const pet = treat === 'pet' ? Math.sin(progress * Math.PI) : 0;
    const feed = treat === 'feed' ? Math.sin(progress * Math.PI) : 0;
    const chew = Math.sin(progress * 12 * Math.PI) * feed;
    apple.visible = treat === 'feed' && progress < 0.66;
    apple.position.set(-2.11, 1.24 + 0.22 * feed, 0);
    apple.scale.setScalar(1 - THREE.MathUtils.smoothstep(progress, 0.39, 0.66));
    body.position.y = walking
      ? 0.028 * Math.cos(2 * stride)
      : 0.007 * Math.sin(time * 2);
    neck.pivot.rotation.z =
      0.4 * feed - 0.095 * pet + (walking ? Math.sin(stride * 2) * 0.042 : 0);
    head.pivot.rotation.z =
      0.08 * pet + 0.037 * chew + 0.019 * Math.sin(time * 1.7);
    head.pivot.rotation.y = pet * 0.25;
    lip.position.y = 2.047 - 0.032 * Math.abs(chew);
    tail.pivot.rotation.x = (0.09 + 0.26 * pet) * Math.sin(2.5 * time);
    tail.pivot.rotation.z = 0.032 * Math.sin(1.8 * time) + pet * 0.09;
    for (const ear of ears)
      ear.rotation.z = -0.46 * pet + 0.07 * Math.sin(time * 3);
    const blink = Math.max(0, 1 - Math.abs((time % 4.8) - 3.6) * 10);
    for (const lid of eyes) lid.scale.y = 1 - Math.max(blink, pet) * 0.95;
    for (const leg of legs) {
      // Four-beat walk: each hind foot leads the forefoot on its side.
      const phase =
        stride + (leg.side > 0 ? Math.PI : 0) + (leg.front ? -Math.PI / 2 : 0);
      const swing = walking ? 0.21 * Math.cos(phase) : leg.side * 0.069;
      const flex = walking
        ? Math.max(0, Math.sin(phase)) ** 2 * (leg.front ? 1 : -1)
        : 0;
      leg.upper.rotation.z = swing - 0.33 * flex;
      leg.lower.rotation.z = 1.02 * flex;
      // Keep the planted hooves level and lift only the foot taking a step.
      leg.foot.rotation.z = -swing;
      leg.upper.position.y = 1.73;
      leg.foot.localToWorld(solePoint.copy(leg.sole));
      leg.upper.position.y += 0.19 * Math.abs(flex) - solePoint.y;
      leg.contact.position.set(solePoint.x, 0.001, solePoint.z);
      leg.contact.material.opacity = 0.48 * (1 - Math.abs(flex));
    }
  }
  return { horse, pose };
}
