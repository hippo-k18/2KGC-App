import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { requestSignInCode } from '@kgc/scripts/src/lib/otp-core';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoDb } from '@/lib/demo-firestore';
import { demoUnavailable } from '@/lib/demo-route';

/**
 * "Email me a sign-in code" for the Demo Conference (T522). The same function
 * as `/api/auth/request-code`, given the demo project's store, so the code, its
 * rate limits and its `emailLog` entry all live in `kgc-demo-event`.
 *
 * The code is emailed through the same Resend helper, because a person asked
 * for it. Nothing else on the demo paths sends email.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));
  const off = demoUnavailable(cors);
  if (off) return off;

  let email = '';
  try {
    const body = (await req.json()) as { email?: unknown };
    email = String(body?.email ?? '');
  } catch {
    return NextResponse.json(
      { error: 'invalid-argument', message: 'A valid email address is required.' },
      { status: 400, headers: cors },
    );
  }

  const result = await requestSignInCode(demoDb(), email, callerIpFromHeaders(req.headers));

  if (result.ok) return NextResponse.json({ ok: true }, { headers: cors });

  if (result.reason === 'invalid-argument') {
    return NextResponse.json(
      { error: 'invalid-argument', message: 'A valid email address is required.' },
      { status: 400, headers: cors },
    );
  }
  return NextResponse.json(
    { error: 'resource-exhausted', message: 'Too many code requests for this address. Try again later.' },
    { status: 429, headers: cors },
  );
}
