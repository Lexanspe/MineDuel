import { describe, expect, it, vi } from 'vitest';
import { FeedbackModalController } from '../../apps/web/src/views/feedbackModal';
import {
  isEditableEventTarget,
  isImeComposingKeyEvent,
} from '../../apps/web/src/views/inputGuard';

describe('Input guard & editable key handling', () => {
  it('identifies editable event targets accurately', () => {
    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'textarea' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(
      isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: 'SPAN',
        closest: (selector: string) => (selector === '[contenteditable="true"]' ? {} : null),
      } as unknown as EventTarget),
    ).toBe(true);

    expect(isEditableEventTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    expect(isEditableEventTarget({ tagName: 'CANVAS' } as unknown as EventTarget)).toBe(false);
    expect(isEditableEventTarget({ tagName: 'BODY' } as unknown as EventTarget)).toBe(false);
    expect(isEditableEventTarget(null)).toBe(false);
  });

  it('detects IME composing key events including Android keyCode 229', () => {
    expect(isImeComposingKeyEvent({ isComposing: true, keyCode: 8 })).toBe(true);
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 8 })).toBe(false);
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 13 })).toBe(false);
  });

  it('ignores Backspace, Delete, and Escape inside Feedback textarea without calling preventDefault or overwriting value', () => {
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 390,
      innerHeight: 844,
      addEventListener: (name: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(name) ?? [];
        list.push(fn);
        winListeners.set(name, list);
      },
      removeEventListener: (name: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(name);
        if (!list) return;
        winListeners.set(name, list.filter((f) => f !== fn));
      },
    };

    try {
      const ctrl = new FeedbackModalController({
        apiBaseUrl: 'https://mineduel.local',
        getUiTheme: () => 'clean',
        getMode: () => 'lobby',
        isAnimationsEnabled: () => false,
      });

      const textareaListeners = new Map<string, Array<(ev: unknown) => void>>();
      const countEl = { textContent: '' };
      let currentValue = 'hello world';
      const valueSetter = vi.fn((next: string) => {
        currentValue = next;
      });
      const fakeTextarea = {
        tagName: 'TEXTAREA',
        disabled: false,
        focus: () => {},
        addEventListener: (name: string, fn: (ev: unknown) => void) => {
          const list = textareaListeners.get(name) ?? [];
          list.push(fn);
          textareaListeners.set(name, list);
        },
        get value() {
          return currentValue;
        },
        set value(next: string) {
          valueSetter(next);
        },
      };
      const fakeSlot = {
        innerHTML: '',
        querySelector: (sel: string) => {
          if (sel === '#feedback-message-input') return fakeTextarea;
          if (sel === '#feedback-char-count') return countEl;
          return null;
        },
      } as unknown as HTMLElement;

      ctrl.attach(fakeSlot);
      ctrl.open();
      expect(ctrl.isModalOpen()).toBe(true);

      const dispatchKey = (key: string, target: unknown, isComposing = false, keyCode = 0) => {
        const preventDefault = vi.fn();
        for (const fn of winListeners.get('keydown') ?? []) {
          fn({ key, target, isComposing, keyCode, preventDefault });
        }
        return preventDefault;
      };

      expect(dispatchKey('Backspace', fakeTextarea, false, 8)).not.toHaveBeenCalled();
      expect(dispatchKey('Delete', fakeTextarea, false, 46)).not.toHaveBeenCalled();
      expect(dispatchKey('Escape', fakeTextarea, false, 27)).not.toHaveBeenCalled();
      expect(dispatchKey('Escape', { tagName: 'DIV' }, true, 229)).not.toHaveBeenCalled();
      expect(ctrl.isModalOpen()).toBe(true);

      // Typing / deleting fires input and must never overwrite textarea.value.
      currentValue = 'hello worl';
      for (const fn of textareaListeners.get('input') ?? []) {
        fn({});
      }
      expect(valueSetter).not.toHaveBeenCalled();
      expect(countEl.textContent).toBe('10 / 1000');

      ctrl.destroy();
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });
});
