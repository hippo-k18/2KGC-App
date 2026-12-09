import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { recordError } from '@/lib/errors';
import { adminAuth, db } from '@/lib/firestore';
import { zoomSignature } from '@/lib/zoom-signature-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/zoom/signature` (T540): `{ sessionId }` with
 * `Authorization: Bearer <Firebase ID token>`, answered with a Zoom Meeting SDK
 * signature and the meeting's passcode for a session the caller may watch.
 *
 * Every rule (who may join, the rate limit, the 503 without keys) is in
 * `lib/zoom-signature-core.ts`, which is tested. This file only adapts it.
 */

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = { ...corsHeaders(req.headers.get('origin')), 'Cache-Control': 'no-store' };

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
        db: db(),
        verifyIdToken: (t) => adminAuth().verifyIdToken(t),
        env: process.env,
        now: new Date(),
      },
      bearer,
      body,
    );
    return NextResponse.json(result.body, { status: result.status, headers: cors });
  } catch (err) {
    await recordError('zoom.signature', err);
    return NextResponse.json(
      { error: 'internal', message: 'Could not get you into the session. Try again.' },
      { status: 500, headers: cors },
    );
  }
}
