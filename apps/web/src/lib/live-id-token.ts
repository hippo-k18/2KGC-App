import 'server-only';

import { LIVE_PROJECT_ID } from '@kgc/shared';
import { normaliseEmail, registrationId } from '@kgc/scripts/src/lib/ids';

import { adminAuth } from './firestore';

/**
 * The one read the Demo Conference exchange (`/api/demo/auth/exchange`, T522)
 * makes of the LIVE project: is this a current KGC 2027 ID token, and for which
 * proven address.
 *
 * Read-only by construction. It calls `verifyIdToken` and, in one case,
 * `getUser` on the live Auth, and nothing else: no store, no write, no token
 * minted. `tests/demo-www/demo-routes.test.ts` hands it a live Auth that throws
 * on any other method. The route lives under `/api/demo` and imports this, not
 * `@/lib/firestore`, so the "demo routes never import the live store" check
 * still holds for every route file.
 *
 * Returns null on every failure, whatever the reason, so the route cannot tell
 * a caller which check failed.
 */
export interface LiveIdentity {
  uid: string;
  email: string;
}

const ISSUER = `https://securetoken.google.com/${LIVE_PROJECT_ID}`;

export async function verifyLiveIdToken(idToken: string): Promise<LiveIdentity | null> {
  try {
    const auth = adminAuth();
    // `true` checks revocation and a disabled account, at the cost of one
    // lookup. A signed-out or disabled live account must not reach the demo.
    const decoded = await auth.verifyIdToken(idToken, true);
    // verifyIdToken already checks both against the app's project. Checked
    // again by value so a live app pointed at another project (an emulator,
    // a misread credential) refuses rather than accepts.
    if (decoded.aud !== LIVE_PROJECT_ID || decoded.iss !== ISSUER) return null;

    const email = typeof decoded.email === 'string' ? normaliseEmail(decoded.email) : '';
    if (!email) return null;
    if (decoded.email_verified === true) return { uid: decoded.uid, email };

    // A ticket buyer's account is made at purchase without `emailVerified`
    // and is signed in to with the temporary password mailed to that address.
    // Its token says `email_verified: false`. Accepted only when all of these
    // hold:
    //
    // - the `registered` claim is on the token (stamped by trusted server code
    //   alone, never by a client sign-up);
    // - the uid is the one the purchase derives from this very address
    //   (`uidForEmail` in app-account-core.ts). Only the Admin SDK can choose a
    //   uid, so this also says the account was made by our server for this
    //   address;
    // - the live account still holds the same address and is enabled.
    //
    // ⚠️ `registered` alone is NOT enough (T530 must-fix). Every app sign-in
    // stamps it (T477), and any signed-in account can change its own email
    // through the public Auth API (`accounts:update`) to an address that has
    // no live account, unverified. Without the uid check that account was
    // handed a demo token for the victim's address, and with it the victim's
    // seeded demo account (the team's, the organizer's). A moved account keeps
    // its old uid, so it fails here.
    if (decoded.registered !== true) return null;
    if (decoded.uid !== registrationId(email)) return null;
    const user = await auth.getUser(decoded.uid);
    if (user.disabled || normaliseEmail(user.email ?? '') !== email) return null;
    return { uid: decoded.uid, email };
  } catch {
    return null;
  }
}
