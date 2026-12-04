import type { ReactNode } from 'react';
import { Keyboard, Platform, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * A tap on anything that is not itself a control closes the keyboard (T480
 * round 4).
 *
 * One of these wraps the whole app in `app/_layout.tsx`, so every screen and
 * both gates get it without opting in. A touch goes to the deepest view that
 * wants it: buttons, rows, links and text fields keep their taps, and only a
 * tap that nothing else claims bubbles up to here. A scroll view that should
 * let a row take its tap while the keyboard is up sets
 * `keyboardShouldPersistTaps="handled"`, which also hands an empty-space tap
 * on to this wrapper. Dragging a list is still a scroll: the native scroll
 * view takes the gesture and this never sees a press.
 *
 * A React Native `<Modal>` is a separate native window that this wrapper does
 * not reach, so a sheet with a text field wraps its own content in one too.
 *
 * Not on web, where there is no on-screen keyboard to close and a page-wide
 * pressable would change the cursor and the tab order.
 */
export function DismissKeyboard({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  if (Platform.OS === 'web') return <View style={[{ flex: 1 }, style]}>{children}</View>;
  return (
    <Pressable onPress={Keyboard.dismiss} accessible={false} style={[{ flex: 1 }, style]}>
      {children}
    </Pressable>
  );
}
