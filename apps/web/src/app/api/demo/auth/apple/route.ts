import { ensureAppAccount } from '@kgc/scripts/src/lib/app-sign-in';
import { signInWithApple, type AppleSignInOutcome } from '@kgc/scripts/src/lib/apple-sign-in';
import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { ensureDemoPass } from '@/lib/demo-pass';
import { demoUnavailable } from '@/lib/demo-route';

/**
 * Sign in with Apple for the Demo Conference (T553). The same function as
 * `/api/auth/apple`, with the demo project's store and Auth, and the Demo pass
 * given afterwards as `/api/demo/auth/google` does. Everyone holds a Demo
 * pass, so there is no ticket to link here.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FAILURES: Record<Extract<AppleSignInOutcome, { ok: false }>['reason'], { status: number; message: string }> = {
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
  const off = demoUnavailable(cors);
  if (off) return off;

  let body: Record<string, unknown> = {};
  try {
    const parsed = (await req.json()) as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }

  const store = demoDb();
  const auth = demoAuth();
  const result = await signInWithApple(store, auth, body, callerIpFromHeaders(req.headers));
  if (!result.ok) {
    const failure = FAILURES[result.reason];
    return NextResponse.json({ error: result.reason, message: failure.message }, { status: failure.status, headers: cors });
  }

  // Only an address this sign-in proved gets a Demo pass and the account
  // step. Never the account's stored address, which its holder can change
  // (T560): that would mark somebody else's address verified.
  const email = result.provenEmail;
  try {
    const user = await auth.getUser(result.uid);
    if (await ensureDemoPass(store, email, user.displayName)) {
      await ensureAppAccount(store, auth, { email, method: 'apple' });
    }
  } catch (err) {
    console.error('[web] demo.pass:', err);
  }
  return NextResponse.json({ token: result.token, hasTicket: true }, { headers: cors });
}
