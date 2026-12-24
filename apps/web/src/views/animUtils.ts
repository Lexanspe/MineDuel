/**
 * Lightweight DOM micro-animation helpers for non-blocking CSS feedback.
 * Never mutates game state or delays input handling.
 */
export function triggerAnimClass(el: Element | null, cls: string, enabled: boolean): void {
  if (!el || !enabled) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

/**
 * Sets element text immediately and flashes `cls` when a non-empty value changes.
 */
export function flashTextIfChanged(
  el: Element | null,
  nextText: string,
  cls: string,
  enabled: boolean,
): boolean {
  if (!el) return false;
  const prev = el.textContent ?? '';
  if (prev === nextText) return false;
  el.textContent = nextText;
  if (prev !== '' && enabled) {
    triggerAnimClass(el, cls, true);
    return true;
  }
  return false;
}
