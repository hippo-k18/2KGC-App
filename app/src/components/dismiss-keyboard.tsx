import { useMemo, type ReactNode } from 'react';
import { Keyboard, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

import { dismissResponder } from '@/components/dismiss-keyboard-core';

/**
 * A tap on anything that is not itself a control closes the keyboard (T480
 * round 4).
 *
 * One of these wraps the whole app in `app/_layout.tsx`, so every screen and
 * both gates get it without opting in. A touch goes to the deepest view that
 * wants it: buttons, rows, links and text fields keep their taps, and only a
 * tap that nothing else claims bubbles up to here. A scroll view that should
 * let a row take its tap while the keyboard is up sets
 * `keyboardShouldPersistTaps="handled"`, and closes the keyboard itself on a
 * tap in its empty space.
 *
 * It claims a touch only while the keyboard is up. Claiming one with the
 * keyboard down froze scrolling on iOS (T504); `dismiss-keyboard-core.ts`
 * explains how.
 *
 * A React Native `<Modal>` is a separate native window that this wrapper does
 * not reach, so a sheet with a text field wraps its own content in one too.
 *
 * Not on web, where there is no on-screen keyboard to close.
 */
export function DismissKeyboard({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const responder = useMemo(
    () => dismissResponder({ keyboardVisible: () => Keyboard.isVisible(), dismiss: Keyboard.dismiss }),
    [],
  );
  if (Platform.OS === 'web') return <View style={[{ flex: 1 }, style]}>{children}</View>;
  return (
    <View {...responder} accessible={false} style={[{ flex: 1 }, style]}>
      {children}
    </View>
  );
}
