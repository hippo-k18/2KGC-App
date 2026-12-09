import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { pushedStackScreenOptions } from '@/components/pushed-header';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * The venue map sits outside the tab bar, like Messages, so it can be pushed
 * over whichever tab sent you: a session's room, a sponsor's booth, Home.
 *
 * The map's gestures rely on `GestureHandlerRootView` at the app root
 * (`app/_layout.tsx`). A second one here, below the native stack, broke them on
 * Android (T495 must fix 3).
 */
export default function MapLayout() {
  const colors = useTheme();
  const scheme = useScheme();
  const { user, loading } = useAuth();

  // The same gate as Messages: the booth names on the map come from
  // collections only a signed-in attendee may read.
  if (loading) return null;
  if (!user) return <Redirect href="/login" />;

  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          ...pushedStackScreenOptions,
          headerShown: true,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.tint,
          headerTitleStyle: { color: colors.text },
          headerShadowVisible: false,
        }}
      />
    </>
  );
}
