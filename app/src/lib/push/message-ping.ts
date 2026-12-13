import { SITE_ORIGIN } from '@/config/event';
import { activeConference, allConferences } from '@/lib/conference/conference';
import { getFirebaseAuth } from '@/lib/firebase/client';

/**
 * After a direct message lands, ask www to push it to the other person
 * (T562, `/api/push/message`). Only the ids go; the server reads the message
 * back and decides. KGC 2027 only: the Demo Conference sends no push.
 * Fire and forget: the message is already delivered either way.
 */
export function pingMessagePush(threadId: string, messageId: string): void {
  if (activeConference().id !== 'kgc-2027') return;
  void (async () => {
    try {
      const user = getFirebaseAuth(allConferences()['kgc-2027']).currentUser;
      if (!user) return;
      await fetch(`${SITE_ORIGIN}/api/push/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ threadId, messageId }),
      });
    } catch {
      // No push this time. The message itself is in their inbox.
    }
  })();
}
