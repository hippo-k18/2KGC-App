import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { demoUnavailable } from '@/lib/demo-route';
import { zoomSignature } from '@/lib/zoom-signature-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/demo/zoom/signature` (T540): `/api/zoom/signature` for the Demo
 * Conference, against the demo project's store and Auth. A live ID token has
 * the wrong audience and is refused. Without Zoom keys the demo's Zoom session
 * gets the same 503 and the app's "Open in Zoom" fallback.
 *
 * A failure is logged, not written to `auditLog`: `recordError` writes to the
 * live store, and nothing on a demo path may.
 */

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = { ...corsHeaders(req.headers.get('origin')), 'Cache-Control': 'no-store' };
  const off = demoUnavailable(cors);
  if (off) return off;

  let body: unknown = {};
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json(
      { error: 'invalid-argument', message: 'The request was not readable.' },
      { status: 400, headers: cors },
    );
  }

  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  try {
    const result = await zoomSignature(
      {
        db: demoDb(),
        verifyIdToken: (t) => demoAuth().verifyIdToken(t),
        env: process.env,
        now: new Date(),
      },
      bearer,
      body,
    );
    return NextResponse.json(result.body, { status: result.status, headers: cors });
  } catch (err) {
    console.error('[demo zoom signature]', err);
    return NextResponse.json(
      { error: 'internal', message: 'Could not get you into the session. Try again.' },
      { status: 500, headers: cors },
    );
  }
}
