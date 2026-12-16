import './i18n';
import { t } from '../i18n/runtime';
import { initAstra, launchEasterEgg } from './easterEgg';
import { type HeaderScrollState, nextHeaderState } from './headerScroll';
import { createKeySequence, KONAMI_CODE } from './keySequence';

const pageController = new AbortController();
const pageListenerOptions: AddEventListenerOptions = {
  signal: pageController.signal,
};
document.addEventListener('turbo:before-render', () => pageController.abort(), {
  once: true,
});
initAstra();

const currentYear = document.querySelector('[data-current-year]');

if (currentYear) {
  currentYear.textContent = String(new Date().getFullYear());
}

const dropdowns = Array.from(
  document.querySelectorAll<HTMLDetailsElement>('[data-nav-dropdown]'),
);

function closeDropdowns(except?: HTMLDetailsElement): HTMLDetailsElement[] {
  const closed: HTMLDetailsElement[] = [];
  for (const dropdown of dropdowns) {
    if (dropdown !== except && dropdown.hasAttribute('open')) {
      dropdown.removeAttribute('open');
      closed.push(dropdown);
    }
  }
  return closed;
}

for (const dropdown of dropdowns) {
  dropdown.addEventListener(
    'toggle',
    () => {
      if (dropdown.open) closeDropdowns(dropdown);
    },
    pageListenerOptions,
  );
}

document.addEventListener(
  'click',
  (event) => {
    for (const dropdown of dropdowns) {
      if (!(event.target instanceof Node) || !dropdown.contains(event.target)) {
        dropdown.removeAttribute('open');
      }
    }
  },
  pageListenerOptions,
);

// The menu button is a checkbox, so it works without this script; the script
// only adds closing with Escape.
const navToggle = document.querySelector<HTMLInputElement>('[data-nav-toggle]');

document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape') return;
    const [closed] = closeDropdowns();
    if (closed) {
      closed.querySelector('summary')?.focus();
      return;
    }
    if (navToggle?.checked) {
      navToggle.checked = false;
      navToggle.focus();
    }
  },
  pageListenerOptions,
);

// The header stays put while its menu is open or anything in it has focus, so
// keyboard users never tab into a hidden header.
const siteHeader = document.querySelector<HTMLElement>('.site-header');

if (siteHeader) {
  let headerState: HeaderScrollState = {
    hidden: false,
    anchorY: window.scrollY,
  };
  let frameQueued = false;

  const headerInUse = () =>
    navToggle?.checked === true ||
    dropdowns.some((dropdown) => dropdown.open) ||
    siteHeader.contains(document.activeElement);

  const applyHeaderState = (next: HeaderScrollState) => {
    headerState = next;
    siteHeader.classList.toggle('is-hidden', next.hidden);
  };

  window.addEventListener(
    'scroll',
    () => {
      if (frameQueued) return;
      frameQueued = true;
      requestAnimationFrame(() => {
        frameQueued = false;
        const scrollY = window.scrollY;
        applyHeaderState(
          headerInUse()
            ? { hidden: false, anchorY: scrollY }
            : nextHeaderState(headerState, scrollY, siteHeader.offsetHeight),
        );
      });
    },
    { passive: true, signal: pageController.signal },
  );

  siteHeader.addEventListener(
    'focusin',
    () => {
      applyHeaderState({ hidden: false, anchorY: window.scrollY });
    },
    pageListenerOptions,
  );
}

// Keyboard shortcuts: "/" jumps to search; Ctrl+Alt+E or the Konami code
// starts the easter egg. None of them fire while typing in a field.
const searchInput = document.querySelector<HTMLInputElement>('#search-input');
const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest('input, textarea, select') !== null);
const konamiCode = createKeySequence(KONAMI_CODE);

document.addEventListener(
  'keydown',
  (event) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) return;
    const konamiComplete = konamiCode(event.key);
    if (
      event.key === '/' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const searchInput =
        document.querySelector<HTMLInputElement>('#search-input');
      if (!searchInput) return;
      event.preventDefault();
      // On small screens the search box sits inside the closed menu.
      if (navToggle && searchInput.offsetParent === null)
        navToggle.checked = true;
      searchInput.focus();
      return;
    }
    if (
      konamiComplete ||
      (event.ctrlKey && event.altKey && event.code === 'KeyE')
    ) {
      launchEasterEgg();
    }
  },
  pageListenerOptions,
);
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || isTypingTarget(event.target)) return;
  const konamiComplete = konamiCode(event.key);
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (!searchInput) return;
    event.preventDefault();
    // On small screens the search box sits inside the closed menu.
    if (navToggle && searchInput.offsetParent === null)
      navToggle.checked = true;
    searchInput.focus();
    return;
  }
  if (
    konamiComplete ||
    (event.ctrlKey && event.altKey && event.code === 'KeyE')
  ) {
    launchEasterEgg();
  }
});

// Dark mode button (_siteNav.njk). Switches in place, cross-fading where the
// browser supports it, and saves the choice through /preferences so the
// server renders the next page in that theme.
const themeForm = document.querySelector<HTMLFormElement>(
  '[data-theme-toggle-form]',
);
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const isDarkTheme = () => {
  const chosen = document.documentElement.dataset.theme;
  return chosen ? chosen === 'dark' : darkScheme.matches;
};

function syncThemeToggle(): void {
  const dark = isDarkTheme();
  themeForm
    ?.querySelector('[data-theme-toggle]')
    ?.setAttribute('aria-pressed', String(dark));
  const next = themeForm?.querySelector<HTMLInputElement>('[data-theme-next]');
  if (next) next.value = dark ? 'light' : 'dark';
}

function applyTheme(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', theme);
  const select = document.querySelector<HTMLSelectElement>(
    '[data-theme-select]',
  );
  if (select) select.value = theme;
  // Saves the choice like the preferences form does; the redirect it sends
  // back is not followed, as the page has already switched.
  fetch('/preferences', {
    method: 'POST',
    body: new URLSearchParams({ theme }),
    redirect: 'manual',
  }).catch((error: unknown) => {
    console.warn('Unable to save the colour theme:', error);
  });
  syncThemeToggle();
}

if (themeForm) {
  syncThemeToggle();
  darkScheme.addEventListener('change', syncThemeToggle, pageListenerOptions);
  themeForm.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      const theme = isDarkTheme() ? 'light' : 'dark';
      if (document.startViewTransition && !reducedMotion.matches) {
        // The browser may skip the cross-fade (for example on a quick second
        // click); the theme still changes, so that is not an error.
        document
          .startViewTransition(() => applyTheme(theme))
          .ready.catch(() => {});
      } else {
        applyTheme(theme);
      }
    },
    pageListenerOptions,
  );
}

// Page transitions (motion.css): name the tile image for the product page
// being opened, or returned from, so the browser glides it into place.
function productTileImage(url: string | undefined): HTMLElement | null {
  if (!url) return null;
  const path = new URL(url).pathname;
  if (!path.startsWith('/products/')) return null;
  const links = document.querySelectorAll<HTMLAnchorElement>(
    'a.product-image-link, a.product-image-wrap',
  );
  for (const link of links) {
    if (link.pathname === path) return link.querySelector('img');
  }
  return null;
}

function nameDuringTransition(
  image: HTMLElement | null,
  transition: ViewTransition | null,
): void {
  if (!image || !transition) return;
  image.style.viewTransitionName = 'product-image';
  transition.finished.finally(() => {
    image.style.viewTransitionName = '';
  });
}

window.addEventListener(
  'pageswap',
  (event) => {
    nameDuringTransition(
      productTileImage(event.activation?.entry.url ?? undefined),
      event.viewTransition,
    );
  },
  pageListenerOptions,
);

window.addEventListener(
  'pagereveal',
  (event) => {
    const from =
      'navigation' in window
        ? (navigation.activation?.from?.url ?? undefined)
        : undefined;
    nameDuringTransition(productTileImage(from), event.viewTransition);
  },
  pageListenerOptions,
);
const accountMenu = document.querySelector<HTMLDetailsElement>(
  '[data-account-menu]',
);

async function loadAccountProfile(): Promise<void> {
  const image = document.querySelector<HTMLImageElement>(
    '[data-account-image]',
  );
  const fallback = document.querySelector<SVGElement>(
    '[data-account-fallback]',
  );
  const label = accountMenu?.querySelector<HTMLElement>('.account-name');
  const summary = accountMenu?.querySelector('summary');
  const error = accountMenu?.querySelector<HTMLElement>(
    '[data-account-profile-error]',
  );
  if (!image || !fallback || !label || !summary || !error) return;

  const showError = () => {
    image.hidden = true;
    fallback.removeAttribute('hidden');
    error.hidden = false;
  };
  image.addEventListener(
    'load',
    () => {
      image.hidden = false;
      fallback.setAttribute('hidden', '');
    },
    pageListenerOptions,
  );
  image.addEventListener(
    'error',
    () => {
      console.warn('Unable to display the saved account picture.');
      showError();
    },
    pageListenerOptions,
  );
  try {
    const response = await fetch('/api/profile', {
      cache: 'no-store',
      signal: AbortSignal.any([
        pageController.signal,
        AbortSignal.timeout(10_000),
      ]),
    });
    if (!response.ok)
      throw new Error(`Profile API returned ${response.status}.`);
    const profile: unknown = await response.json();
    if (
      typeof profile !== 'object' ||
      profile === null ||
      !('username' in profile) ||
      (profile.username !== null && typeof profile.username !== 'string') ||
      !('firstName' in profile) ||
      typeof profile.firstName !== 'string' ||
      !('lastName' in profile) ||
      typeof profile.lastName !== 'string' ||
      !('hasPhoto' in profile) ||
      typeof profile.hasPhoto !== 'boolean'
    ) {
      throw new Error('The saved account profile has an unexpected shape.');
    }
    const name =
      profile.username || `${profile.firstName} ${profile.lastName}`.trim();
    label.textContent = name;
    summary.setAttribute('aria-label', `${name} options`);
    if (profile.hasPhoto) image.src = '/api/profile/photo';
  } catch (failure) {
    if (pageController.signal.aborted) return;
    console.error('Unable to load the account profile:', failure);
    showError();
  }
}

function profileControl<T extends Element>(selector: string): T {
  const control = document.querySelector<T>(selector);
  if (!control) throw new Error(`Missing profile control: ${selector}`);
  return control;
}

function initialiseProfilePhoto(): void {
  const editor = document.querySelector<HTMLElement>(
    '[data-profile-photo-editor]',
  );
  if (!editor?.querySelector('[data-profile-photo-upload]')) return;
  const input = profileControl<HTMLInputElement>('#profile-picture');
  const upload = profileControl<HTMLButtonElement>(
    '[data-profile-photo-upload]',
  );
  const remove = profileControl<HTMLButtonElement>(
    '[data-profile-photo-remove]',
  );
  const status = profileControl<HTMLElement>('[data-profile-photo-status]');
  const error = profileControl<HTMLElement>('[data-profile-photo-error]');
  const image = profileControl<HTMLImageElement>('[data-profile-image]');
  const fallback = profileControl<SVGElement>('[data-profile-fallback]');
  let hasPhoto = editor.dataset.hasPhoto === 'true';
  let preview: string | null = null;
  let validSelection = false;
  let busy = false;

  const releasePreview = () => {
    if (preview) URL.revokeObjectURL(preview);
    preview = null;
  };
  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
    status.textContent = '';
  };
  const showSaved = () => {
    releasePreview();
    image.alt = t('js.photo.alt');
    image.hidden = !hasPhoto;
    fallback.toggleAttribute('hidden', hasPhoto);
    if (hasPhoto) image.src = `/api/profile/photo?v=${Date.now()}`;
    else image.removeAttribute('src');
  };
  image.addEventListener(
    'error',
    () => {
      image.hidden = true;
      fallback.removeAttribute('hidden');
      validSelection = false;
      upload.disabled = true;
      showError(t('js.photo.cannotDisplay'));
    },
    pageListenerOptions,
  );
  if (image.hasAttribute('src') && image.complete && image.naturalWidth === 0) {
    image.hidden = true;
    fallback.removeAttribute('hidden');
    showError(t('js.photo.cannotDisplaySaved'));
  }
  input.addEventListener(
    'change',
    () => {
      error.hidden = true;
      status.textContent = '';
      validSelection = false;
      upload.disabled = true;
      showSaved();
      const file = input.files?.[0];
      if (!file) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        showError(t('js.photo.wrongType'));
        return;
      }
      if (file.size === 0 || file.size > 20 * 1024 * 1024) {
        showError(t('js.photo.tooLarge'));
        return;
      }
      preview = URL.createObjectURL(file);
      image.src = preview;
      image.alt = t('js.photo.previewAlt');
      image.hidden = false;
      fallback.setAttribute('hidden', '');
      validSelection = true;
      upload.disabled = busy;
      status.textContent = t('js.photo.previewOnly');
    },
    pageListenerOptions,
  );

  async function changePhoto(method: 'PUT' | 'DELETE'): Promise<void> {
    const file = input.files?.[0];
    if (busy || (method === 'PUT' && (!file || !validSelection))) return;
    busy = true;
    input.disabled = true;
    upload.disabled = true;
    remove.disabled = true;
    error.hidden = true;
    status.textContent =
      method === 'PUT' ? t('js.photo.uploading') : t('js.photo.removing');
    try {
      const response = await fetch('/api/profile/photo', {
        method,
        ...(method === 'PUT' && file
          ? {
              headers: { 'Content-Type': file.type },
              body: file,
            }
          : {}),
        signal: AbortSignal.any([
          pageController.signal,
          AbortSignal.timeout(30_000),
        ]),
      });
      if (response.status === 401 || response.status === 403) {
        window.location.assign('/login');
        return;
      }
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === 'object' &&
          result !== null &&
          'message' in result &&
          typeof result.message === 'string'
            ? result.message
            : t('js.photo.failed');
        throw new Error(message);
      }
      if (
        typeof result !== 'object' ||
        result === null ||
        !('hasPhoto' in result) ||
        typeof result.hasPhoto !== 'boolean'
      ) {
        throw new Error('The picture API returned an unexpected response.');
      }
      hasPhoto = result.hasPhoto;
      validSelection = false;
      input.value = '';
      remove.hidden = !hasPhoto;
      showSaved();
      status.textContent =
        method === 'PUT' ? t('js.photo.saved') : t('js.photo.removed');
    } catch (failure) {
      if (pageController.signal.aborted) return;
      showError(
        failure instanceof Error ? failure.message : t('js.photo.failed'),
      );
    } finally {
      busy = false;
      input.disabled = false;
      upload.disabled = !validSelection;
      remove.disabled = false;
    }
  }

  upload.addEventListener(
    'click',
    () => void changePhoto('PUT'),
    pageListenerOptions,
  );
  remove.addEventListener(
    'click',
    () => void changePhoto('DELETE'),
    pageListenerOptions,
  );
  pageController.signal.addEventListener('abort', releasePreview, {
    once: true,
  });
  window.addEventListener('pagehide', releasePreview, pageListenerOptions);
}

void loadAccountProfile();
initialiseProfilePhoto();
