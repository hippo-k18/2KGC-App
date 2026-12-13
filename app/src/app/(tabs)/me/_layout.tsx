import { Stack } from 'expo-router';

import { pushedStackScreenOptions } from '@/components/pushed-header';

/** Stack inside the Me tab: profile, my schedule, settings. */
export default function MeLayout() {
  return (
    <Stack screenOptions={pushedStackScreenOptions}>
      <Stack.Screen name="index" options={{ title: 'Me' }} />
      <Stack.Screen name="schedule" options={{ title: 'My schedule' }} />
      <Stack.Screen name="profile" options={{ title: 'Edit profile' }} />
      <Stack.Screen name="badge" options={{ title: 'My badge' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
      <Stack.Screen name="certificates" options={{ title: 'Certificates' }} />
      <Stack.Screen name="delete-account" options={{ title: 'Delete account' }} />
      <Stack.Screen name="link-ticket" options={{ title: 'Link a ticket' }} />
      <Stack.Screen name="contacts" options={{ title: 'My contacts' }} />
      <Stack.Screen name="contact/[id]" options={{ title: 'Contact' }} />
      <Stack.Screen name="leads" options={{ title: 'Lead retrieval' }} />
      <Stack.Screen name="lead/[id]" options={{ title: 'Lead' }} />
    </Stack>
  );
}
