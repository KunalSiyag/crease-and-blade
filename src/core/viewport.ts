// Virtual landscape viewport: on touch phones held upright we rotate the whole app 90°
// so the game is always played in widescreen landscape (works on iOS where orientation lock is unsupported).

const coarseMq = typeof window !== 'undefined' ? window.matchMedia('(pointer: coarse)') : null;

export function isForcedLandscape(): boolean {
  return document.documentElement.classList.contains('force-landscape');
}

/** Logical game width (swapped when the app is rotated into landscape). */
export function viewW(): number {
  return isForcedLandscape() ? window.innerHeight : window.innerWidth;
}

/** Logical game height (swapped when the app is rotated into landscape). */
export function viewH(): number {
  return Math.max(1, isForcedLandscape() ? window.innerWidth : window.innerHeight);
}

/** Convert a screen (client) point into the app's un-rotated local coordinates. */
export function toLocal(x: number, y: number): { x: number; y: number } {
  if (!isForcedLandscape()) return { x, y };
  return { x: y, y: window.innerWidth - x };
}

/** Bounding rect of an element expressed in local (un-rotated) coordinates. */
export function localRect(el: Element): { left: number; top: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  if (!isForcedLandscape()) return { left: r.left, top: r.top, width: r.width, height: r.height };
  const a = toLocal(r.left, r.top);
  const b = toLocal(r.right, r.bottom);
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  return { left, top, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Apply / remove the virtual landscape rotation. Returns true when rotated. */
export function syncForcedLandscape(): boolean {
  const html = document.documentElement;
  const isTouchPhone = (coarseMq?.matches ?? false) || navigator.maxTouchPoints > 0;
  const portrait = window.innerHeight > window.innerWidth;
  const optOut = html.dataset.noRotate === '1';
  const rotate = isTouchPhone && portrait && !optOut && Math.min(window.innerWidth, window.innerHeight) < 900;
  html.classList.toggle('force-landscape', rotate);
  const app = document.getElementById('app');
  if (app) {
    if (rotate) {
      app.style.width = `${window.innerHeight}px`;
      app.style.height = `${window.innerWidth}px`;
    } else {
      app.style.width = '';
      app.style.height = '';
    }
  }
  return rotate;
}
