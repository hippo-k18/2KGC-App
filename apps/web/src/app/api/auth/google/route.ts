import { signInWithGoogle, type GoogleSignInOutcome } from '@kgc/scripts/src/lib/google-sign-in';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { adminAuth, db } from '@/lib/firestore';

/**
 * Sign in with Google for the app (T477). Takes `{ idToken }` from Google's
 * native sheet, verifies it against Google's keys and our OAuth client ids
 * (`GOOGLE_OAUTH_CLIENT_IDS`), and answers `{ token }`, a Firebase custom
 * token the app redeems with `signInWithCustomToken`.
 *
 * Every rule lives in `@kgc/scripts/src/lib/google-sign-in.ts`. Any verified
 * Google address gets a normal app account; a ticket holder lands in the
 * account their purchase made.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FAILURES: Record<
  Extract<GoogleSignInOutcome, { ok: false }>['reason'],
  { status: number; message: string }
> = {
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

  let idToken: unknown;
  try {
    idToken = ((await req.json()) as { idToken?: unknown })?.idToken;
  } catch {
    idToken = undefined;
  }

  const result = await signInWithGoogle(db(), adminAuth(), idToken, callerIpFromHeaders(req.headers));
  if (result.ok) return NextResponse.json({ token: result.token }, { headers: cors });

  const failure = FAILURES[result.reason];
  return NextResponse.json(
    { error: result.reason, message: failure.message },
    { status: failure.status, headers: cors },
  );
}
