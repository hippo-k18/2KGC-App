import { NextResponse, type NextRequest } from 'next/server';
import { KIOSK_COOKIE, KIOSK_PATH, decodeKioskCookie, isKioskPath, redirectOrigin } from './lib/kiosk-core';
import { SESSION_COOKIE, cookieOptions, decodeSession, encodeSession, refreshSession } from './lib/session-core';

/** The same literals are read in `lib/auth.ts`. Change both or neither. */
const PATH_HEADER = 'x-kgc-path';
const ACTION_HEADER = 'x-kgc-action';

/**
 * Tells the role guard which screen a request is for.
 *
 * `requireOrganizer()` in `lib/auth.ts` decides access from the path, and a
 * server component has no other way to learn it.
 *
 * It also says what kind of POST this is. A server action pressed in a browser
 * names itself in the `next-action` header, and the guard checks that id. One
 * posted as a plain form names itself only inside the body, which the guard
 * cannot read, so that case is marked `form` and refused to every role but
 * owner rather than waved through unchecked.
 *
 * `set` rather than `append`, so a value the browser sent under the same name
 * is overwritten rather than trusted. This decides nothing itself: the only
 * cookie it reads is the session, to renew it (`renew()` below). Without it the guard refuses every role but
 * owner, which is the safe way for it to be missing.
 */
export function middleware(request: NextRequest) {
  const locked = kioskLock(request);
  if (locked) return locked;
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, request.nextUrl.pathname);
  if (request.method === 'POST') headers.set(ACTION_HEADER, request.headers.get('next-action') ?? 'form');
  else headers.delete(ACTION_HEADER);
  const response = NextResponse.next({ request: { headers } });
  renew(request, response);
  return response;
}

/**
 * A browser in kiosk mode (T535) sees the kiosk and nothing else.
 *
 * The real lock is that the organizer's session has been moved out of the
 * session cookie (`enterKiosk()` in `lib/auth.ts`), so the dashboard finds
 * nobody signed in. This only saves the attendee who taps a stray link from
 * landing on the sign-in page: every other path, `/login` included, goes back
 * to the kiosk. A GET is redirected; anything else is refused, because a POST
 * to another path is not something the kiosk screen sends.
 */
function kioskLock(request: NextRequest): NextResponse | null {
  const secret = process.env.CONSOLE_SESSION_SECRET;
  if (!secret || secret.length < 16) return null;
  if (!decodeKioskCookie(secret, request.cookies.get(KIOSK_COOKIE)?.value)) return null;
  if (isKioskPath(request.nextUrl.pathname)) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new NextResponse('This browser is a check-in kiosk.', { status: 403 });
  }
  // Anything but a page load (the router's refresh after Start, a prefetch,
  // Back inside the app router): refuse it with a non-RSC answer, which makes
  // Next's router fall back to a full page load of the same address, and that
  // load gets the redirect below. A redirect here would instead be followed
  // as a soft navigation, carrying the dashboard page's data, staff addresses
  // included, into the kiosk's document (T542). Next strips its own RSC
  // headers before middleware runs, so this goes by the browser's
  // Sec-Fetch-Mode instead; a client that sends none gets the redirect.
  const mode = request.headers.get('sec-fetch-mode');
  if (mode && mode !== 'navigate') {
    return new NextResponse('This browser is a check-in kiosk.', { status: 409, headers: { 'content-type': 'text/plain' } });
  }
  // Not `request.nextUrl`: behind Apache that is http://localhost:PORT (T542).
  const origin = redirectOrigin(
    {
      host: request.headers.get('host'),
      forwardedHost: request.headers.get('x-forwarded-host'),
      forwardedProto: request.headers.get('x-forwarded-proto'),
    },
    process.env.ORGANIZER_PUBLIC_ORIGIN,
  );
  return NextResponse.redirect(`${origin}${KIOSK_PATH}`, 307);
}

/**
 * Keeps a "Keep me signed in" session rolling (T312): a visit at least a day
 * after the last renewal re-issues the cookie for another 30 days.
 *
 * This only checks the signature. Whether the person may still get in is
 * decided per request in `lib/auth.ts`, so renewing the cookie of somebody who
 * has just been removed hands them nothing: the epoch check still refuses it.
 * Done here because a page render cannot set a cookie.
 */
function renew(request: NextRequest, response: NextResponse) {
  const secret = process.env.CONSOLE_SESSION_SECRET;
  if (!secret || secret.length < 16) return;
  const now = Date.now();
  const session = decodeSession(secret, request.cookies.get(SESSION_COOKIE)?.value, now);
  const renewed = session && refreshSession(session, now);
  if (renewed) response.cookies.set(SESSION_COOKIE, encodeSession(secret, renewed), cookieOptions(renewed, now));
}

export const config = {
  // Node rather than Edge, so the cookie is signed by the same `node:crypto`
  // code as at sign-in.
  runtime: 'nodejs',
  // The public change request form and its upload route (T428) are left out:
  // nothing here applies to a visitor with no session, and a matched request
  // has its body buffered by the middleware, which caps it below three 5 MB
  // screenshots. Exactly those two paths; `/tools/change-requests` is matched.
  matcher: ['/((?!_next/|kgc/|favicon.ico|request(?:/|$)|api/change-requests(?:/|$)).*)'],
};
