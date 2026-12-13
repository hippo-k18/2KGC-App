import 'server-only';

import { NextResponse, type NextRequest } from 'next/server';

import type { AppResult } from '@/lib/app-auth-core';
import { corsHeaders } from '@/lib/auth-cors';
import { recordError } from '@/lib/errors';

/**
 * The adapter every `/api/app/*` route (T563) uses: CORS, `no-store`, the
 * JSON body, the bearer token, and a 500 with a sentence when the core throws.
 * The rules themselves are in the tested `app-*-core.ts` files.
 */

export function appOptions(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function appPost(
  req: NextRequest,
  context: string,
  run: (bearer: string | undefined, body: unknown) => Promise<AppResult>,
  failure: string,
) {
  const headers = { ...corsHeaders(req.headers.get('origin')), 'Cache-Control': 'no-store' };

  let body: unknown = {};
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json(
      { error: 'invalid-argument', message: 'The request was not readable.' },
      { status: 400, headers },
    );
  }

  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  try {
    const result = await run(bearer, body);
    return NextResponse.json(result.body, { status: result.status, headers });
  } catch (err) {
    await recordError(context, err);
    return NextResponse.json({ error: 'internal', message: failure }, { status: 500, headers });
  }
}
