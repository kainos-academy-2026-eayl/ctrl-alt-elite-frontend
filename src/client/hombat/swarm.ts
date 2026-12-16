import * as THREE from 'three';
import { createJohn } from '../john/model';
import { createBalloonPhysics } from './physics';

// Bend one tube per string in place rather than rebuilding geometry every frame.
function createCord(points: THREE.Vector3[]) {
  const sides = 6;
  const geometry = new THREE.CylinderGeometry(
    0.012,
    0.012,
    1,
    sides,
    points.length - 1,
    true,
  );
  const vertices = geometry.getAttribute('position');
  const rest = vertices.clone();
  const cord = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: 0x171327 }),
  );
  cord.frustumCulled = false;

  const centre = new THREE.Vector3();
  const offset = new THREE.Vector3();
  function bend(knot: THREE.Vector3) {
    // Distribute the off-centre knot's rotation along the string, not just its tip.
    const end = points.at(-1);
    if (!end) throw new Error('Missing balloon tether');
    offset.subVectors(knot, end);
    points.forEach((point, i) => {
      centre.copy(point).addScaledVector(offset, i / (points.length - 1));
      for (let j = 0; j <= sides; j++) {
        const k = (points.length - 1 - i) * (sides + 1) + j;
        vertices.setXYZ(
          k,
          centre.x + rest.getX(k),
          centre.y,
          centre.z + rest.getZ(k),
        );
      }
    });
    vertices.needsUpdate = true;
  }
  return { cord, bend };
}

export function createSwarm(detailed: boolean, body: THREE.Bone) {
  const swarm = new THREE.Group();
  const pins = [
    new THREE.Vector3(-0.62, 1.64, 0),
    new THREE.Vector3(-0.08, 1.99, 0),
    new THREE.Vector3(0.65, 2.18, 0),
  ];
  const anchors = pins.map((point) => point.clone());
  const physics = createBalloonPhysics(anchors);
  const balloons = physics.balloons.map((state, index) => {
    const { john, balloon, knot, pose } = createJohn(detailed);
    balloon.name = 'John';
    const { cord, bend } = createCord(state.string);
    john.scale.setScalar(state.scale);
    swarm.add(john, cord);
    const attachment = new THREE.Vector3();

    function draw(yaw: number, pop: number | null, reducedMotion: boolean) {
      const progress = pop === null ? null : (pop - index * 0.08) / 0.84;
      pose(
        progress !== null && progress >= 0 && progress < 1 ? progress : null,
        reducedMotion,
      );
      john.position.copy(state.position);
      // They keep staring at the viewer, even from behind the animal.
      const anchor = state.string[0];
      const tilt = anchor
        ? (anchor.x - state.position.x) * Math.cos(yaw) +
          (state.position.z - anchor.z) * Math.sin(yaw)
        : 0;
      john.rotation.set(0, yaw, tilt * 0.24, 'YXZ');
      cord.visible = balloon.visible;
      if (cord.visible) {
        attachment
          .copy(knot.position)
          .multiplyScalar(state.scale * balloon.scale.x)
          .applyQuaternion(john.quaternion)
          .add(john.position);
        bend(attachment);
      }
    }
    return draw;
  });

  const direction = new THREE.Vector3();
  let blowing = false;
  function update(
    camera: THREE.Camera,
    dt: number,
    walking: boolean,
    gust: boolean,
    pop: number | null,
    reducedMotion: boolean,
  ) {
    body.updateMatrix();
    anchors.forEach((anchor, i) => {
      const pin = pins[i];
      if (pin) anchor.copy(pin).applyMatrix4(body.matrix);
    });
    if (gust && !blowing && !reducedMotion) physics.gust();
    blowing = gust;
    physics.advance(dt, anchors, walking);
    camera.getWorldDirection(direction);
    const yaw = Math.atan2(-direction.x, -direction.z);
    for (const draw of balloons) draw(yaw, pop, reducedMotion);
  }

  return { swarm, update };
}
