import { NextResponse } from 'next/server';

import { demoConfigured } from './demo-firestore-core';

/**
 * The answer every `/api/demo/*` route gives when this server has no demo
 * credentials: 503, before anything touches a store. Without this the first
 * `demoDb()` would throw and the app would see a bare 500.
 */
export function demoUnavailable(cors: Record<string, string>): NextResponse | null {
  if (demoConfigured(process.env)) return null;
  return NextResponse.json(
    { error: 'unavailable', message: 'The Demo Conference is not available right now.' },
    { status: 503, headers: cors },
  );
}
