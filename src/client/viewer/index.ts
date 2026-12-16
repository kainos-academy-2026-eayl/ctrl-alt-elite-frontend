import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js';

export function control<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing viewer control: ${selector}`);
  return element;
}

const stage = control<HTMLButtonElement>('.stage');
const toolbar = control('.controls');
const reset = control<HTMLButtonElement>('#reset');
const hint = control('#hint');
const help = hint.textContent;

const canvas = document.createElement('canvas');
const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
export const renderer = context
  ? new THREE.WebGLRenderer({ canvas, context, alpha: true })
  : new SVGRenderer();
export const scene = new THREE.Scene();
export const camera = new THREE.OrthographicCamera(-3, 3, 2, -2, 0.1, 35);
export const controls = new OrbitControls(camera, stage);
controls.enablePan = false;
controls.minPolarAngle = Math.PI / 4;
controls.maxPolarAngle = Math.PI / 2 - 0.055;
controls.minZoom = 0.72;
controls.maxZoom = 2.4;
if (renderer instanceof THREE.WebGLRenderer) {
  renderer.toneMapping = THREE.NeutralToneMapping;
} else {
  scene.add(new THREE.AmbientLight(0xfffaff));
  renderer.setPrecision(2);
}
stage.append(renderer.domElement);

export const reducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)',
);
let playing = !reducedMotion.matches;

interface ViewerOptions<T extends string> {
  width: number;
  height: number;
  actions: Record<T, number>;
  hold: T;
  resetOnAction?: boolean;
  pose: (dt: number, action: T | null, progress: number) => void;
}

export function startViewer<T extends string>(options: ViewerOptions<T>) {
  controls.update();
  controls.saveState();
  let action: T | null = null;
  let elapsed = 0;
  let previous = 0;
  let frame = 0;
  const buttons = new Map<T, HTMLButtonElement>();
  for (const id in options.actions) {
    const button = control<HTMLButtonElement>(`#${id}`);
    buttons.set(id, button);
    button.addEventListener('click', () => interact(id));
  }

  function update(now: number) {
    frame = 0;
    const dt = previous ? Math.min((now - previous) / 1000, 0.1) : 0;
    previous = now;
    if (action) {
      elapsed += dt / options.actions[action];
      if (elapsed >= 1) {
        action = null;
        elapsed = 0;
        for (const button of buttons.values()) button.disabled = false;
        hint.textContent = help;
      }
    }
    controls.autoRotate = playing && !action;
    controls.update(dt);
    options.pose(playing || action ? dt : 0, action, elapsed);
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

  function interact(kind: T) {
    if (action) return;
    action = kind;
    elapsed = 0;
    previous = performance.now();
    for (const button of buttons.values()) button.disabled = true;
    hint.textContent = buttons.get(kind)?.dataset.response ?? '';
    controls.autoRotate = false;
    if (options.resetOnAction) controls.reset();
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
      interact(options.hold);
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
    const bottom = height - toolbar.offsetTop + 5;
    const scale = Math.max(
      options.height / (height - top - bottom),
      options.width / width,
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
  return { setPlaying, requestRender };
}
