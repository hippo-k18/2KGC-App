import { Stack } from 'expo-router';

import { pushedStackScreenOptions } from '@/components/pushed-header';

/**
 * Stack inside the Home tab.
 *
 * `index` draws its own `TabHeader`, so the native header stays off by
 * default. The pushed screens turn it back on from inside themselves — the
 * pattern `agenda/[id].tsx` already uses — because their titles depend on the
 * params they were opened with.
 */
export default function HomeLayout() {
  return (
    <Stack screenOptions={pushedStackScreenOptions}>
      <Stack.Screen name="index" options={{ title: 'Home' }} />
      <Stack.Screen name="session-feature" options={{ title: 'Session Q&A' }} />
      <Stack.Screen name="surveys" options={{ title: 'Surveys' }} />
      <Stack.Screen name="logistics" options={{ title: 'Logistics' }} />
      <Stack.Screen name="documents" options={{ title: 'Documents' }} />
      <Stack.Screen name="hotels" options={{ title: 'Hotels' }} />
      <Stack.Screen name="watch" options={{ title: 'Watch' }} />
      <Stack.Screen name="leaderboard" options={{ title: 'Leaderboard' }} />
      <Stack.Screen name="survey/[id]" options={{ title: 'Survey' }} />
      {/* The organizer's own pages. The title comes from the page, so the
          header says "Wi-Fi" rather than the route's name. */}
      <Stack.Screen name="page/[slug]" options={{ title: 'Page' }} />
    </Stack>
  );
}
