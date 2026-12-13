import { useCallback, useEffect, useState, type RefObject } from 'react';
import { Keyboard, Platform, type View } from 'react-native';

/**
 * The `keyboardVerticalOffset` for an iOS KeyboardAvoidingView, measured
 * rather than guessed (T564, from T568).
 *
 * React Native compares the view's frame, which is relative to its parent,
 * with the keyboard's top, which is relative to the screen. The offset is the
 * difference: how far down the screen the parent starts. The post thread had
 * a fixed 90 there, which on an iPhone 17 Pro left the reply box about 17 pt
 * under the suggestion bar. Measuring the parent gives the right figure on
 * every phone, header or no header.
 *
 * Put `ref` and `onLayout` on the KeyboardAvoidingView's parent. `keyboardUp`
 * is for a composer that pads itself clear of the tab bar: the keyboard covers
 * the tab bar, so that padding is a gap above the keys while it is up.
 * iOS only; elsewhere `keyboardUp` stays false.
 */
export function useKeyboardAvoidingOffset(ref: RefObject<View | null>) {
  const [offset, setOffset] = useState(0);
  const [keyboardUp, setKeyboardUp] = useState(false);

  const onLayout = useCallback(() => {
    ref.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setOffset(Math.max(0, y));
    });
  }, [ref]);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return { offset, onLayout, keyboardUp };
}
