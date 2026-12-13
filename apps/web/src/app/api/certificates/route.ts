import { NextResponse, type NextRequest } from 'next/server';
import { publicSiteOrigin } from '@kgc/shared';

import { corsHeaders } from '@/lib/auth-cors';
import { certificatesFor, mintCertificateToken, registrationsForEmail } from '@/lib/certificates';
import { listMyCertificates } from '@/lib/certificates-api-core';
import { recordError } from '@/lib/errors';
import { adminAuth } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/certificates` (T567): the caller's certificates, for the app's
 * Me > Certificates. `Authorization: Bearer <Firebase ID token>`; the body is
 * ignored. The rules live in `lib/certificates-api-core.ts`.
 *
 * `Authorization` is added to the allowed headers here only: the app's web
 * build sends it cross-origin, and the native app sends no Origin at all.
 */
function cors(origin: string | null): Record<string, string> {
  return { ...corsHeaders(origin), 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Cache-Control': 'no-store' };
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const headers = cors(req.headers.get('origin'));
  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  try {
    const result = await listMyCertificates(
      {
        verifyIdToken: (t) => adminAuth().verifyIdToken(t),
        registrationsForEmail,
        certificatesFor,
        mintToken: (rid) => mintCertificateToken(rid),
        origin: publicSiteOrigin(),
      },
      bearer,
    );
    return NextResponse.json(result.body, { status: result.status, headers });
  } catch (err) {
    await recordError('certificates.list', err);
    return NextResponse.json(
      { error: 'internal', message: 'Could not load your certificates. Try again.' },
      { status: 500, headers },
    );
  }
}
