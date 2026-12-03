// Decides whether the sticky header hides (scrolling down) or shows (scrolling
// up). Kept free of DOM types so it can be unit tested in Node.

export interface HeaderScrollState {
  hidden: boolean;
  // Scroll position at the last change, so slow scrolling still adds up.
  anchorY: number;
}

// Ignores small movements such as trackpad jitter.
export const HEADER_SCROLL_THRESHOLD = 8;

export function nextHeaderState(
  state: HeaderScrollState,
  scrollY: number,
  headerHeight: number,
): HeaderScrollState {
  if (scrollY <= headerHeight) return { hidden: false, anchorY: scrollY };
  const delta = scrollY - state.anchorY;
  if (Math.abs(delta) < HEADER_SCROLL_THRESHOLD) return state;
  return { hidden: delta > 0, anchorY: scrollY };
}
