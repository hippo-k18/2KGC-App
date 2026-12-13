import { ensureAppAccount } from '@kgc/scripts/src/lib/app-sign-in';
import { signInWithGoogle, type GoogleSignInOutcome } from '@kgc/scripts/src/lib/google-sign-in';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { ensureDemoPass } from '@/lib/demo-pass';
import { demoUnavailable } from '@/lib/demo-route';

/**
 * Sign in with Google for the Demo Conference (T522). The same function as
 * `/api/auth/google`, with the demo project's store and Auth. The ID token is
 * checked against the same `GOOGLE_OAUTH_CLIENT_IDS`.
 *
 * After it succeeds the address gets a "Demo pass", and `ensureAppAccount`
 * runs once more so a profile it just made as `appOnly` becomes a ticket
 * holder's. Both steps are idempotent.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FAILURES: Record<Extract<GoogleSignInOutcome, { ok: false }>['reason'], { status: number; message: string }> = {
  'invalid-argument': { status: 400, message: 'A Google ID token is required.' },
  'invalid-token': { status: 401, message: 'Google sign-in could not be verified.' },
  'email-unverified': { status: 403, message: 'This Google account has no verified email address.' },
  'not-configured': { status: 503, message: 'Google sign-in is not set up on this server.' },
  'resource-exhausted': { status: 429, message: 'Too many attempts. Try again later.' },
  'use-code': { status: 403, message: 'This account signs in with an emailed code.' },
};

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));
  const off = demoUnavailable(cors);
  if (off) return off;

  let idToken: unknown;
  try {
    idToken = ((await req.json()) as { idToken?: unknown })?.idToken;
  } catch {
    idToken = undefined;
  }

  const store = demoDb();
  const auth = demoAuth();
  const result = await signInWithGoogle(store, auth, idToken, callerIpFromHeaders(req.headers));
  if (!result.ok) {
    const failure = FAILURES[result.reason];
    return NextResponse.json(
      { error: result.reason, message: failure.message },
      { status: failure.status, headers: cors },
    );
  }

  try {
    // Google's verified address from this token, never the account's stored
    // one, which its holder can change (T560).
    const user = await auth.getUser(result.uid);
    if (await ensureDemoPass(store, result.email, user.displayName)) {
      await ensureAppAccount(store, auth, { email: result.email, method: 'google' });
    }
  } catch (err) {
    console.error('[web] demo.pass:', err);
  }
  return NextResponse.json({ token: result.token }, { headers: cors });
}
