const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;

/**
 * Place a position: fixed menu under its trigger and flip it above when there is no room below.
 * align 'end' lines up the right edges (Chép ▾), 'start' the left edges (Hãng khác ▾).
 * Returns false when the trigger has left the viewport.
 */
export function placeMenu(menu, trigger, align = 'end') {
  if (!menu || !trigger) return true;
  const anchor = trigger.getBoundingClientRect();
  if (anchor.bottom < 0 || anchor.top > window.innerHeight) return false;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let top = anchor.bottom + TRIGGER_GAP;
  let placement = 'bottom';
  if (top + height > window.innerHeight - VIEWPORT_MARGIN && anchor.top - TRIGGER_GAP - height >= VIEWPORT_MARGIN) {
    top = anchor.top - TRIGGER_GAP - height;
    placement = 'top';
  }
  const preferred = align === 'start' ? anchor.left : anchor.right - width;
  const left = Math.min(preferred, window.innerWidth - width - VIEWPORT_MARGIN);
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(Math.max(VIEWPORT_MARGIN, left))}px`;
  menu.dataset.placement = placement;
  menu.dataset.placed = 'true';
  return true;
}
