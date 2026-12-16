import * as THREE from 'three';
import { createHorse, type Treat } from './horse/model';
import {
  camera,
  control,
  controls,
  renderer,
  scene,
  startViewer,
} from './viewer';

const walk = control<HTMLButtonElement>('#walk');
camera.position.set(-3.5, 2.94, 10);
controls.target.set(-0.14, 1.54, 0);
controls.autoRotateSpeed = 6;

const { horse, pose } = createHorse(renderer instanceof THREE.WebGLRenderer);
const sunlight = new THREE.DirectionalLight(0xfff1dc, 2.75);
sunlight.position.set(-3.5, 6, 4);
const rim = new THREE.DirectionalLight(0xffdfb9, 2.4);
rim.position.set(3, 3.8, -5);
scene.add(horse, sunlight, rim);
if (renderer instanceof THREE.WebGLRenderer) {
  scene.add(new THREE.HemisphereLight(0xe9f1ff, 0xe1b999, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  sunlight.castShadow = true;
  sunlight.shadow.mapSize.set(2048, 2048);
  sunlight.shadow.normalBias = 0.008;
  sunlight.shadow.bias = -0.00015;
  sunlight.shadow.radius = 9;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.ShadowMaterial({ opacity: 0.17, color: 0x392516 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
}

let walking = false;
let time = 0;
let stride = 0;
const viewer = startViewer<Treat>({
  width: 5.12,
  height: 3.84,
  actions: { pet: 1.9, feed: 2.7 },
  hold: 'pet',
  resetOnAction: true,
  pose(dt, action, progress) {
    time += dt;
    if (walking && !action) stride += dt * 4.8;
    pose(time, stride, walking && !action, action, progress);
  },
});

walk.addEventListener('click', () => {
  walking = !walking;
  walk.setAttribute('aria-pressed', String(walking));
  if (walking) viewer.setPlaying(true);
  viewer.requestRender();
});
