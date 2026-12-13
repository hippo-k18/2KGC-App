import { ActivityIndicator, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useScheme, useTheme } from '@/hooks/use-theme';

/**
 * Apple's own "Sign in with Apple" button (T553), so its wording, logo and
 * proportions are Apple's (HIG, App Review guideline 4.8): black on the light
 * page, white on the dark one. The same height and corner radius as the Google
 * button under it, so neither is more prominent.
 *
 * iOS only; the caller shows it only once `appleSignInAvailable()` says so.
 * The module is native, so it is required here lazily as `lib/auth/apple.ts`
 * does.
 */
type AppleModule = typeof import('expo-apple-authentication');

function appleModule(): AppleModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-apple-authentication') as AppleModule;
  } catch {
    return null;
  }
}

export const APPLE_BUTTON_HEIGHT = 52;

export function AppleButton({ busy, disabled, onPress }: { busy: boolean; disabled: boolean; onPress: () => void }) {
  const dark = useScheme() === 'dark';
  const colors = useTheme();
  const mod = appleModule();
  if (!mod) return null;
  const { AppleAuthenticationButton, AppleAuthenticationButtonStyle, AppleAuthenticationButtonType } = mod;
  const off = busy || disabled;
  return (
    <View
      pointerEvents={off ? 'none' : 'auto'}
      accessibilityState={{ disabled: off, busy }}
      style={{ height: APPLE_BUTTON_HEIGHT, opacity: disabled && !busy ? 0.45 : 1 }}>
      <AppleAuthenticationButton
        buttonType={AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={dark ? AppleAuthenticationButtonStyle.WHITE : AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={Radius.button}
        onPress={onPress}
        style={{ height: APPLE_BUTTON_HEIGHT, width: '100%' }}
      />
      {busy ? (
        <View
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: Radius.button,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.appleFace,
          }}>
          <ActivityIndicator color={colors.appleText} />
        </View>
      ) : null}
    </View>
  );
}
