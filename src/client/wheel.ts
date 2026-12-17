import './i18n';
import { t } from '../i18n/runtime';
import { AccessDeniedError, SessionExpiredError } from '../util/apiErrors';
import { loginUrl } from '../util/returnPath';
import {
  type ActiveReward,
  getWheelStatus,
  spinWheel,
  timeLeft,
  type WheelStatus,
} from '../util/wheel';

function getElement<T extends Element = HTMLElement>(id: string): T {
  const element = document.querySelector<T>(`#wheel-${id}`);
  if (!element) throw new Error(`Missing wheel element: ${id}`);
  return element;
}

const dialog = getElement<HTMLDialogElement>('dialog');
const opener = getElement<HTMLButtonElement>('open');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function firstVisit(): boolean {
  try {
    const key = 'cae:wheel:shown';
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
    return true;
  } catch (error) {
    console.warn(
      'Cannot remember wheel visits. Use the homepage button.',
      error,
    );
    return false;
  }
}

function dropConfetti(container: HTMLElement): void {
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement('span');
    piece.style.left = `${((i + Math.random()) * 100) / 90}%`;
    piece.style.setProperty('--delay', `${Math.random()}s`);
    piece.style.setProperty('--duration', `${2.4 + Math.random() * 1.2}s`);
    piece.style.setProperty('--spin', `${Math.random() * 900 - 450}deg`);
    piece.addEventListener('animationend', () => piece.remove(), {
      once: true,
    });
    container.append(piece);
  }
}

function setUpCustomer(spin: HTMLButtonElement) {
  const invite = getElement('invite');
  const offer = getElement('offer');
  const notice = getElement('status');
  const retry = getElement('retry');
  const login = getElement<HTMLAnchorElement>('login');
  const face = getElement<SVGSVGElement>('face');
  const win = getElement('win');
  const heading = getElement('win-title');
  const prize = getElement('prize');
  const code = getElement('code');
  const clock = getElement('clock');
  const feedback = getElement('feedback');
  const confetti = getElement('confetti');
  let pending = false;
  let rotation: Animation | undefined;
  let timer: number | undefined;
  let active: ActiveReward | undefined;

  function clearReward(): void {
    rotation?.cancel();
    rotation = undefined;
    window.clearInterval(timer);
    active = undefined;
    code.textContent = '';
    feedback.textContent = '';
    confetti.replaceChildren();
    win.hidden = true;
    invite.hidden = false;
    dialog.classList.remove('has-reward');
    dialog.setAttribute('aria-labelledby', 'wheel-title');
  }

  function expire(): void {
    clearReward();
    void update('expired');
    dialog.querySelector('button')?.focus();
  }

  function reveal(reward: ActiveReward): void {
    if (!dialog.open) return;
    const remaining = timeLeft(reward.expiresAt);
    if (!remaining) {
      if (reward.fromSpin) {
        expire();
      } else {
        notice.textContent = t('js.wheel.expired');
        retry.hidden = false;
      }
      return;
    }

    active = reward;
    const { percent } = reward.sector;
    heading.textContent = t(
      reward.fromSpin ? 'js.wheel.congratulations' : 'js.wheel.reward',
    );
    prize.textContent =
      percent === null
        ? t('js.wheel.delivery')
        : t('js.wheel.discount', { percent });
    prize.classList.toggle('is-delivery', percent === null);
    code.textContent = reward.code;
    clock.textContent = remaining;
    invite.hidden = true;
    win.hidden = false;
    dialog.classList.add('has-reward');
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.scrollTop = 0;
    heading.focus({ preventScroll: true });
    if (reward.fromSpin && !reducedMotion.matches) dropConfetti(confetti);

    timer = window.setInterval(() => {
      const left = timeLeft(reward.expiresAt);
      if (!left) return expire();
      clock.textContent = left;
    }, 1000);
  }

  function showReward(reward: ActiveReward): void {
    if (!reward.fromSpin || reducedMotion.matches) {
      reveal(reward);
      return;
    }
    // Five turns, less the clockwise angle from the pointer to the winning sector.
    rotation = face.animate(
      [
        { transform: 'rotate(0deg)' },
        { transform: `rotate(${5 * 360 - reward.sector.angle}deg)` },
      ],
      {
        duration: 3100,
        endDelay: 350,
        easing: 'cubic-bezier(.17,.64,.15,1)',
        fill: 'forwards',
      },
    );
    rotation.onfinish = () => {
      rotation?.cancel();
      rotation = undefined;
      reveal(reward);
    };
  }

  async function update(action: 'check' | 'spin' | 'expired'): Promise<void> {
    if (pending || rotation) return;
    pending = true;
    const spinning = action === 'spin';
    if (document.activeElement === spin || document.activeElement === retry) {
      dialog.focus({ preventScroll: true });
    }
    spin.hidden = true;
    retry.hidden = true;
    login.hidden = true;
    offer.hidden = true;
    notice.textContent = t(
      spinning ? 'js.wheel.spinning' : 'js.wheel.checking',
    );
    let result: WheelStatus;
    try {
      result = await (spinning ? spinWheel() : getWheelStatus());
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        notice.textContent = t('js.wheel.login');
        login.href = loginUrl('/');
        login.hidden = false;
      } else if (error instanceof AccessDeniedError) {
        notice.textContent = t('js.wheel.denied');
      } else {
        notice.textContent = t('js.wheel.failed');
        retry.hidden = false;
      }
      return;
    } finally {
      pending = false;
    }
    if (!dialog.open) return;
    switch (result.status) {
      case 'READY':
        notice.textContent = action === 'expired' ? t('js.wheel.expired') : '';
        spin.hidden = false;
        offer.hidden = false;
        break;
      case 'RESERVED':
        notice.textContent = t('js.wheel.reserved');
        break;
      case 'REDEEMED':
        notice.textContent = t('js.wheel.redeemed');
        break;
      case 'ACTIVE':
        showReward(result);
        break;
    }
  }

  getElement('copy').addEventListener('click', async () => {
    const reward = active;
    if (!reward) return;
    if (!timeLeft(reward.expiresAt)) return expire();
    try {
      await navigator.clipboard.writeText(reward.code);
      if (active === reward) feedback.textContent = t('js.wheel.copied');
    } catch {
      if (active !== reward) return;
      window.getSelection()?.selectAllChildren(code);
      feedback.textContent = t('js.wheel.copyFailed');
    }
  });

  dialog.addEventListener('close', clearReward);
  spin.addEventListener('click', () => void update('spin'));
  retry.addEventListener('click', () => void update('check'));
  return () => void update('check');
}

const spinButton = dialog.querySelector<HTMLButtonElement>('#wheel-spin');
const checkStatus = spinButton && setUpCustomer(spinButton);

function openWheel(): void {
  dialog.showModal();
  checkStatus?.();
}

opener.addEventListener('click', openWheel);
opener.hidden = false;
dialog.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  dialog.close();
});
window.addEventListener('pagehide', () => dialog.close());
if (firstVisit()) openWheel();
