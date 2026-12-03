import { NextResponse, type NextRequest } from 'next/server';
import { currentAccess } from '@/lib/auth';
import { IMAGE_CSP, feedbackAccess, isFeedbackId, isPng } from '@/lib/app-feedback-core';
import { readFeedbackImage } from '@/lib/app-feedback';
import { recordError } from '@/lib/errors';

/**
 * `GET /tools/moderator-tools/app-feedback/{id}/image`: the screenshot an
 * attendee sent from the app (T481), for a signed-in organizer only.
 *
 * The dashboard never uses the object's download token (client uploads get
 * one; see `lib/app-feedback.ts`), so this route is how a team member sees
 * it. Every answer is `no-store`. 401 to nobody signed in, 403 to a
 * team role that cannot open the screen. Only `feedback/{uid}/{id}.png` is
 * ever read, whatever the document says. The sandbox CSP is also set for this
 * path in `next.config.ts`, because the global header there would otherwise
 * replace this one (as on the change request screenshots, gate T429).
 */
const NO_STORE = { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' };

/** A screenshot that is not there may be uploaded a moment later: never cache the miss. */
const notFound = () => new NextResponse('Not found.', { status: 404, headers: NO_STORE });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await currentAccess();
  const code = feedbackAccess(access?.roles ?? null);
  if (code !== 200) {
    return new NextResponse(code === 401 ? 'Sign in to see this.' : 'Not allowed.', {
      status: code,
      headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const { id } = await params;
  if (!isFeedbackId(id)) return notFound();

  try {
    const bytes = await readFeedbackImage(id);
    if (!bytes || !isPng(bytes)) return notFound();
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': IMAGE_CSP,
        'Content-Disposition': `inline; filename="app-feedback-${id}.png"`,
      },
    });
  } catch (err) {
    recordError('app-feedback.image', err);
    return new NextResponse('Could not load the screenshot.', { status: 500, headers: NO_STORE });
  }
}
