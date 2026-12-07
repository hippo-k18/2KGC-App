import { Stack } from 'expo-router';

import { pushedStackScreenOptions } from '@/components/pushed-header';

/**
 * Stack inside the Community tab: the board, the pinned organizer announcements
 * board, a topic (T541), and a post's thread.
 */
export default function CommunityLayout() {
  return (
    <Stack screenOptions={pushedStackScreenOptions}>
      <Stack.Screen name="index" options={{ title: 'Community' }} />
      <Stack.Screen name="announcements" options={{ title: 'Announcements' }} />
      <Stack.Screen name="topic/[id]" options={{ title: 'Topic' }} />
    </Stack>
  );
}
