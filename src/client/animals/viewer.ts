import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js';
import type { Treat } from './parts';

type Action = Treat | 'pop';

function control<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing animal control: ${selector}`);
  return element;
}

type Animal = {
  model: THREE.Group;
  pose(
    time: number,
    stride: number,
    walking: boolean,
    action: Treat | null,
    progress: number,
    frame: {
      camera: THREE.Camera;
      dt: number;
      pop: number | null;
      reducedMotion: boolean;
    },
  ): void;
};

export function showAnimal(
  createModel: (detailed: boolean) => Animal,
  view: {
    target: THREE.Vector3Tuple;
    camera: THREE.Vector3Tuple;
    height: number;
    width: number;
  },
) {
  const stage = control<HTMLButtonElement>('.animal');
  const walk = control<HTMLButtonElement>('#walk');
  const pet = control<HTMLButtonElement>('#pet');
  const feed = control<HTMLButtonElement>('#feed');
  const pop = document.querySelector<HTMLButtonElement>('#pop');
  const reset = control<HTMLButtonElement>('#reset');
  const hint = control('#hint');

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  const renderer = context
    ? new THREE.WebGLRenderer({ canvas, context, alpha: true })
    : new SVGRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-3, 3, 2, -2, 0.1, 35);
  camera.position.set(...view.camera);
  const controls = new OrbitControls(camera, stage);
  controls.target.set(...view.target);
  controls.enablePan = false;
  controls.minPolarAngle = Math.PI / 4;
  controls.maxPolarAngle = Math.PI / 2 - 0.055;
  controls.minZoom = 0.72;
  controls.maxZoom = 2.4;
  controls.autoRotateSpeed = 6;
  controls.update();
  controls.saveState();

  const { model, pose } = createModel(Boolean(context));
  const sunlight = new THREE.DirectionalLight(0xfff1dc, 2.75);
  sunlight.position.set(-3.5, 6, 4);
  const rim = new THREE.DirectionalLight(0xffdfb9, 2.4);
  rim.position.set(3, 3.8, -5);
  scene.add(model, sunlight, rim);
  if (renderer instanceof THREE.WebGLRenderer) {
    scene.add(new THREE.HemisphereLight(0xe9f1ff, 0xe1b999, 1.75));
    renderer.toneMapping = THREE.NeutralToneMapping;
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
  } else {
    scene.add(new THREE.AmbientLight(0xfffaff));
    renderer.setPrecision(2);
  }
  stage.append(renderer.domElement);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !reducedMotion.matches;
  let walking = false;
  let action: Action | null = null;
  let elapsed = 0;
  let time = 0;
  let stride = 0;
  let previous = 0;
  let frame = 0;

  function update(now: number) {
    frame = 0;
    const dt = previous
      ? THREE.MathUtils.clamp((now - previous) / 1000, 0, 0.1)
      : 0;
    previous = now;
    const animationDt = playing || (action && action !== 'pop') ? dt : 0;
    time += animationDt;
    if (action) {
      elapsed += dt / (action === 'feed' ? 2.7 : 1.9);
      if (elapsed >= 1) {
        action = null;
        elapsed = 0;
        pet.disabled = feed.disabled = false;
        if (pop) pop.disabled = false;
        hint.textContent = hint.dataset.help ?? '';
      }
    }
    const moving = walking && (!action || action === 'pop');
    if (moving && playing) stride += dt * 4.8;
    controls.autoRotate = playing && !action;
    controls.update(dt);
    pose(time, stride, moving, action === 'pop' ? null : action, elapsed, {
      camera,
      dt: animationDt,
      pop: action === 'pop' ? elapsed : null,
      reducedMotion: reducedMotion.matches,
    });
    renderer.render(scene, camera);
    if (renderer instanceof SVGRenderer)
      renderer.domElement.style.backgroundColor = '';
    if (playing || action) requestRender();
  }

  function requestRender() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function setPlaying(active: boolean) {
    playing = active;
    controls.autoRotate = active && !action;
    stage.setAttribute('aria-pressed', String(active));
    requestRender();
  }

  function interact(kind: Action, button: HTMLButtonElement) {
    if (action) return;
    action = kind;
    elapsed = 0;
    previous = performance.now();
    pet.disabled = feed.disabled = true;
    if (pop) pop.disabled = true;
    hint.textContent = button.dataset.response ?? '';
    controls.autoRotate = false;
    if (kind !== 'pop') controls.reset();
    requestRender();
  }

  // A pointer release after a drag, pinch or long press also generates a click.
  let tap = false;
  let startX = 0;
  let startY = 0;
  let hold = 0;
  function cancelTap() {
    tap = false;
    clearTimeout(hold);
  }
  stage.addEventListener('pointerdown', (event) => {
    cancelTap();
    if (!event.isPrimary || event.button !== 0) return;
    tap = true;
    startX = event.clientX;
    startY = event.clientY;
    hold = window.setTimeout(() => {
      cancelTap();
      interact('pet', pet);
    }, 550);
  });
  stage.addEventListener('pointermove', (event) => {
    if (tap && Math.hypot(event.clientX - startX, event.clientY - startY) > 5) {
      cancelTap();
      setPlaying(false);
    }
  });
  stage.addEventListener('pointerup', () => clearTimeout(hold));
  stage.addEventListener('pointercancel', cancelTap);
  stage.addEventListener('contextmenu', (event) => event.preventDefault());
  stage.addEventListener('click', (event) => {
    if (event.detail === 0 || tap) setPlaying(!playing);
    cancelTap();
  });
  stage.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case 'ArrowLeft':
        controls.rotateLeft(0.15);
        break;
      case 'ArrowRight':
        controls.rotateLeft(-0.15);
        break;
      case 'ArrowUp':
        controls.rotateUp(0.1);
        break;
      case 'ArrowDown':
        controls.rotateUp(-0.1);
        break;
      case '+':
      case '=':
        controls.dollyIn(0.85);
        break;
      case '-':
        controls.dollyOut(0.85);
        break;
      default:
        return;
    }
    event.preventDefault();
    setPlaying(false);
  });
  controls.addEventListener('change', requestRender);
  walk.addEventListener('click', () => {
    walking = !walking;
    walk.setAttribute('aria-pressed', String(walking));
    if (walking) setPlaying(true);
    requestRender();
  });
  pet.addEventListener('click', () => interact('pet', pet));
  feed.addEventListener('click', () => interact('feed', feed));
  pop?.addEventListener('click', () => interact('pop', pop));
  reset.addEventListener('click', () => {
    controls.reset();
    requestRender();
  });
  reducedMotion.addEventListener('change', () =>
    setPlaying(!reducedMotion.matches),
  );
  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    // Keep the canvas full-resolution while framing the model above the controls.
    const top = height < 480 ? 0 : 48;
    const bottom = height - walk.offsetTop + 10;
    const scale = Math.max(
      view.height / (height - top - bottom),
      view.width / width,
    );
    const centre = (height + top - bottom) / 2;
    camera.top = centre * scale;
    camera.bottom = (centre - height) * scale;
    camera.right = (width * scale) / 2;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
    if (renderer instanceof THREE.WebGLRenderer) {
      // Supersample up to UHD, but don't allocate an 8K framebuffer on Retina.
      const ratio = Math.min(
        Math.max(window.devicePixelRatio, 2),
        3840 / Math.max(width, height),
        Math.sqrt((3840 * 2160) / (width * height)),
      );
      renderer.setDrawingBufferSize(width, height, ratio);
    } else {
      renderer.setSize(width, height);
    }
    requestRender();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  observer.observe(hint);
  setPlaying(playing);
}
