import { threadIdFor } from '@kgc/shared';

import { isFixtureId } from '@/data/demo/ids';

/**
 * Where "Message" goes for one person (T509), worked out in one place for the
 * profile, the People rows and the Suggested cards.
 *
 * Real people open the real 1:1 thread (`threads/{a_b}`, created by the first
 * message). Sample people (`demo-` uids, T503) open the same screen, which
 * keeps the conversation on this phone (`sample-local.ts`) and never writes a
 * sample uid to Firestore.
 */
export interface DirectMessageRoute {
  pathname: '/messages/[threadId]';
  params: { threadId: string; to: string };
  sample: boolean;
}

export function directMessageRoute(me: string, other: string): DirectMessageRoute {
  return {
    pathname: '/messages/[threadId]',
    params: { threadId: threadIdFor(me, other), to: other },
    sample: isFixtureId(other),
  };
}

/**
 * Whether to offer Message. Not yourself, and signed in. A real person also
 * needs messaging on for the event and no block; a sample conversation stays
 * on the phone, so those do not apply to it.
 */
export function canMessagePerson(input: {
  me: string | undefined;
  other: string;
  messagingEnabled: boolean;
  blocked: boolean;
}): boolean {
  const { me, other, messagingEnabled, blocked } = input;
  if (!me || me === other) return false;
  if (isFixtureId(other)) return true;
  return messagingEnabled && !blocked;
}
