import { signInWithApple, type AppleSignInOutcome } from '@kgc/scripts/src/lib/apple-sign-in';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { adminAuth, db } from '@/lib/firestore';

/**
 * Sign in with Apple for the app (T553). Takes `{ identityToken, nonce,
 * authorizationCode?, fullName? }` from Apple's native sheet, verifies the
 * token against Apple's keys, our bundle ids (`APPLE_AUDIENCES`) and the nonce,
 * and answers `{ token, hasTicket }`: a Firebase custom token for
 * `signInWithCustomToken`, and whether the account holds a ticket, so the app
 * can offer to link one under another address.
 *
 * Every rule lives in `@kgc/scripts/src/lib/apple-sign-in.ts`.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const APPLE_FAILURES: Record<
  Extract<AppleSignInOutcome, { ok: false }>['reason'],
  { status: number; message: string }
> = {
  'invalid-argument': { status: 400, message: 'An Apple identity token and nonce are required.' },
  'invalid-token': { status: 401, message: 'Apple sign-in could not be verified.' },
  'email-unverified': { status: 403, message: 'Apple did not share a verified email address.' },
  'resource-exhausted': { status: 429, message: 'Too many attempts. Try again later.' },
  'use-code': { status: 403, message: 'This account signs in with an emailed code.' },
};

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));

  let body: Record<string, unknown> = {};
  try {
    const parsed = (await req.json()) as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }

  const result = await signInWithApple(db(), adminAuth(), body, callerIpFromHeaders(req.headers));
  if (result.ok) return NextResponse.json({ token: result.token, hasTicket: result.hasTicket }, { headers: cors });

  const failure = APPLE_FAILURES[result.reason];
  return NextResponse.json({ error: result.reason, message: failure.message }, { status: failure.status, headers: cors });
}
