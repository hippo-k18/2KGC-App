import { linkAppleTicket, type LinkTicketOutcome } from '@kgc/scripts/src/lib/apple-sign-in';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { adminAuth, db } from '@/lib/firestore';

/**
 * "Have a ticket under another email? Link it." (T553)
 *
 * `Authorization: Bearer <Firebase ID token>` of an account signed in with
 * Apple, and `{ email, code }`: a code from `/api/auth/request-code` sent to
 * the ticket's address. On success the Apple identity signs in to the account
 * for that address from now on, and `{ token, hasTicket }` lets the app switch
 * to it at once. The code is checked and used up exactly as a sign-in code
 * is, with the same limits.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FAILURES: Record<Extract<LinkTicketOutcome, { ok: false }>['reason'], { status: number; message: string }> = {
  unauthenticated: { status: 401, message: 'Sign in again, then link your ticket.' },
  'not-apple': { status: 403, message: 'Only an account signed in with Apple can link a ticket this way.' },
  'invalid-argument': { status: 400, message: 'Enter the ticket email and the 6-digit code.' },
  'wrong-code': { status: 400, message: 'Incorrect code.' },
  'no-code': { status: 400, message: 'No active code for this email. Request a new one.' },
  expired: { status: 400, message: 'This code has expired. Request a new one.' },
  exhausted: { status: 429, message: 'Too many incorrect attempts. Request a new code.' },
  'resource-exhausted': { status: 429, message: 'Too many attempts. Try again later.' },
};

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));
  const fail = (reason: keyof typeof FAILURES) =>
    NextResponse.json(
      { error: reason, message: FAILURES[reason].message },
      { status: FAILURES[reason].status, headers: cors },
    );

  let body: { email?: unknown; code?: unknown } = {};
  try {
    body = ((await req.json()) as typeof body) ?? {};
  } catch {
    return fail('invalid-argument');
  }

  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  let callerUid: string | null = null;
  if (bearer && bearer.length <= 8192) {
    try {
      // Revocation on: a signed-out or disabled account must not link anything.
      callerUid = (await adminAuth().verifyIdToken(bearer, true)).uid;
    } catch {
      callerUid = null;
    }
  }

  const result = await linkAppleTicket(db(), adminAuth(), callerUid, body?.email, body?.code, callerIpFromHeaders(req.headers));
  if (result.ok) return NextResponse.json({ token: result.token, hasTicket: result.hasTicket }, { headers: cors });
  return fail(result.reason);
}
