import { NextResponse } from 'next/server';
import { googleWebClientId, issueGoogleNonce } from '@/lib/auth';

/**
 * A nonce for the "Continue with Google" button (T578), with the short-lived
 * cookie that binds it to this browser (`google-signin-core.ts`). The page asks
 * for one before it draws the button, and again after a failed try, because
 * each nonce is good for one sign-in.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!googleWebClientId()) return new NextResponse(null, { status: 404 });
  const nonce = await issueGoogleNonce();
  return NextResponse.json({ nonce }, { headers: { 'Cache-Control': 'no-store' } });
}
