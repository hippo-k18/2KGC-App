import { describe, expect, it } from 'vitest';

import { keyboardScrollProps, returnKeyFor, scrollDelta } from './keyboard-scroll-core';

// iPhone SE (3rd gen): 667 pt tall. Sheet from 173 to 667, keyboard top ~ 407.
const SE = { viewTop: 273, viewBottom: 667, keyboardTop: 407 };

describe('keyboard form config (T539)', () => {
  it('drags the keyboard down with the content on iOS and insets natively', () => {
    expect(keyboardScrollProps('ios')).toEqual({
      keyboardShouldPersistTaps: 'handled',
      keyboardDismissMode: 'interactive',
      automaticallyAdjustKeyboardInsets: true,
    });
  });

  it('closes on drag on Android, where the window insets instead', () => {
    const p = keyboardScrollProps('android');
    expect(p.keyboardDismissMode).toBe('on-drag');
    expect(p.automaticallyAdjustKeyboardInsets).toBe(false);
  });

  it('Next through the fields, Done on the last', () => {
    expect([0, 1, 2].map((i) => returnKeyFor(i, 3))).toEqual(['next', 'next', 'done']);
  });
});

describe('scrollDelta', () => {
  it('does not move a field that is already visible', () => {
    expect(scrollDelta({ ...SE, targetTop: 300, targetBottom: 348 })).toBe(0);
  });

  it('scrolls a field under the keyboard just above it (the SE Company field, T531)', () => {
    // Company at 420..468, under the keys at 407.
    const d = scrollDelta({ ...SE, targetTop: 420, targetBottom: 468 });
    expect(d).toBe(468 - (407 - 16));
    // After the scroll its bottom sits exactly the margin above the keys.
    expect(468 - d).toBe(407 - 16);
  });

  it('scrolls back up to a field above the visible area', () => {
    expect(scrollDelta({ ...SE, targetTop: 200, targetBottom: 248 })).toBe(200 - (273 + 16));
  });

  it('keeps the top of a span taller than the space in view', () => {
    // Field plus button, 300 tall, in 102 pt of space.
    const d = scrollDelta({ ...SE, targetTop: 350, targetBottom: 650 });
    expect(350 - d).toBe(273 + 16);
  });

  it('ignores the keyboard when it is down', () => {
    expect(scrollDelta({ ...SE, keyboardTop: null, targetTop: 420, targetBottom: 468 })).toBe(0);
  });

  it('does nothing when no space is left at all', () => {
    expect(scrollDelta({ viewTop: 400, viewBottom: 667, keyboardTop: 400, targetTop: 500, targetBottom: 540 })).toBe(0);
  });
});
