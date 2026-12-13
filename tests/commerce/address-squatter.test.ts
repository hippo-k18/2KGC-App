/**
 * The address squatter (T565, found by the T560 re-gate).
 *
 * Anyone signed in can put a free address on their own account through the
 * public Auth API (`accounts:update`), or make a new account holding it
 * (`accounts:signUp`). Either leaves it unverified. `ensureAppAccount` used to
 * find that account by email when the real owner later proved the address (a
 * code, Google, Apple), sign them in to it and mark it verified. The squatter's
 * existing session then refreshed into a verified token for the owner's
 * address: the Demo exchange as them, their registration and QR secret.
 *
 * Pinned here against the Firestore and Auth emulators:
 *
 *   - the exact repro with no Apple: code-made attacker, `accounts:update`,
 *     victim signs in by code;
 *   - the same by `accounts:signUp` with a password;
 *   - Google and Apple (real address, and a Hide My Email account moved onto
 *     the victim's address) as the victim's sign-in;
 *   - the Demo exchange's own `ensureAppAccount` call;
 *   - legitimate holders still land where they did: the ticket holder's
 *     derived uid, an organizer, a verified account with an automatic uid.
 *
 * Run with: npm run test:commerce
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { provisionAttendeeAccount } from '../../apps/web/src/lib/app-account-core.js';
import { ensureAppAccount, findAppAccount, releasedAddress } from '../../scripts/src/lib/app-sign-in.js';
import { hashNonce } from '../../scripts/src/lib/apple-id-token.js';
import { signInWithApple } from '../../scripts/src/lib/apple-sign-in.js';
import { signInWithGoogle } from '../../scripts/src/lib/google-sign-in.js';
import { registrationId } from '../../scripts/src/lib/ids.js';
import { otpDocId } from '../../scripts/src/lib/otp-ids.js';
import { verifySignInCode } from '../../scripts/src/lib/otp-core.js';

let db: Firestore;
let auth: Auth;

const ATTACKER = 'mallory@attacker.example';
const VICTIM = 'victim.person@example.com';
const ATTENDEE = { registered: true, roles: ['attendee'], eventId: EVENT_ID };

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const GOOGLE_CLIENT = 'test-web-client.apps.googleusercontent.com';
const googleKeys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }];
function googleToken(email: string) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b64({
    iss: 'https://accounts.google.com',
    aud: GOOGLE_CLIENT,
    sub: `g-${email}`,
    email,
    email_verified: true,
    name: 'Google Name',
    iat: now,
    exp: now + 3600,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}
const google = (email: string) =>
  signInWithGoogle(db, auth, googleToken(email), undefined, { clientIds: [GOOGLE_CLIENT], keys: googleKeys, env: {} });

const APPLE_AUD = 'tech.knowledgegraph.kgc.preview';
const NONCE = 'nonce-for-the-test-0123456789';
const RELAY = 'q7w8e9@privaterelay.appleid.com';
const appleKeys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'a1' }];
function appleToken(sub: string, email: string) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'a1' });
  const body = b64({
    iss: 'https://appleid.apple.com',
    aud: APPLE_AUD,
    sub,
    email,
    email_verified: 'true',
    ...(email.endsWith('@privaterelay.appleid.com') ? { is_private_email: 'true' } : {}),
    nonce: hashNonce(NONCE),
    iat: now,
    exp: now + 600,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}
const apple = (sub: string, email: string) =>
  signInWithApple(db, auth, { identityToken: appleToken(sub, email), nonce: NONCE }, undefined, {
    keys: appleKeys,
    audiences: [APPLE_AUD],
    revocation: null,
  });

const AUTH_HOST = () => `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;

async function rest(path: string, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${AUTH_HOST()}/${path}?key=emulator`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

interface Session {
  idToken: string;
  refreshToken: string;
}

/** What the app holds after `signInWithCustomToken`. */
async function session(customToken: string): Promise<Session> {
  const r = await rest('identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken', {
    token: customToken,
    returnSecureToken: true,
  });
  if (r.status !== 200) throw new Error(`custom token sign-in failed: ${JSON.stringify(r.json)}`);
  return { idToken: r.json.idToken as string, refreshToken: r.json.refreshToken as string };
}

/** What the attacker does with their own ID token: put the victim's address on the account. */
async function changeOwnEmail(idToken: string, email: string): Promise<Session> {
  const r = await rest('identitytoolkit.googleapis.com/v1/accounts:update', { idToken, email, returnSecureToken: true });
  if (r.status !== 200) throw new Error(`accounts:update failed: ${JSON.stringify(r.json)}`);
  return { idToken: r.json.idToken as string, refreshToken: r.json.refreshToken as string };
}

/** The app's token refresh. Null when the session is no longer good. */
async function refresh(refreshToken: string): Promise<string | null> {
  const res = await fetch(`${AUTH_HOST()}/securetoken.googleapis.com/v1/token?key=emulator`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { id_token?: string };
  return body.id_token ?? null;
}

/**
 * Whether the Demo exchange (`verifyLiveIdToken`) would accept this ID token as
 * `email`: `verifyIdToken` with revocation on, then a verified address, or an
 * unverified one on the address's own derived uid with the `registered` claim.
 */
async function exchangeAccepts(idToken: string, email: string): Promise<boolean> {
  try {
    const d = await auth.verifyIdToken(idToken, true);
    if (d.email !== email) return false;
    if (d.email_verified === true) return true;
    return d.registered === true && d.uid === registrationId(email);
  } catch {
    return false;
  }
}

async function issueCode(email: string, code = '123456') {
  await db.doc(`${COLLECTIONS.otpCodes}/${otpDocId(email)}`).set({
    eventId: EVENT_ID,
    email,
    code,
    attempts: 0,
    expiresAt: new Date(Date.now() + 600_000),
    createdAt: new Date(),
  });
}

/** Sign in by emailed code, as the app does; returns the uid the token is for. */
async function codeSignIn(email: string): Promise<{ uid: string; token: string }> {
  await issueCode(email);
  const r = await verifySignInCode(db, auth, email, '123456', undefined);
  if (!r.ok) throw new Error(`code sign-in failed: ${r.reason}`);
  const uid = JSON.parse(Buffer.from(r.token.split('.')[1], 'base64url').toString()).uid as string;
  return { uid, token: r.token };
}

const ticket = (email: string) =>
  db.collection(COLLECTIONS.registrations).doc(registrationId(email)).set({
    eventId: EVENT_ID,
    email,
    name: 'Victim Ticket',
    ticketType: 'Main Conference',
    status: 'active',
    qrSecret: 'victim-qr-secret',
  });

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Needs the Firestore and Auth emulators. Use: npm run test:commerce');
  }
  if (!getApps().length) initializeApp({ projectId: 'kgc-conference-app-and-website' });
  db = getFirestore();
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Already configured by another file in the same run.
  }
  auth = getAuth();
});

async function clear(collection: string) {
  const snap = await db.collection(collection).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

beforeEach(async () => {
  await Promise.all(
    [COLLECTIONS.registrations, COLLECTIONS.otpCodes, COLLECTIONS.users, COLLECTIONS.appleSignIns, COLLECTIONS.rateLimits].map(clear),
  );
  const users = await auth.listUsers(1000);
  await Promise.all(users.users.map((u) => auth.deleteUser(u.uid)));
});

/**
 * The T560 re-gate's repro, variant B without Apple: the attacker signs in by
 * code with their own address, then moves the account to the victim's (an
 * address with no account yet). Returns the attacker's live session.
 */
/**
 * Revocation is checked to the second (`auth_time` against `validSince`), so a
 * token minted in the same second as the revocation still passes. In real life
 * the victim signs in long after; here, a second's pause stands for that.
 */
const later = () => new Promise((r) => setTimeout(r, 1100));

async function squatByEmailChange(): Promise<{ attackerUid: string; attacker: Session }> {
  await ticket(VICTIM);
  const mine = await codeSignIn(ATTACKER);
  const first = await session(mine.token);
  const moved = await changeOwnEmail(first.idToken, VICTIM);
  const user = await auth.getUser(mine.uid);
  expect(user.email).toBe(VICTIM);
  expect(user.emailVerified).toBe(false);
  // Before the fix's point of action: unverified, not the victim's uid, so the
  // exchange already refuses this session.
  expect(await exchangeAccepts(moved.idToken, VICTIM)).toBe(false);
  await later();
  return { attackerUid: mine.uid, attacker: moved };
}

/** Everything that must hold once the victim has proved the address, whichever way. */
async function expectVictimSafe(victimUid: string, attackerUid: string, attacker: Session) {
  expect(victimUid).toBe(registrationId(VICTIM));
  expect(victimUid).not.toBe(attackerUid);

  const victim = await auth.getUser(victimUid);
  expect(victim.email).toBe(VICTIM);
  expect(victim.emailVerified).toBe(true);

  // The attacker's account: still there, unverified, no longer on the address.
  const after = await auth.getUser(attackerUid);
  expect(after.email).not.toBe(VICTIM);
  expect(after.emailVerified).toBe(false);
  expect(after.disabled).toBe(false);

  // The attacker's session is over. The token they hold is revoked, so the
  // Demo exchange refuses it, as does anything else checking revocation. Live
  // Auth also refuses the refresh outright; the emulator still answers one,
  // so whatever it mints is checked too: revoked, and not the victim's.
  expect(await exchangeAccepts(attacker.idToken, VICTIM)).toBe(false);
  await expect(auth.verifyIdToken(attacker.idToken, true)).rejects.toMatchObject({ code: 'auth/id-token-revoked' });
  const refreshed = await refresh(attacker.refreshToken);
  if (refreshed) {
    expect(await exchangeAccepts(refreshed, VICTIM)).toBe(false);
    await expect(auth.verifyIdToken(refreshed, true)).rejects.toMatchObject({ code: 'auth/id-token-revoked' });
    const claims = JSON.parse(Buffer.from(refreshed.split('.')[1], 'base64url').toString()) as { email?: string };
    expect(claims.email).not.toBe(VICTIM);
  }

  // One account per address, and it is the victim's.
  expect((await auth.getUserByEmail(VICTIM)).uid).toBe(victimUid);
  expect((await findAppAccount(auth, VICTIM))?.uid).toBe(victimUid);
}

describe('an account that put the victim’s address on itself (T565)', () => {
  it('the exact repro: the victim’s code sign-in gets its own account, never the attacker’s', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();

    const victim = await codeSignIn(VICTIM);
    await expectVictimSafe(victim.uid, attackerUid, attacker);

    // The victim gets a fresh account that holds the ticket and, like any
    // code sign-in since T571, asks for no password.
    const profile = await db.collection(COLLECTIONS.users).doc(victim.uid).get();
    expect(profile.get('email')).toBe(VICTIM);
    expect(profile.get('mustSetPassword')).toBeUndefined();
    expect(profile.get('appOnly')).toBeUndefined();
    const victimSession = await session(victim.token);
    expect(await exchangeAccepts(victimSession.idToken, VICTIM)).toBe(true);

    // The attacker's account went back to the address its profile was made
    // with, unverified, and its profile was not touched.
    const after = await auth.getUser(attackerUid);
    expect(after.email).toBe(ATTACKER);
    expect((await db.collection(COLLECTIONS.users).doc(attackerUid).get()).get('email')).toBe(ATTACKER);
  });

  it('the attacker gets nothing back by signing in again after the victim', async () => {
    const { attackerUid } = await squatByEmailChange();
    const victim = await codeSignIn(VICTIM);

    // Their own address still reaches their own account, and only that.
    const again = await codeSignIn(ATTACKER);
    expect(again.uid).toBe(attackerUid);
    const s = await session(again.token);
    expect(await exchangeAccepts(s.idToken, VICTIM)).toBe(false);

    // Moving onto the victim's address again is refused: it has an owner now.
    await expect(changeOwnEmail(s.idToken, VICTIM)).rejects.toThrow(/EMAIL_EXISTS/);
    expect((await auth.getUser(victim.uid)).email).toBe(VICTIM);
  });

  it('a placeholder that never receives mail, when the attacker’s own address has been taken since', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    // Someone else now holds the attacker's original address.
    await auth.createUser({ email: ATTACKER, emailVerified: true });

    const victim = await codeSignIn(VICTIM);
    await expectVictimSafe(victim.uid, attackerUid, attacker);
    expect((await auth.getUser(attackerUid)).email).toBe(releasedAddress(attackerUid));
  });

  it('accounts:signUp with the victim’s address and a password: the victim still gets their own account', async () => {
    await ticket(VICTIM);
    const signUp = await rest('identitytoolkit.googleapis.com/v1/accounts:signUp', {
      email: VICTIM,
      password: 'attacker-knows-this-1',
      returnSecureToken: true,
    });
    expect(signUp.status).toBe(200);
    const attackerUid = signUp.json.localId as string;
    const attacker = { idToken: signUp.json.idToken as string, refreshToken: signUp.json.refreshToken as string };
    await later();

    const victim = await codeSignIn(VICTIM);
    await expectVictimSafe(victim.uid, attackerUid, attacker);

    // The attacker's password does not open the victim's account.
    const pw = await rest('identitytoolkit.googleapis.com/v1/accounts:signInWithPassword', {
      email: VICTIM,
      password: 'attacker-knows-this-1',
      returnSecureToken: true,
    });
    expect(pw.status).not.toBe(200);
    // No profile to restore from: a placeholder.
    expect((await auth.getUser(attackerUid)).email).toBe(releasedAddress(attackerUid));
  });

  it('Google as the victim’s sign-in', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    const r = await google(VICTIM);
    if (!r.ok) throw new Error(`google sign-in failed: ${r.reason}`);
    await expectVictimSafe(r.uid, attackerUid, attacker);
    // The Google identity is linked to the victim's account, not the attacker's.
    expect((await auth.getUser(r.uid)).providerData.some((p) => p.providerId === 'google.com')).toBe(true);
    expect((await auth.getUser(attackerUid)).providerData.some((p) => p.providerId === 'google.com')).toBe(false);
  });

  it('Apple with the victim’s real address as the victim’s sign-in', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    const r = await apple('s-victim', VICTIM);
    if (!r.ok) throw new Error(`apple sign-in failed: ${r.reason}`);
    await expectVictimSafe(r.uid, attackerUid, attacker);
    expect(r.hasTicket).toBe(true);
    expect((await db.collection(COLLECTIONS.appleSignIns).doc('s-victim').get()).get('uid')).toBe(r.uid);
  });

  it('T560 variant B: a Hide My Email account moved onto the victim’s address, then the victim’s code, then Apple', async () => {
    await ticket(VICTIM);
    const relay = await apple('s-mallory', RELAY);
    if (!relay.ok) throw new Error('relay sign-in failed');
    const first = await session(relay.token);
    const moved = await changeOwnEmail(first.idToken, VICTIM);
    await later();

    const victim = await codeSignIn(VICTIM);
    await expectVictimSafe(victim.uid, relay.uid, moved);
    // The relay account got its relay address back.
    expect((await auth.getUser(relay.uid)).email).toBe(RELAY);

    // The attacker's Apple ID still leads only to their own relay account.
    const back = await apple('s-mallory', RELAY);
    expect(back.ok && back.uid).toBe(relay.uid);
    const s = back.ok ? await session(back.token) : null;
    expect(s && (await exchangeAccepts(s.idToken, VICTIM))).toBe(false);
    expect((await auth.getUser(victim.uid)).email).toBe(VICTIM);
  });

  it('the Demo exchange’s own ensureAppAccount call (and the demo code, Google and Apple routes, which share it)', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    const r = await ensureAppAccount(db, auth, { email: VICTIM, method: 'exchange' });
    expect(r.created).toBe(true);
    await expectVictimSafe(r.uid, attackerUid, attacker);
  });

  it('a purchase that adopted the squatter does not make it the owner', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    // Provisioning finds accounts by email; it stamps claims but proves nothing.
    const p = await provisionAttendeeAccount(auth, db, { email: VICTIM, name: 'Victim' });
    expect(p.uid).toBe(attackerUid);
    const victim = await codeSignIn(VICTIM);
    await expectVictimSafe(victim.uid, attackerUid, attacker);
  });

  it('two sign-ins by the victim at once make one account', async () => {
    const { attackerUid, attacker } = await squatByEmailChange();
    await Promise.all([issueCode(VICTIM)]);
    const [a, b] = await Promise.all([
      ensureAppAccount(db, auth, { email: VICTIM, method: 'code' }),
      ensureAppAccount(db, auth, { email: VICTIM, method: 'google' }),
    ]);
    expect(a.uid).toBe(b.uid);
    await expectVictimSafe(a.uid, attackerUid, attacker);
  });
});

describe('legitimate holders are still signed in to their own account (T565)', () => {
  it('a ticket holder’s purchase-made account (derived uid, unverified)', async () => {
    await ticket(VICTIM);
    const p = await provisionAttendeeAccount(auth, db, { email: VICTIM, name: 'Victim' });
    expect(p.uid).toBe(registrationId(VICTIM));
    expect((await auth.getUser(p.uid!)).emailVerified).toBe(false);
    const r = await codeSignIn(VICTIM);
    expect(r.uid).toBe(p.uid);
    expect((await auth.getUser(p.uid!)).emailVerified).toBe(true);
  });

  it('an organizer account with an automatic uid and an unverified address', async () => {
    const org = await auth.createUser({ email: 'organizer@example.com' });
    await auth.setCustomUserClaims(org.uid, { registered: true, roles: ['attendee', 'organizer'], eventId: EVENT_ID });
    const r = await codeSignIn('organizer@example.com');
    expect(r.uid).toBe(org.uid);
    const after = await auth.getUser(org.uid);
    expect(after.email).toBe('organizer@example.com');
    expect(after.customClaims?.roles).toEqual(['attendee', 'organizer']);
  });

  it('an account with an automatic uid that verified its own address', async () => {
    const own = await auth.createUser({ email: 'verified@example.com', emailVerified: true });
    await auth.setCustomUserClaims(own.uid, ATTENDEE);
    expect((await codeSignIn('verified@example.com')).uid).toBe(own.uid);
    const g = await google('verified@example.com');
    expect(g.ok && g.uid).toBe(own.uid);
  });

  it('an account an organizer moved to a corrected address (verified by the dashboard)', async () => {
    const moved = await auth.createUser({ uid: registrationId('typo@example.com'), email: 'right@example.com', emailVerified: true });
    await auth.setCustomUserClaims(moved.uid, ATTENDEE);
    expect((await codeSignIn('right@example.com')).uid).toBe(moved.uid);
  });
});
