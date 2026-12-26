import { CUSTOM_BOARD_LIMITS, getMineCountBounds, type GameMode } from '@minesweeper/protocol';

export interface StepBoundedResult {
  readonly value: number;
  readonly hitBound: 'min' | 'max' | null;
}

export function stepBoundedInteger(
  current: number,
  delta: number,
  min: number,
  max: number,
): StepBoundedResult {
  const safeMin = Math.round(min);
  const safeMax = Math.max(safeMin, Math.round(max));
  const base = Number.isFinite(current) ? Math.round(current) : safeMin;
  const clampedBase = Math.max(safeMin, Math.min(safeMax, base));
  if (delta === 0) {
    return { value: clampedBase, hitBound: null };
  }
  const raw = clampedBase + (delta > 0 ? 1 : -1);
  if (raw < safeMin) {
    return { value: safeMin, hitBound: 'min' };
  }
  if (raw > safeMax) {
    return { value: safeMax, hitBound: 'max' };
  }
  return { value: raw, hitBound: null };
}

export const WHEEL_BOUND_TOAST_MS = 1400;
const WHEEL_BOUND_TOAST_FADE_MS = 180;

export type CustomBoardFieldKey = 'w' | 'h' | 'm';

export interface BindWheelNumberInputsOptions {
  readonly widthInput: HTMLInputElement | null;
  readonly heightInput: HTMLInputElement | null;
  readonly minesInput: HTMLInputElement | null;
  readonly getValues: () => { width: number; height: number; mines: number; mode: GameMode };
  readonly onChange: (next: { width: number; height: number; mines: number }, field: CustomBoardFieldKey) => void;
}

function getOrCreateToast(input: HTMLInputElement): HTMLElement | null {
  const field = input.closest?.('.field') as HTMLElement | null;
  if (!field || typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  let toast = field.querySelector('.field-wheel-toast') as HTMLElement | null;
  if (!toast) {
    toast = document.createElement('span');
    toast.className = 'field-wheel-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.hidden = true;
    field.appendChild(toast);
  }
  return toast;
}

function formatBoundMessage(field: CustomBoardFieldKey, hitBound: 'min' | 'max', bound: number): string {
  if (field === 'w') {
    return hitBound === 'min' ? `Min width is ${bound}` : `Max width is ${bound}`;
  }
  if (field === 'h') {
    return hitBound === 'min' ? `Min height is ${bound}` : `Max height is ${bound}`;
  }
  return hitBound === 'min' ? `Min mines: ${bound}` : `Max mines: ${bound}`;
}

export function bindWheelNumberInputs(opts: BindWheelNumberInputsOptions): () => void {
  const entries: Array<[CustomBoardFieldKey, HTMLInputElement | null]> = [
    ['w', opts.widthInput],
    ['h', opts.heightInput],
    ['m', opts.minesInput],
  ];

  const fadeTimers = new Map<CustomBoardFieldKey, ReturnType<typeof setTimeout>>();
  const hideTimers = new Map<CustomBoardFieldKey, ReturnType<typeof setTimeout>>();
  const cleanups: Array<() => void> = [];

  const clearFieldTimers = (field: CustomBoardFieldKey): void => {
    const fade = fadeTimers.get(field);
    if (fade !== undefined) {
      clearTimeout(fade);
      fadeTimers.delete(field);
    }
    const hide = hideTimers.get(field);
    if (hide !== undefined) {
      clearTimeout(hide);
      hideTimers.delete(field);
    }
  };

  const showBoundToast = (field: CustomBoardFieldKey, input: HTMLInputElement, msg: string): void => {
    const toast = getOrCreateToast(input);
    if (!toast) return;
    clearFieldTimers(field);
    toast.textContent = msg;
    toast.hidden = false;
    toast.classList.remove('is-fading');
    fadeTimers.set(
      field,
      setTimeout(() => {
        fadeTimers.delete(field);
        toast.classList.add('is-fading');
      }, Math.max(0, WHEEL_BOUND_TOAST_MS - WHEEL_BOUND_TOAST_FADE_MS)),
    );
    hideTimers.set(
      field,
      setTimeout(() => {
        hideTimers.delete(field);
        toast.hidden = true;
        toast.classList.remove('is-fading');
      }, WHEEL_BOUND_TOAST_MS),
    );
  };

  for (const [field, input] of entries) {
    if (!input) continue;
    const onWheel = (ev: Event): void => {
      const wheelEv = ev as WheelEvent;
      if (!wheelEv.deltaY) return;
      wheelEv.preventDefault();
      const delta = wheelEv.deltaY < 0 ? 1 : -1;
      const cur = opts.getValues();
      const parsed = Number(input.value);
      const currentVal = Number.isFinite(parsed) && input.value !== ''
        ? parsed
        : field === 'w'
          ? cur.width
          : field === 'h'
            ? cur.height
            : cur.mines;

      let nextW = cur.width;
      let nextH = cur.height;
      let nextM = cur.mines;
      let min = 0;
      let max = 0;
      if (field === 'w') {
        min = CUSTOM_BOARD_LIMITS.minWidth;
        max = CUSTOM_BOARD_LIMITS.maxWidth;
      } else if (field === 'h') {
        min = CUSTOM_BOARD_LIMITS.minHeight;
        max = CUSTOM_BOARD_LIMITS.maxHeight;
      } else {
        const bounds = getMineCountBounds(cur.width, cur.height, cur.mode);
        min = bounds.minMines;
        max = bounds.maxMines;
      }

      const step = stepBoundedInteger(currentVal, delta, min, max);
      if (field === 'w') nextW = step.value;
      else if (field === 'h') nextH = step.value;
      else nextM = step.value;

      const prevValue = field === 'w' ? cur.width : field === 'h' ? cur.height : cur.mines;
      let minesClamped = false;
      if (field === 'w' || field === 'h') {
        const bounds = getMineCountBounds(nextW, nextH, cur.mode);
        const clampedM = Math.max(bounds.minMines, Math.min(bounds.maxMines, nextM));
        if (clampedM !== nextM) {
          nextM = clampedM;
          minesClamped = true;
        }
      }

      if (step.value !== prevValue || input.value !== String(step.value) || minesClamped) {
        input.value = String(step.value);
        if (minesClamped && opts.minesInput) {
          opts.minesInput.value = String(nextM);
        }
        opts.onChange({ width: nextW, height: nextH, mines: nextM }, field);
      }

      if (step.hitBound !== null) {
        const boundVal = step.hitBound === 'min' ? min : max;
        showBoundToast(field, input, formatBoundMessage(field, step.hitBound, boundVal));
      }
    };

    input.addEventListener('wheel', onWheel, { passive: false });
    cleanups.push(() => {
      input.removeEventListener('wheel', onWheel);
      clearFieldTimers(field);
    });
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}
