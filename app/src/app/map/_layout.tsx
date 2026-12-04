import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { pushedStackScreenOptions } from '@/components/pushed-header';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * The venue map sits outside the tab bar, like Messages, so it can be pushed
 * over whichever tab sent you: a session's room, a sponsor's booth, Home.
 *
 * `GestureHandlerRootView` is here rather than at the app root because this is
 * the only screen that uses gesture-handler gestures, and wrapping the root
 * would put every other screen's touches through it for nothing. Gestures need
 * a root view above them; nesting is supported if the root ever gains one.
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
    <GestureHandlerRootView style={{ flex: 1 }}>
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
    </GestureHandlerRootView>
  );
}
