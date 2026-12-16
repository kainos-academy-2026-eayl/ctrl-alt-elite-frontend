// On narrow screens the admin nav becomes a horizontal strip, so keep the
// current page in view and only fade the edges that have more links behind them.
const nav = document.querySelector<HTMLElement>('[data-admin-nav]');
const pageController = new AbortController();
const pageListenerOptions: AddEventListenerOptions = {
  signal: pageController.signal,
};

document.addEventListener('turbo:before-render', () => pageController.abort(), {
  once: true,
});

function updateEdges(strip: HTMLElement): void {
  const maxScroll = strip.scrollWidth - strip.clientWidth;
  strip.dataset.fadeStart = String(strip.scrollLeft > 4);
  strip.dataset.fadeEnd = String(strip.scrollLeft < maxScroll - 4);
}

if (nav) {
  const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (active && nav.scrollWidth > nav.clientWidth) {
    nav.scrollLeft =
      active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  }
  updateEdges(nav);
  nav.addEventListener('scroll', () => updateEdges(nav), {
    passive: true,
    signal: pageController.signal,
  });
  window.addEventListener(
    'resize',
    () => updateEdges(nav),
    pageListenerOptions,
  );
}

export {};
