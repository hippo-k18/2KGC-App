import { describe, expect, it, vi } from 'vitest';

import { dismissResponder } from './dismiss-keyboard-core';

describe('dismissResponder', () => {
  it('claims no touch while the keyboard is down, so it never blocks a scroll view below it', () => {
    // T504: an ancestor that is the JS responder makes every scroll view
    // under it refuse to scroll (RCTScrollViewComponentView
    // _shouldDisableScrollInteraction), so with no keyboard it must not claim.
    const r = dismissResponder({ keyboardVisible: () => false, dismiss: vi.fn() });
    expect(r.onStartShouldSetResponder()).toBe(false);
  });

  it('claims an unhandled touch while the keyboard is up and closes it on release', () => {
    const dismiss = vi.fn();
    const r = dismissResponder({ keyboardVisible: () => true, dismiss });
    expect(r.onStartShouldSetResponder()).toBe(true);
    expect(dismiss).not.toHaveBeenCalled();
    r.onResponderRelease();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('reads the keyboard at the moment of the touch, not when it was made', () => {
    let up = false;
    const r = dismissResponder({ keyboardVisible: () => up, dismiss: vi.fn() });
    expect(r.onStartShouldSetResponder()).toBe(false);
    up = true;
    expect(r.onStartShouldSetResponder()).toBe(true);
  });

  it('never claims a move and always lets go when asked', () => {
    const r = dismissResponder({ keyboardVisible: () => true, dismiss: vi.fn() });
    expect(r.onMoveShouldSetResponder()).toBe(false);
    expect(r.onResponderTerminationRequest()).toBe(true);
  });
});
