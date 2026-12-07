import { createHash, createHmac } from 'node:crypto';

import {
  COLLECTIONS,
  SUBCOLLECTIONS,
  WATCH_STREAM_DOC,
  heldTicketNames,
  mayWatch,
  parseZoomJoin,
  type SessionStreamDoc,
  type SessionZoomDoc,
} from '@kgc/shared';
import { normaliseEmail, registrationId } from '@kgc/scripts/src/lib/ids';
import { HOUR_MS, DAY_MS, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * `POST /api/zoom/signature` (T540): a Zoom Meeting SDK signature, and the
 * meeting's passcode, for one session the caller is allowed to watch.
 *
 * ── Who gets one ────────────────────────────────────────────────────────────
 *
 * Exactly who `firestore.rules` lets read `sessions/{id}/watch/stream`: an
 * organizer, or a registered caller, while the app is open, for a published
 * session, whose active ticket (or an extra on it) is in the stream's
 * `allowedTicketTypes` (empty means every ticket). Restated here because this
 * route reads with the Admin SDK, which skips the rules, and the passcode it
 * hands out is the one thing those rules were never asked to protect: it lives
 * in `sessionZoom/{id}`, which no client can read at all.
 *
 * The ticket is found the way the rules find it (the pointer on the profile,
 * checked against the caller's own address) and, failing that, at
 * `reg_` + sha256(email), which the rules cannot compute and this can. So this
 * route admits a superset of what the rules admit only in the case the rules
 * are known to get wrong: a ticket holder whose profile never got the pointer.
 *
 * ── What it never does ──────────────────────────────────────────────────────
 *
 *  - Return `ZOOM_SDK_SECRET`, or anything derived from it except the signed
 *    token. Errors are fixed strings.
 *  - Sign for a meeting the session does not name. The meeting number comes
 *    from the server-only document, never from the request.
 *  - Sign a host token. `role` is always 0, attendee.
 *
 * ── Without keys ────────────────────────────────────────────────────────────
 *
 * 503 `not-configured`, after the same checks, with the join link so the app
 * can fall back to "Open in Zoom" with the passcode already in it. Asking for
 * the checks first means an unentitled caller learns nothing either way.
 *
 * ── Rate limit ──────────────────────────────────────────────────────────────
 *
 * Per signed-in account only: 30 an hour, 200 a day. Not per IP, on purpose: a
 * keynote is a thousand phones behind the venue's one NAT address pressing the
 * button in the same minute, and one counter document for all of them would
 * both refuse real attendees and fall over on Firestore's per-document write
 * rate. A caller without a valid ID token is turned away before anything is
 * written.
 */

export interface DecodedToken {
  uid: string;
  email?: string;
  name?: string;
  registered?: unknown;
  roles?: unknown;
}

export interface SignatureDeps {
  db: Firestore;
  verifyIdToken: (token: string) => Promise<DecodedToken>;
  env: Record<string, string | undefined>;
  now: Date;
}

export interface SignatureResult {
  status: number;
  body: Record<string, unknown>;
}

export const ZOOM_SIGNATURE_LIMITS = { hour: 30, day: 200 };

/** How long a signature lasts. Zoom asks for at least 30 minutes and at most 48 hours. */
export const SIGNATURE_TTL_SECONDS = 2 * 60 * 60;

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function zoomKeys(env: Record<string, string | undefined>): { key: string; secret: string } | null {
  const key = (env.ZOOM_SDK_KEY ?? '').trim();
  const secret = (env.ZOOM_SDK_SECRET ?? '').trim();
  return key && secret ? { key, secret } : null;
}

const b64url = (input: Buffer | string) =>
  Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/**
 * The Meeting SDK JWT, as Zoom documents it at
 * https://developers.zoom.us/docs/meeting-sdk/auth/ : HS256, signed with the
 * app's Client Secret, carrying the Client ID as `appKey`, the meeting number
 * as `mn`, `role` 0 for an attendee, and `iat`/`exp`/`tokenExp`. `iat` is set
 * 30 seconds back so a phone whose clock runs a little behind the server's
 * does not see a token from the future.
 */
export function meetingSdkSignature(input: {
  sdkKey: string;
  sdkSecret: string;
  meetingNumber: string;
  nowMs: number;
  ttlSeconds?: number;
}): { token: string; expiresAt: number } {
  const iat = Math.floor(input.nowMs / 1000) - 30;
  const exp = iat + (input.ttlSeconds ?? SIGNATURE_TTL_SECONDS);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    appKey: input.sdkKey,
    mn: input.meetingNumber,
    role: 0,
    iat,
    exp,
    tokenExp: exp,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = b64url(createHmac('sha256', input.sdkSecret).update(unsigned).digest());
  return { token: `${unsigned}.${sig}`, expiresAt: exp * 1000 };
}

function limiterId(uid: string): string {
  return `lim_zoomsig_uid_${createHash('sha256').update(uid).digest('hex').slice(0, 24)}`;
}

const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}): SignatureResult => ({
  status,
  body: { error, message, ...extra },
});

function claimsOf(t: DecodedToken) {
  const roles = Array.isArray(t.roles) ? (t.roles as unknown[]).filter((r): r is string => typeof r === 'string') : [];
  const registered = t.registered === true;
  return { registered, organizer: registered && roles.includes('organizer') };
}

interface RegistrationShape {
  email?: string;
  altEmails?: string[];
  status?: string;
  ticketType?: string;
  extraNames?: string[];
}

function isMine(reg: RegistrationShape | undefined, email: string): boolean {
  if (!reg || !email) return false;
  const mine = normaliseEmail(email);
  return (reg.email ?? '').toLowerCase() === mine || (reg.altEmails ?? []).map((e) => e.toLowerCase()).includes(mine);
}

/** Every ticket name the caller holds, or [] when no active registration is theirs. */
async function ticketsHeld(db: Firestore, uid: string, email: string): Promise<string[]> {
  const profile = await db.collection(COLLECTIONS.users).doc(uid).get();
  const pointer = profile.exists ? (profile.data()?.registrationId as string | undefined) : undefined;
  const candidates = [pointer, email ? registrationId(email) : undefined].filter(
    (id, i, all): id is string => Boolean(id) && all.indexOf(id) === i,
  );
  for (const id of candidates) {
    const snap = await db.collection(COLLECTIONS.registrations).doc(id).get();
    const reg = snap.exists ? (snap.data() as RegistrationShape) : undefined;
    if (isMine(reg, email) && reg?.status === 'active') return heldTicketNames(reg);
  }
  return [];
}

async function appIsOpen(db: Firestore, nowMs: number): Promise<boolean> {
  const snap = await db.collection(COLLECTIONS.settings).doc('appAccess').get();
  const closesAtMs = Number((snap.data()?.values as { closesAtMs?: unknown } | undefined)?.closesAtMs ?? 0);
  // Fails open, as the rules do: absent or 0 means it never closes.
  return !closesAtMs || nowMs < closesAtMs;
}

export async function zoomSignature(
  deps: SignatureDeps,
  bearer: string | undefined,
  body: unknown,
): Promise<SignatureResult> {
  const sessionId = (body as { sessionId?: unknown } | null)?.sessionId;
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    return fail(400, 'invalid-argument', 'Name the session to join.');
  }
  if (!bearer) return fail(401, 'unauthenticated', 'Sign in to join this session.');

  let token: DecodedToken;
  try {
    token = await deps.verifyIdToken(bearer);
  } catch {
    return fail(401, 'unauthenticated', 'Sign in again to join this session.');
  }

  const { db, now } = deps;
  const allowed = await takeAllowance(
    db,
    [
      {
        id: limiterId(token.uid),
        kind: 'zoom-signature',
        caps: [
          { max: ZOOM_SIGNATURE_LIMITS.hour, windowMs: HOUR_MS },
          { max: ZOOM_SIGNATURE_LIMITS.day, windowMs: DAY_MS },
        ],
      },
    ],
    now,
  );
  if (!allowed) return fail(429, 'resource-exhausted', 'Too many tries. Wait a few minutes, then try again.');

  const claims = claimsOf(token);
  if (!claims.registered) return fail(403, 'permission-denied', 'Your account cannot join sessions.');
  if (!claims.organizer && !(await appIsOpen(db, now.getTime()))) {
    return fail(403, 'permission-denied', 'The app is closed for this event.');
  }

  const sessionRef = db.collection(COLLECTIONS.sessions).doc(sessionId);
  const [session, streamSnap, zoomSnap] = await Promise.all([
    sessionRef.get(),
    sessionRef.collection(SUBCOLLECTIONS.watch).doc(WATCH_STREAM_DOC).get(),
    db.collection(COLLECTIONS.sessionZoom).doc(sessionId).get(),
  ]);
  if (!session.exists || (!claims.organizer && session.data()?.status !== 'published')) {
    return fail(404, 'not-found', 'That session is not on the agenda.');
  }
  if (!streamSnap.exists) return fail(404, 'not-found', 'This session has no stream.');
  const stream = streamSnap.data() as SessionStreamDoc;

  if (!claims.organizer) {
    const held = await ticketsHeld(db, token.uid, token.email ?? '');
    if (!mayWatch(stream, held)) {
      return fail(403, 'permission-denied', 'Your ticket does not include this stream.');
    }
  }

  if (stream.provider !== 'zoom') return fail(409, 'not-zoom', 'This session does not stream on Zoom.');
  if (stream.state === 'ended') return fail(409, 'ended', 'This session has finished.');

  // The server-only document, or, for a stream saved before T540, what the
  // old stream document carried (its link may still hold the `pwd`).
  const zoom = zoomSnap.exists ? (zoomSnap.data() as SessionZoomDoc) : null;
  const legacy = zoom ? null : parseZoomJoin({ link: stream.watchUrl });
  const meetingNumber = zoom ? zoom.meetingNumber : legacy?.ok ? legacy.value.meetingNumber : null;
  const joinUrl = zoom?.joinUrl || stream.watchUrl;
  const passcode = zoom?.passcode ?? '';

  const keys = zoomKeys(deps.env);
  if (!keys) {
    return fail(503, 'not-configured', 'Joining inside the app is not switched on yet. Open it in Zoom.', { joinUrl });
  }
  if (!meetingNumber) {
    return fail(409, 'no-meeting-number', 'This Zoom link opens in Zoom.', { joinUrl });
  }

  const profile = await db.collection(COLLECTIONS.users).doc(token.uid).get();
  const displayName =
    String(profile.data()?.name ?? '').trim() || String(token.name ?? '').trim() || 'KGC attendee';

  const signed = meetingSdkSignature({
    sdkKey: keys.key,
    sdkSecret: keys.secret,
    meetingNumber,
    nowMs: now.getTime(),
  });

  return {
    status: 200,
    body: {
      sdkKey: keys.key,
      signature: signed.token,
      expiresAt: signed.expiresAt,
      meetingNumber,
      passcode,
      kind: zoom?.kind ?? (legacy?.ok ? legacy.value.kind : 'meeting'),
      displayName,
      joinUrl,
    },
  };
}
