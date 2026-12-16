import { callerIpFromHeaders } from '@kgc/scripts/src/lib/rate-limit';
import { resolveTap } from '@/lib/sponsor-banner-web';

export const dynamic = 'force-dynamic';

/**
 * `/b/{bannerId}`: a tap on the sponsor banner on the order confirmation
 * (T566, B4). Counts the tap, then sends the visitor to the banner's own
 * stored https link, or its sponsor's https website. Nothing in the request
 * decides the destination, so this is not an open redirect; an unknown banner
 * goes to the home page. Taps are counted at most `TAP_COUNT_PER_IP` per
 * caller IP (T595).
 */
export async function GET(req: Request, { params }: { params: Promise<{ bannerId: string }> }) {
  const { bannerId } = await params;
  const to = await resolveTap(bannerId, undefined, callerIpFromHeaders(req.headers));
  // A relative Location for the home page, so the proxy's public host is kept.
  return new Response(null, {
    status: 302,
    headers: { Location: to, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  });
}
