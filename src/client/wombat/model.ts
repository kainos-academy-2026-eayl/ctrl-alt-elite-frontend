import * as THREE from 'three';
import { createParts, type Treat } from '../animals/parts';
import { createSurface, profile } from '../animals/surface';
import { guardHairs, shadeCoat } from './coat';

const { smoothstep } = THREE.MathUtils;

function bindCoat(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  skeleton: THREE.Skeleton,
) {
  const positions = geometry.getAttribute('position');
  const indices = new THREE.BufferAttribute(
    new Uint16Array(positions.count * 4),
    4,
  );
  const weights = new THREE.BufferAttribute(
    new Float32Array(positions.count * 4),
    4,
  );
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const head = 1 - smoothstep(x, -1.16, -0.66);
    const leg =
      (1 - head) *
      (1 - smoothstep(y, 0.28, 0.92)) *
      smoothstep(Math.abs(x), 0.28, 0.58) *
      smoothstep(Math.abs(z), 0, 0.24);
    // Bone order: body, head, then fore and hind legs on each side.
    indices.setXYZW(i, 0, 1, 2 + (z > 0 ? 2 : 0) + (x > 0 ? 1 : 0), 0);
    weights.setXYZW(i, 1 - head - leg, head, leg, 0);
  }
  geometry.setAttribute('skinIndex', indices);
  geometry.setAttribute('skinWeight', weights);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.bind(skeleton);
  mesh.receiveShadow = true;
  return mesh;
}

export function createWombat(detailed: boolean) {
  const model = new THREE.Group();
  const body = new THREE.Bone();
  const head = new THREE.Bone();
  head.position.set(-0.82, 0.94, 0);
  body.add(head);
  const face = new THREE.Group();
  face.position.copy(head.position).negate();
  head.add(face);
  const { oval, crease, apple, shadow, shadowMaterial } = createParts(detailed);
  model.add(body, apple);

  // A blunt snout, broad cheekbones and almost no visible neck.
  const profiles = [
    profile(
      [
        [-1.79, 0.8, 0.055, 0.09],
        [-1.74, 0.8, 0.183, 0.28],
        [-1.64, 0.832, 0.287, 0.385],
        [-1.52, 0.91, 0.39, 0.48],
        [-1.29, 0.972, 0.515, 0.597],
        [-1.09, 0.994, 0.536, 0.61],
        [-0.82, 0.987, 0.5, 0.566],
        [-0.57, 0.997, 0.573, 0.62],
        [-0.15, 0.995, 0.664, 0.703],
        [0.37, 1.01, 0.702, 0.754],
        [0.86, 1.026, 0.676, 0.731],
        [1.24, 0.99, 0.587, 0.623],
        [1.5, 0.957, 0.399, 0.449],
        [1.62, 0.947, 0.19, 0.236],
        [1.65, 0.94, 0.025, 0.032],
      ],
      true,
    ),
  ];
  const fur = new THREE.MeshPhongMaterial({
    vertexColors: true,
    shininess: 7,
    specular: 0x12100f,
  });
  const brown = new THREE.MeshPhongMaterial({ color: 0x695244, shininess: 9 });
  const chin = new THREE.MeshPhongMaterial({ color: 0x99816a, shininess: 6 });
  const skin = new THREE.MeshPhongMaterial({
    color: 0x342b29,
    shininess: 28,
    specular: 0x393431,
  });
  const black = new THREE.MeshPhongMaterial({
    color: 0x100d0b,
    specular: 0x080707,
  });
  const iris = new THREE.MeshPhongMaterial({
    color: 0x321908,
    specular: 0x947060,
    shininess: 86,
  });
  const pupil = new THREE.MeshPhongMaterial({
    color: 0x090706,
    specular: 0xc9cdd4,
    shininess: 115,
  });
  const glint = new THREE.MeshBasicMaterial({ color: 0xfffcef });
  const whisker = new THREE.MeshPhongMaterial({ color: 0xcbb99e });
  const claw = new THREE.MeshPhongMaterial({ color: 0x544337, shininess: 22 });
  const paw = new THREE.MeshPhongMaterial({ color: 0x493932, shininess: 9 });
  const fibres = new THREE.MeshLambertMaterial({ vertexColors: true });
  function shortFur(part: THREE.Mesh, colour: THREE.Color) {
    if (detailed)
      part.add(new THREE.Mesh(guardHairs(part, 2800, colour), fibres));
  }
  if (detailed) {
    const pores = Uint8Array.from(
      { length: 256 * 128 },
      () => Math.random() * 255,
    );
    const texture = new THREE.DataTexture(pores, 256, 128, THREE.RedFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    skin.bumpMap = texture;
    skin.bumpScale = 0.0008;
    paw.bumpMap = texture;
    paw.bumpScale = 0.0006;
  }
  const ears: THREE.Group[] = [];
  const eyes: THREE.Group[] = [];
  const legs: {
    bone: THREE.Bone;
    phase: number;
    contact: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    x: number;
  }[] = [];

  if (detailed) {
    const ambient = new THREE.Mesh(shadow, shadowMaterial);
    ambient.rotation.x = -Math.PI / 2;
    ambient.scale.set(2.62, 1.53, 1);
    ambient.material.opacity = 0.34;
    model.add(ambient);
  }

  const jaw = oval(face, chin, [-1.62, 0.593, 0], [0.151, 0.095, 0.235]);
  shortFur(jaw, chin.color);
  const nose = oval(face, skin, [-1.754, 0.88, 0], [0.147, 0.173, 0.259]);
  nose.name = 'nose';
  nose.rotation.z = -0.29;
  nose.geometry = nose.geometry.clone();
  const vertices = nose.geometry.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const y = vertices.getY(i);
    const z = vertices.getZ(i);
    vertices.setZ(i, z * (1 - 0.27 * y));
    vertices.setX(i, vertices.getX(i) * (1 + 0.39 * z * z));
  }
  nose.geometry.computeVertexNormals();

  for (const side of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(-1.035, 1.345, side * 0.397);
    face.add(ear);
    ears.push(ear);
    const shell = oval(ear, brown, [0, 0.113, 0], [0.082, 0.209, 0.154]);
    shell.geometry = shell.geometry.clone();
    const rim = shell.geometry.getAttribute('position');
    for (let i = 0; i < rim.count; i++) {
      const x = rim.getX(i);
      if (x < 0) rim.setX(i, x + 0.96 * x ** 6);
    }
    shell.geometry.computeVertexNormals();
    shortFur(shell, brown.color);
    oval(ear, skin, [-0.023, 0.114, 0], [0.017, 0.131, 0.094]);
    oval(ear, brown, [-0.048, 0.038, -side * 0.038], [0.043, 0.081, 0.052]);

    const eye = new THREE.Group();
    eyes.push(eye);
    eye.position.set(-1.516, 1.07, side * 0.41);
    eye.rotation.y = -side * 0.83;
    face.add(eye);
    oval(eye, skin, [0, 0, 0], [0.103, 0.079, 0.047]);
    oval(eye, iris, [0, 0, side * 0.021], [0.08, 0.066, 0.052]);
    oval(eye, pupil, [-0.009, 0, side * 0.049], [0.057, 0.055, 0.031]);
    oval(eye, glint, [-0.032, 0.025, side * 0.074], [0.013, 0.009, 0.006]);
    if (detailed) {
      crease(
        eye,
        [
          [-0.093, -0.008, 0],
          [-0.05, 0.05, side * 0.048],
          [0.017, 0.068, side * 0.044],
          [0.101, 0.014, 0],
        ],
        0.009,
        brown,
      );
    }
    oval(
      face,
      black,
      [-1.872, 0.814, side * 0.151],
      [0.018, 0.047, 0.069],
    ).rotation.set(side * 0.31, side * 0.34, -0.2);
    const cheek = oval(
      face,
      chin,
      [-1.689, 0.705, side * 0.141],
      [0.115, 0.107, 0.165],
    );
    shortFur(cheek, chin.color);
    if (detailed) {
      crease(
        face,
        [
          [-1.792, 0.721, 0],
          [-1.787, 0.643, 0],
          [-1.767, 0.627, side * 0.118],
          [-1.686, 0.647, side * 0.282],
        ],
        0.008,
        black,
      );
      for (let i = 0; i < 10; i++) {
        const y = 0.66 + i * 0.011;
        const spread = 0.015 * (i % 4);
        crease(
          face,
          [
            [-1.73, y, side * 0.252],
            [-1.788 + spread, y, side * 0.346],
            [-1.775 + spread, y - 0.092 + 0.015 * i, side * (0.49 + spread)],
          ],
          0.0016,
          whisker,
        );
      }
    }

    for (const front of [true, false]) {
      const x = front ? -0.712 : 0.98;
      const z = side * 0.435;
      profiles.push(
        profile([
          [x, 0.112, 0.083, 0.08, z],
          [x, 0.244, 0.176, 0.159, z],
          [x + 0.049, 0.418, 0.211, 0.193, z],
          [x + (front ? 0.07 : -0.07), 0.678, front ? 0.27 : 0.353, 0.235, z],
          [x, 0.97, front ? 0.31 : 0.394, 0.234, z],
          [x, 1.235, 0.227, 0.168, z * 0.88],
          [x, 1.373, 0.05, 0.053, z * 0.75],
        ]),
      );
      const bone = new THREE.Bone();
      bone.position.set(x, 0, z);
      model.add(bone);
      const pad = oval(bone, paw, [-0.049, 0.109, 0], [0.221, 0.109, 0.164]);
      pad.name = 'paw';
      shortFur(pad, brown.color);
      for (let toe = -2; toe <= 2; toe++) {
        const offset = toe * 0.064;
        const end = -0.23 + toe * toe * 0.015;
        oval(bone, paw, [end, 0.078, offset], [0.099, 0.064, 0.049]);
        const nail = oval(
          bone,
          claw,
          [end - 0.09, 0.05, offset],
          [front ? 0.086 : 0.063, 0.024, 0.024],
        );
        nail.rotation.z = 0.31;
      }
      const contact = new THREE.Mesh(shadow, shadowMaterial.clone());
      contact.rotation.x = -Math.PI / 2;
      contact.scale.set(0.55, 0.36, 1);
      contact.position.set(x - 0.09, 0.001, z);
      if (detailed) model.add(contact);
      legs.push({
        bone,
        phase: (side > 0 ? Math.PI : 0) - (front ? Math.PI / 2 : 0),
        contact,
        x,
      });
    }
  }

  model.updateMatrixWorld();
  const skeleton = new THREE.Skeleton([
    body,
    head,
    ...legs.map(({ bone }) => bone),
  ]);
  const geometry = createSurface(
    profiles,
    fur,
    new THREE.Vector3(1.91, 0.947, 0.87).multiplyScalar(detailed ? 1 : 1.24),
    new THREE.Vector3(-0.08, 0.9, 0),
    detailed ? 96 : 20,
  );
  shadeCoat(geometry);
  const coat = bindCoat(geometry, fur, skeleton);
  model.add(coat);
  model.traverse((object) => {
    if (
      object instanceof THREE.Mesh &&
      object.geometry !== shadow &&
      object.material !== fibres
    )
      object.castShadow = true;
  });
  if (detailed) {
    model.add(bindCoat(guardHairs(coat, 120000), fibres, skeleton));
  }
  const positions = geometry.getAttribute('position');
  const rest = detailed ? null : positions.clone();
  const point = new THREE.Vector3();

  function pose(
    time: number,
    stride: number,
    walking: boolean,
    action: Treat | null,
    progress: number,
  ) {
    const pet = action === 'pet' ? Math.sin(progress * Math.PI) : 0;
    const feed = action === 'feed' ? Math.sin(progress * Math.PI) : 0;
    const chew = feed * Math.sin(progress * Math.PI * 12);
    const sway = walking ? Math.sin(stride) : 0;
    body.position.y = walking
      ? 0.025 * Math.cos(2 * stride)
      : 0.008 * Math.sin(2.5 * time);
    body.rotation.x = 0.045 * sway;
    head.rotation.set(
      -0.23 * pet,
      0.32 * pet + 0.055 * sway,
      0.4 * feed - 0.19 * pet + 0.018 * Math.sin(2 * time) + 0.029 * chew,
    );
    jaw.position.y = 0.593 - 0.033 * Math.abs(chew);
    nose.position.y = 0.88 + 0.008 * Math.sin(time * 9);
    apple.visible = action === 'feed' && progress < 0.66;
    apple.position.set(-1.76 + 0.166 * feed, 0.139 + 0.101 * feed, 0);
    apple.scale.setScalar(1 - smoothstep(progress, 0.41, 0.66));
    const blink = Math.max(0, 1 - Math.abs((time % 4.4) - 3.3) * 9);
    for (const eye of eyes) eye.scale.y = 1 - 0.95 * Math.max(blink, pet);
    for (const ear of ears) {
      const side = Math.sign(ear.position.z);
      ear.rotation.set(
        side * (0.39 + 0.4 * pet),
        side * 0.63,
        -0.29 - 0.35 * pet + 0.065 * Math.sin(4 * time + side),
      );
    }
    for (const leg of legs) {
      const phase = stride + leg.phase;
      const lift = walking ? Math.max(0, Math.sin(phase)) ** 2 : 0;
      leg.bone.position.y = 0.125 * lift;
      leg.bone.position.x = leg.x + (walking ? 0.154 * Math.cos(phase) : 0);
      leg.contact.position.x = leg.bone.position.x - 0.09;
      leg.contact.material.opacity = 0.49 * (1 - lift);
    }
    // SVGRenderer reads positions directly rather than running skinning shaders.
    if (rest) {
      model.updateMatrixWorld();
      for (let i = 0; i < positions.count; i++) {
        coat.applyBoneTransform(i, point.fromBufferAttribute(rest, i));
        positions.setXYZ(i, point.x, point.y, point.z);
      }
      geometry.computeVertexNormals();
    }
  }
  return { model, pose };
}
