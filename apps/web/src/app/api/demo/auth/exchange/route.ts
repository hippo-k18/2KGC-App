import { ensureAppAccount } from '@kgc/scripts/src/lib/app-sign-in';
import { callerIpFromHeaders, limitId, perHourAndDay, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import { COLLECTIONS } from '@kgc/shared';
import { NextResponse, type NextRequest } from 'next/server';

import { corsHeaders } from '@/lib/auth-cors';
import { demoAuth, demoDb } from '@/lib/demo-firestore';
import { ensureDemoPass } from '@/lib/demo-pass';
import { demoUnavailable } from '@/lib/demo-route';
import { verifyLiveIdToken } from '@/lib/live-id-token';

/**
 * Live to demo, one way (T522): somebody signed in to KGC 2027 in the app
 * enters the Demo Conference without a second sign-in code.
 *
 * The app posts its LIVE Firebase ID token. `verifyLiveIdToken` checks it
 * against the live project, read-only, and gives back the proven address. From
 * there everything happens in the demo project: a Demo pass, the account
 * `ensureAppAccount` finds or makes for that address (same uid mapping as live),
 * and a custom token minted by the demo Auth.
 *
 * There is no way back. Nothing here mints a live token or writes to live, and
 * no route takes a demo token to live.
 *
 * Request:  { idToken: string, profile?: { name?, title?, company? } }
 * Success:  200 { token }   a demo custom token for signInWithCustomToken
 * Failures: 400 invalid-argument, 401 invalid-token (one answer for every
 *           token problem), 429 resource-exhausted, 503 unavailable.
 *
 * Rate limits live in the DEMO store's `rateLimits`: every request counts
 * against the caller's IP before the token is looked at, so forged tokens
 * spend it too; a verified address then counts against its own cap.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Loose enough for a venue behind one NAT address. Same as code verify. */
const EXCHANGE_PER_IP = perHourAndDay(120, 600);
/** One person switching conferences now and then. */
const EXCHANGE_PER_EMAIL = perHourAndDay(20, 60);
const PROFILE_FIELD_MAX = 120;
const SCOPE = 'demo-exchange';

const INVALID_TOKEN = { error: 'invalid-token', message: 'Sign in again to continue.' };
const EXHAUSTED = { error: 'resource-exhausted', message: 'Too many attempts. Try again later.' };
const INVALID_ARGUMENT = { error: 'invalid-argument', message: 'A sign-in token is required.' };

interface Profile {
  name?: string;
  title?: string;
  company?: string;
}

function field(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, PROFILE_FIELD_MAX).trim();
  return trimmed || undefined;
}

/** Only name, title and company, as trimmed strings. Anything else is dropped. */
function cleanProfile(raw: unknown): Profile {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: Profile = {};
  for (const key of ['name', 'title', 'company'] as const) {
    const v = field(r[key]);
    if (v) out[key] = v;
  }
  return out;
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get('origin')) });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req.headers.get('origin'));
  const off = demoUnavailable(cors);
  if (off) return off;

  let idToken: unknown;
  let profile: Profile;
  try {
    const body = (await req.json()) as { idToken?: unknown; profile?: unknown };
    idToken = body?.idToken;
    profile = cleanProfile(body?.profile);
  } catch {
    return NextResponse.json(INVALID_ARGUMENT, { status: 400, headers: cors });
  }
  if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > 8192) {
    return NextResponse.json(INVALID_ARGUMENT, { status: 400, headers: cors });
  }

  const store = demoDb();
  const ip = callerIpFromHeaders(req.headers);
  const ipOk = await takeAllowance(store, [
    { id: ip ? limitId(SCOPE, 'ip', ip) : undefined, kind: `${SCOPE}-ip`, caps: EXCHANGE_PER_IP },
  ]);
  if (!ipOk) return NextResponse.json(EXHAUSTED, { status: 429, headers: cors });

  const live = await verifyLiveIdToken(idToken);
  if (!live) return NextResponse.json(INVALID_TOKEN, { status: 401, headers: cors });

  const emailOk = await takeAllowance(store, [
    { id: limitId(SCOPE, 'email', live.email), kind: `${SCOPE}-email`, caps: EXCHANGE_PER_EMAIL },
  ]);
  if (!emailOk) return NextResponse.json(EXHAUSTED, { status: 429, headers: cors });

  const auth = demoAuth();
  try {
    await ensureDemoPass(store, live.email, profile.name);
  } catch (err) {
    // A missing pass is a worse demo, not a failed sign-in.
    console.error('[web] demo.pass:', err);
  }
  const { uid } = await ensureAppAccount(store, auth, {
    email: live.email,
    method: 'exchange',
    ...(profile.name ? { name: profile.name } : {}),
  });

  // Title and company fill gaps only: never over what the person has since
  // typed in the demo app.
  if (profile.title || profile.company) {
    try {
      const ref = store.collection(COLLECTIONS.users).doc(uid);
      const snap = await ref.get();
      const fill: Record<string, unknown> = {};
      if (profile.title && !snap.get('title')) fill.title = profile.title;
      if (profile.company && !snap.get('company')) fill.company = profile.company;
      if (Object.keys(fill).length > 0) await ref.set({ ...fill, updatedAt: new Date() }, { merge: true });
    } catch (err) {
      console.error('[web] demo.exchange profile:', err);
    }
  }

  return NextResponse.json({ token: await auth.createCustomToken(uid) }, { headers: cors });
}
