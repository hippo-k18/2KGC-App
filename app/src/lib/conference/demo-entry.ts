import { signInWithCustomToken } from 'firebase/auth';

import { DEMO_AUTH_PATH } from '@kgc/shared';

import { SITE_ORIGIN } from '@/config/event';
import { allConferences } from '@/lib/conference/conference';
import { loadMyProfile } from '@/lib/conference/my-profile';
import { getFirebaseAuth } from '@/lib/firebase/client';

/**
 * Into the Demo Conference with no second code (T522 addendum 2).
 *
 * The KGC account's ID token goes to www, which checks it against the live
 * project and answers with a sign-in token for the demo project, for the same
 * address. Only the address and the person's own name, title and company go
 * across. Nothing comes back the other way: there is no route that turns a
 * demo token into a KGC one.
 */
export async function enterDemoWithKgcAccount(): Promise<{ ok: true } | { ok: false; message: string }> {
  const conferences = allConferences();
  const live = getFirebaseAuth(conferences['kgc-2027']);
  await live.authStateReady();
  const user = live.currentUser;
  if (!user) return { ok: false, message: 'Sign in to your KGC account first.' };

  let idToken: string;
  try {
    idToken = await user.getIdToken();
  } catch {
    return { ok: false, message: 'Could not reach the sign-in service. Check your connection and try again.' };
  }

  const my = await loadMyProfile().catch(() => null);
  const profile = my ? { name: my.name, title: my.title ?? '', company: my.company ?? '' } : undefined;

  let res: Response;
  try {
    res = await fetch(`${SITE_ORIGIN}${DEMO_AUTH_PATH}/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile ? { idToken, profile } : { idToken }),
    });
  } catch {
    return { ok: false, message: 'Could not reach the sign-in service. Check your connection and try again.' };
  }
  const body = (await res.json().catch(() => null)) as { token?: unknown; error?: unknown } | null;
  if (!res.ok || typeof body?.token !== 'string') {
    switch (body?.error) {
      case 'resource-exhausted':
        return { ok: false, message: 'Too many attempts. Wait a few minutes and try again.' };
      case 'invalid-token':
        return { ok: false, message: 'Your sign-in has expired. Sign in again to continue.' };
      case 'unavailable':
        return { ok: false, message: 'The Demo Conference is not available right now.' };
      default:
        return { ok: false, message: 'Could not open the Demo Conference. Try again.' };
    }
  }
  await signInWithCustomToken(getFirebaseAuth(conferences.demo), body.token);
  return { ok: true };
}
