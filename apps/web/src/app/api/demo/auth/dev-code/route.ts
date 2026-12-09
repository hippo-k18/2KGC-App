import { normaliseEmail, otpDocId } from '@kgc/scripts/src/lib/otp-ids';
import { COLLECTIONS } from '@kgc/shared';
import type { OtpCodeDoc } from '@kgc/shared';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoCheckoutAllowed } from '@/lib/demo-checkout';
import { demoDb } from '@/lib/demo-firestore';
import { demoUnavailable } from '@/lib/demo-route';

/**
 * The Demo Conference twin of `/api/auth/dev-code`: reads back the code just
 * issued, from the demo store, on a localhost dev server only. Same gate,
 * `demoCheckoutAllowed()`, which is a compile-time `false` in a production
 * build. Read that route's header before changing anything here.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));

  if (!(await demoCheckoutAllowed())) {
    return new NextResponse(null, { status: 404 });
  }
  const off = demoUnavailable(cors);
  if (off) return off;

  const email = normaliseEmail(req.nextUrl.searchParams.get('email') ?? '');
  if (!email) {
    return NextResponse.json({ error: 'invalid-argument' }, { status: 400, headers: cors });
  }

  const snap = await demoDb().collection(COLLECTIONS.otpCodes).doc(otpDocId(email)).get();
  if (!snap.exists) {
    return NextResponse.json({ code: null, reason: 'no-active-code' }, { headers: cors });
  }

  const data = snap.data() as OtpCodeDoc;
  return NextResponse.json(
    {
      code: data.code,
      email: data.email,
      expiresAt: data.expiresAt.toDate().toISOString(),
      attempts: data.attempts,
    },
    { headers: cors },
  );
}
