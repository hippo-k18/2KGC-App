import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import { Keyboard, Platform, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView, type View } from 'react-native';

import { keyboardScrollProps, scrollDelta } from '@/lib/keyboard/keyboard-scroll-core';

type Measurable = RefObject<View | { measureInWindow: View['measureInWindow'] } | null>;

const measure = (ref: Measurable) =>
  new Promise<{ top: number; bottom: number } | null>((resolve) => {
    const node = ref.current;
    if (!node) return resolve(null);
    node.measureInWindow((_x, y, _w, h) => resolve(h > 0 ? { top: y, bottom: y + h } : null));
  });

/**
 * One keyboard behaviour for every form (T539): see `keyboard-scroll-core.ts`.
 *
 * Spread `scrollProps` on the form's ScrollView and give it `ref`. A field's
 * `onFocus={reveal(fieldRef)}` scrolls only as far as it takes to show that
 * field above the keys; `reveal(fieldRef, buttonRef)` shows the field and
 * everything down to the button, as sign-in does so Send is never hidden.
 *
 * When the keyboard is opening, iOS already scrolls the focused field into
 * view with the inset (React Native's `automaticallyAdjustKeyboardInsets`);
 * this only tops that up once the keys have settled. When the keyboard is
 * already up, Next or a tap on another field gets no keyboard event at all,
 * which is the case that left Company under the keys on an SE (T531).
 */
export function useKeyboardScroll() {
  const ref = useRef<ScrollView>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const pending = useRef<{ from: Measurable; to: Measurable } | null>(null);

  const run = useCallback(async (from: Measurable, to: Measurable) => {
    const scroller = ref.current as unknown as Measurable['current'];
    if (!scroller) return;
    const [view, a, b] = await Promise.all([
      measure({ current: scroller }),
      measure(from),
      measure(to),
    ]);
    if (!view || !a || !b) return;
    const delta = scrollDelta({
      targetTop: Math.min(a.top, b.top),
      targetBottom: Math.max(a.bottom, b.bottom),
      viewTop: view.top,
      viewBottom: view.bottom,
      keyboardTop: keyboardTop.current,
    });
    if (delta !== 0) ref.current?.scrollTo({ y: Math.max(0, offset.current + delta), animated: true });
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      const p = pending.current;
      pending.current = null;
      if (p) void run(p.from, p.to);
    });
    const frame = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardDidChangeFrame' : 'keyboardDidShow',
      (e) => {
        keyboardTop.current = e.endCoordinates.screenY;
      },
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
    });
    const m = Keyboard.metrics();
    if (m && Keyboard.isVisible()) keyboardTop.current = m.screenY;
    return () => {
      shown.remove();
      frame.remove();
      hidden.remove();
    };
  }, [run]);

  const reveal = useCallback(
    (field: Measurable, through?: Measurable) => () => {
      const to = through ?? field;
      if (Keyboard.isVisible() && keyboardTop.current !== null) {
        // Focus moved with the keys already up: wait a frame for the caret.
        setTimeout(() => void run(field, to), 30);
      } else {
        pending.current = { from: field, to };
      }
    },
    [run],
  );

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  }, []);

  const scrollProps = useMemo(
    () => ({ ...keyboardScrollProps(Platform.OS), onScroll, scrollEventThrottle: 16 }),
    [onScroll],
  );

  return { ref, scrollProps, reveal };
}
