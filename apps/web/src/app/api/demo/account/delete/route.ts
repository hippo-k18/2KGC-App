import { consumeSignInCode, type ConsumeOutcome } from '@kgc/scripts/src/lib/otp-core';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { deleteAccountData, uidForDeletion } from '@/lib/account-deletion-core';
import { uidForEmail } from '@/lib/app-account-core';
import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { demoUnavailable } from '@/lib/demo-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/demo/account/delete`: delete the caller's Demo Conference account
 * (T522). The same rules as `/api/account/delete`, against the demo project's
 * store and Auth: a demo ID token proves the uid, or `{ email, code }` with a
 * code from `/api/demo/auth/request-code`.
 *
 * A failure is logged, not written to `auditLog`: `recordError` writes to the
 * live store, and nothing on a demo path may.
 */

const CODE_FAILURES: Record<Extract<ConsumeOutcome, { ok: false }>['reason'], { status: number; message: string }> = {
  'invalid-argument': { status: 400, message: 'Enter your email address and the 6-digit code.' },
  'wrong-code': { status: 400, message: 'That code is not right. Check the email and try again.' },
  'no-code': { status: 400, message: 'There is no active code for this address. Ask for a new one.' },
  expired: { status: 400, message: 'That code has expired. Ask for a new one.' },
  exhausted: { status: 429, message: 'Too many wrong codes. Ask for a new one.' },
  'resource-exhausted': { status: 429, message: 'Too many attempts. Try again later.' },
};

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));
  const fail = (status: number, error: string, message: string) =>
    NextResponse.json({ error, message }, { status, headers: cors });
  const off = demoUnavailable(cors);
  if (off) return off;

  let body: { uid?: unknown; email?: unknown; code?: unknown } = {};
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return fail(400, 'invalid-argument', 'The request was not readable.');
  }

  const store = demoDb();
  const auth = demoAuth();
  let uid: string;
  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (bearer) {
    try {
      // The demo project's Auth: a live ID token has the wrong audience and is refused.
      uid = (await auth.verifyIdToken(bearer)).uid;
    } catch {
      return fail(401, 'unauthenticated', 'Sign in again, then delete your account.');
    }
    if (body.uid !== undefined && body.uid !== uid) {
      return fail(403, 'permission-denied', 'You can only delete your own account.');
    }
  } else if (body.email !== undefined || body.code !== undefined) {
    const result = await consumeSignInCode(
      store,
      String(body.email ?? ''),
      String(body.code ?? ''),
      callerIpFromHeaders(req.headers),
    );
    if (!result.ok) {
      const f = CODE_FAILURES[result.reason];
      return fail(f.status, result.reason, f.message);
    }
    uid = await uidForDeletion(auth, result.email, uidForEmail(result.email));
  } else {
    return fail(401, 'unauthenticated', 'Sign in, or confirm your email address with a code.');
  }

  try {
    const counts = await deleteAccountData(auth, store, uid);
    return NextResponse.json({ deleted: true, counts }, { headers: cors });
  } catch (err) {
    console.error('[web] demo.account.delete:', err);
    return fail(500, 'internal', 'Your account could not be deleted. Try again, or email contact@knowledgegraph.tech.');
  }
}
