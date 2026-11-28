import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, type View } from 'react-native';

/**
 * Bottom padding that lifts a screen's content above the Android keyboard.
 * Always 0 on iOS and web.
 *
 * The manifest asks for `adjustResize`, but React Native 0.81+ draws
 * edge-to-edge and Android then never resizes the window for the keyboard,
 * so a composer at the foot of the screen stayed under the keys: the message
 * box and the post reply box were typed into blind, and Send only appeared
 * once the keyboard was closed (T465). iOS screens keep their
 * KeyboardAvoidingView; this covers the platform where that view is inert.
 *
 * Attach the returned ref to a full-height view around the screen's content
 * and add `inset` to its bottom padding. When the keyboard opens the view is measured
 * in the window and the inset is exactly how far its bottom edge reaches
 * under the keyboard, so a tab bar or navigation bar below it is accounted
 * for without knowing its height.
 */
export function useAndroidKeyboardInset() {
  const ref = useRef<View>(null);
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const top = e.endCoordinates.screenY;
      const node = ref.current;
      if (!node) return;
      node.measureInWindow((_x, y, _w, height) => {
        // Padding does not change the view's own frame, so a second
        // keyboardDidShow (a taller suggestion strip) measures the same box.
        setInset(Math.max(0, y + height - top));
      });
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return { ref, inset };
}
