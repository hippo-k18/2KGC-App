import { useRouter } from 'expo-router';

import { RoundIconButton } from '@/components/round-button';
import { useAuth } from '@/lib/auth/auth-provider';
import { totalUnread, useThreads } from '@/lib/data/messages';
import { useBlocked } from '@/lib/data/safety';

/**
 * Messages as a header action rather than a tab.
 *
 * The badge is the whole reason this works: an inbox does not need a permanent
 * tab, it needs to be findable the moment it has something in it. Whova spends
 * one of five tab slots on a screen that is empty for most attendees all week.
 * `from` tells the inbox which screen to go back to.
 *
 * The badge count does not scale with Dynamic Type: it is a fixed 18pt circle
 * pinned to the button's corner, and the count is spoken in full by the
 * button's `accessibilityLabel`.
 */
export function MessagesButton({ from }: { from?: string } = {}) {
  const router = useRouter();
  const { user } = useAuth();
  const { threads } = useThreads(user?.uid);
  const { blocked } = useBlocked();
  const unread = totalUnread(threads, user?.uid, blocked);

  return (
    <RoundIconButton
      icon="bubble.left"
      label={unread ? `Messages, ${unread} unread` : 'Messages'}
      badge={unread}
      onPress={() =>
        router.push(from ? { pathname: '/messages', params: { from } } : '/messages')
      }
    />
  );
}
