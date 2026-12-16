import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createJohn } from './john/model';
import {
  camera,
  controls,
  reducedMotion,
  renderer,
  scene,
  startViewer,
} from './viewer';

camera.position.set(1, -0.45, 10);
controls.target.set(0, -1.06, 0);
controls.autoRotateSpeed = 2.5;

const { john, pose } = createJohn(renderer instanceof THREE.WebGLRenderer);
const key = new THREE.DirectionalLight(0xfffaff, 2.1);
key.position.set(-4, 5, 3);
const rim = new THREE.DirectionalLight(0xc8eaff, 3);
rim.position.set(3, 2, -4);
scene.add(john, key, rim);
if (renderer instanceof THREE.WebGLRenderer) {
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.65;
  room.dispose();
  pmrem.dispose();
}

let time = 0;
startViewer({
  width: 3.95,
  height: 5.8,
  actions: { pop: 1.65 },
  hold: 'pop',
  pose(dt, action, progress) {
    if (!action) time += dt;
    pose(time, action ? progress : null, reducedMotion.matches);
  },
});
