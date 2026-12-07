import { ensureAppAccount } from '@kgc/scripts/src/lib/app-sign-in';
import { consumeSignInCode, type VerifyOutcome } from '@kgc/scripts/src/lib/otp-core';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { ensureDemoPass } from '@/lib/demo-pass';
import { demoUnavailable } from '@/lib/demo-route';

/**
 * Redeem a Demo Conference sign-in code for a custom token minted by the demo
 * project's Auth (T522).
 *
 * `/api/auth/verify-code` calls `verifySignInCode`, which is exactly
 * `consumeSignInCode` + `ensureAppAccount` + `createCustomToken`. This does the
 * same three steps with one more between the first two: the address gets a
 * "Demo pass" registration, so the account `ensureAppAccount` makes is a ticket
 * holder (not `appOnly`) and My ticket and the badge work.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FAILURES: Record<Extract<VerifyOutcome, { ok: false }>['reason'], { status: number; message: string }> = {
  'invalid-argument': { status: 400, message: 'A valid email and 6-digit code are required.' },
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
  const off = demoUnavailable(cors);
  if (off) return off;

  let email = '';
  let code = '';
  try {
    const body = (await req.json()) as { email?: unknown; code?: unknown };
    email = String(body?.email ?? '');
    code = String(body?.code ?? '');
  } catch {
    return NextResponse.json(
      { error: 'invalid-argument', message: FAILURES['invalid-argument'].message },
      { status: 400, headers: cors },
    );
  }

  const store = demoDb();
  const auth = demoAuth();
  const consumed = await consumeSignInCode(store, email, code, callerIpFromHeaders(req.headers));
  if (!consumed.ok) {
    const failure = FAILURES[consumed.reason];
    return NextResponse.json(
      { error: consumed.reason, message: failure.message },
      { status: failure.status, headers: cors },
    );
  }

  try {
    await ensureDemoPass(store, consumed.email);
  } catch (err) {
    // A missing pass is a worse demo, not a failed sign-in.
    console.error('[web] demo.pass:', err);
  }
  const { uid } = await ensureAppAccount(store, auth, { email: consumed.email, method: 'code' });
  return NextResponse.json({ token: await auth.createCustomToken(uid) }, { headers: cors });
}
