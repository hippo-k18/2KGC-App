import { NextResponse, type NextRequest } from 'next/server';

import { certificateFileName, renderCertificatePdf } from '@/lib/certificate-pdf-core';
import { certificateOf, logoFor, pdfInput, readCertificateToken } from '@/lib/certificates';
import { recordError } from '@/lib/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /certificate/{token}/{id}`: one certificate as a PDF (T567).
 *
 * The token names a registration; the certificate must belong to it, so a
 * valid link cannot be pointed at somebody else's certificate id. Rendered on
 * every request from the pinned document, never cached by a shared cache.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await ctx.params;
  const notFound = () =>
    new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

  const payload = readCertificateToken(decodeURIComponent(token));
  if (!payload) return notFound();

  try {
    const cert = await certificateOf(payload.rid, decodeURIComponent(id).replace(/\.pdf$/, ''));
    if (!cert) return notFound();
    const bytes = await renderCertificatePdf(pdfInput(cert), await logoFor(cert.logoUrl));
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${certificateFileName(cert.certificateCode)}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (err) {
    await recordError('certificate.pdf', err, { path: 'certificates', id });
    return new NextResponse('The certificate could not be made. Try again in a minute.', {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
