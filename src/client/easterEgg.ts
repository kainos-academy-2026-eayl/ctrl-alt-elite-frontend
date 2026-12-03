// Ctrl+Alt+E (or the Konami code) easter egg: keycaps rain down the screen and
// the logo keys light up. Purely decorative, so it is hidden from assistive
// technology; with reduced motion only the logo lights up.

const KEY_LABELS = [
  'Ctrl',
  'Alt',
  'Elite',
  'Esc',
  'Tab',
  'Shift',
  'Enter',
  'Del',
  'F5',
  'Fn',
  '⌘',
  '/',
];
const KEY_COUNT = 30;
// Longest delay (1.2s) plus longest fall (2.8s), with a little to spare.
const EFFECT_MS = 4200;

let running = false;

export function launchEasterEgg(): void {
  if (running) return;
  running = true;

  const brand = document.querySelector('.brand');
  brand?.classList.add('is-elite');

  let rain: HTMLElement | null = null;
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    rain = document.createElement('div');
    rain.className = 'key-rain';
    rain.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < KEY_COUNT; index += 1) {
      const label = KEY_LABELS[index % KEY_LABELS.length] ?? 'Ctrl';
      const key = document.createElement('span');
      key.className =
        label === 'Elite' ? 'key-rain-key is-accent' : 'key-rain-key';
      key.textContent = label;
      key.style.setProperty('--x', `${Math.random() * 95}%`);
      key.style.setProperty('--delay', `${Math.random() * 1.2}s`);
      key.style.setProperty('--duration', `${1.6 + Math.random() * 1.2}s`);
      key.style.setProperty(
        '--spin',
        `${Math.round(Math.random() * 360 - 180)}deg`,
      );
      rain.append(key);
    }
    document.body.append(rain);
  }

  window.setTimeout(() => {
    rain?.remove();
    brand?.classList.remove('is-elite');
    running = false;
  }, EFFECT_MS);
}
