import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Height of the iOS tab bar above the home indicator. */
const IOS_TAB_BAR = 49;

/**
 * Bottom padding a View pinned to the foot of a tab screen needs to clear the
 * tab bar.
 *
 * iOS lays tab screens out under the tab bar (the iOS 26+ capsule floats over
 * them). Scroll views can ask for `contentInsetAdjustmentBehavior="automatic"`;
 * a plain View, such as Community's Add Topic bar or a post's reply box, has no
 * such thing and sat behind the bar. Android lays the screen out above its tab
 * bar, so this is 0 there. It is also 0 while the keyboard is up, because the
 * keyboard covers the tab bar and the box should sit on the keyboard.
 */
export function useTabBarInset(): number {
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  if (Platform.OS !== 'ios' || keyboard) return 0;
  return insets.bottom + IOS_TAB_BAR;
}
