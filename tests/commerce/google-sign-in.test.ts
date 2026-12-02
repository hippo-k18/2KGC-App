/**
 * App sign-in for everybody, and one account per address (T477).
 *
 * Sign in with Google and the emailed code both go through `ensureAppAccount`.
 * Pinned here against the Firestore and Auth emulators:
 *
 *   - any verified address gets a normal attendee account (the owner's
 *     2026-12-01 decision: every app account is the same, ticket or not);
 *   - a ticket holder's Google sign-in lands in the account the purchase made,
 *     and in an older code-made account with an auto-assigned uid: never a
 *     second account for one address;
 *   - claims already on an account (organizer roles, the demo flag) survive;
 *   - an unverified, forged or foreign-client token gets nothing.
 *
 * Run with: npm run test:commerce
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { provisionAttendeeAccount, uidForEmail } from '../../apps/web/src/lib/app-account-core.js';
import { ensureAppAccount } from '../../scripts/src/lib/app-sign-in.js';
import { signInWithGoogle } from '../../scripts/src/lib/google-sign-in.js';
import { registrationId } from '../../scripts/src/lib/ids.js';
import { otpDocId } from '../../scripts/src/lib/otp-ids.js';
import { verifySignInCode } from '../../scripts/src/lib/otp-core.js';

let db: Firestore;
let auth: Auth;

const CLIENT = 'test-web-client.apps.googleusercontent.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

function googleToken(email: string, extra: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b64({
    iss: 'https://accounts.google.com',
    aud: CLIENT,
    sub: `g-${email}`,
    email,
    email_verified: true,
    name: 'Google Name',
    iat: now,
    exp: now + 3600,
    ...extra,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}

const google = (token: string) => signInWithGoogle(db, auth, token, undefined, { clientIds: [CLIENT], keys, env: {} });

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
  await Promise.all([clear(COLLECTIONS.registrations), clear(COLLECTIONS.otpCodes), clear(COLLECTIONS.users)]);
  const users = await auth.listUsers(1000);
  await Promise.all(users.users.map((u) => auth.deleteUser(u.uid)));
});

const ticket = (email: string) =>
  db.collection(COLLECTIONS.registrations).doc(registrationId(email)).set({
    eventId: EVENT_ID,
    email,
    name: 'Ticket Name',
    ticketType: 'Main Conference',
    status: 'active',
    qrSecret: 'x',
  });

const ATTENDEE = { registered: true, roles: ['attendee'], eventId: EVENT_ID };

describe('Sign in with Google', () => {
  it('gives a stranger with no ticket a normal attendee account', async () => {
    const r = await google(googleToken('stranger@example.com'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const user = await auth.getUser(r.uid);
    expect(r.uid).toBe(uidForEmail('stranger@example.com'));
    expect(user.email).toBe('stranger@example.com');
    expect(user.emailVerified).toBe(true);
    expect(user.customClaims).toEqual(ATTENDEE);

    const profile = (await db.collection(COLLECTIONS.users).doc(r.uid).get()).data()!;
    expect(profile.name).toBe('Google Name');
    expect(profile.visibleInDirectory).toBe(false);
    // Nothing to set: no password prompt after a Google sign-in.
    expect(profile.mustChangePassword).toBeUndefined();
    expect(profile.mustSetPassword).toBeUndefined();
  });

  it('lands a ticket holder in the account their purchase made (same uid, profile untouched)', async () => {
    await ticket('ada@example.com');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'ada@example.com', name: 'Ada Buyer' });
    expect(provisioned.status).toBe('created');

    const r = await google(googleToken('Ada@Example.com'));
    expect(r.ok && r.uid).toBe(provisioned.uid);

    const list = await auth.listUsers(1000);
    expect(list.users.filter((u) => u.email === 'ada@example.com')).toHaveLength(1);
    const profile = (await db.collection(COLLECTIONS.users).doc(provisioned.uid!).get()).data()!;
    expect(profile.name).toBe('Ada Buyer');
  });

  it('retires an unchanged temporary password, so a Google sign-in lands on Home', async () => {
    await ticket('tmp@example.com');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'tmp@example.com', name: 'Tmp' });
    const ref = db.collection(COLLECTIONS.users).doc(provisioned.uid!);
    // Stamped as provisioning does when temporary passwords are on.
    await auth.updateUser(provisioned.uid!, { password: '123456' });
    await ref.update({ mustChangePassword: true });

    await google(googleToken('tmp@example.com'));
    expect((await ref.get()).get('mustChangePassword')).toBe(false);
    const after = await auth.getUser(provisioned.uid!);
    expect(after.providerData.some((p) => p.providerId === 'password')).toBe(false);
  });

  it('leaves a password the attendee chose alone', async () => {
    const u = await auth.createUser({ uid: uidForEmail('own@example.com'), email: 'own@example.com', password: 'chosen-by-me-1' });
    await db.collection(COLLECTIONS.users).doc(u.uid).set({ eventId: EVENT_ID, email: 'own@example.com', name: 'Own', mustChangePassword: false });
    await google(googleToken('own@example.com'));
    expect((await auth.getUser(u.uid)).providerData.some((p) => p.providerId === 'password')).toBe(true);
  });

  it('adopts an older account made with an auto-assigned uid instead of making a second', async () => {
    const old = await auth.createUser({ email: 'bo@example.com' });
    await auth.setCustomUserClaims(old.uid, ATTENDEE);

    const r = await google(googleToken('bo@example.com'));
    expect(r.ok && r.uid).toBe(old.uid);
    expect((await auth.listUsers(1000)).users).toHaveLength(1);
    // The address is now proven.
    expect((await auth.getUser(old.uid)).emailVerified).toBe(true);
  });

  it('then a purchase after a Google sign-in still finds the same account', async () => {
    const r = await google(googleToken('cy@example.com'));
    await ticket('cy@example.com');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'cy@example.com', name: 'Cy' });
    expect(provisioned.status).toBe('existing');
    expect(r.ok && r.uid).toBe(provisioned.uid);
  });

  it('keeps roles and flags already on the account', async () => {
    const u = await auth.createUser({ uid: uidForEmail('org@example.com'), email: 'org@example.com' });
    await auth.setCustomUserClaims(u.uid, { registered: true, roles: ['attendee', 'organizer'], eventId: EVENT_ID });
    await google(googleToken('org@example.com'));
    expect((await auth.getUser(u.uid)).customClaims?.roles).toEqual(['attendee', 'organizer']);

    // A refunded ticket's revoked claim is restored, other claims kept.
    const d = await auth.createUser({ email: 'demo@example.com' });
    await auth.setCustomUserClaims(d.uid, { registered: false, roles: ['attendee'], demo: true, eventId: EVENT_ID });
    await google(googleToken('demo@example.com'));
    expect((await auth.getUser(d.uid)).customClaims).toEqual({ ...ATTENDEE, demo: true });
  });

  it('refuses an unverified address, a forged signature and another app’s token, creating nothing', async () => {
    expect(await google(googleToken('x@example.com', { email_verified: false }))).toEqual({
      ok: false,
      reason: 'email-unverified',
    });
    const forged = googleToken('x@example.com').replace(/\.[^.]+$/, '.AAAA');
    expect(await google(forged)).toEqual({ ok: false, reason: 'invalid-token' });
    expect(await google(googleToken('x@example.com', { aud: 'someone-else' }))).toEqual({
      ok: false,
      reason: 'invalid-token',
    });
    expect(await google(undefined as unknown as string)).toEqual({ ok: false, reason: 'invalid-argument' });
    expect((await auth.listUsers(1000)).users).toHaveLength(0);
  });

  it('ignores any role the client might put in the Google token', async () => {
    const r = await google(googleToken('eve@example.com', { roles: ['organizer'], registered: true, admin: true }));
    expect(r.ok && (await auth.getUser(r.uid)).customClaims).toEqual(ATTENDEE);
  });

  it('two simultaneous first sign-ins make one account', async () => {
    const [a, b] = await Promise.all([google(googleToken('race@example.com')), google(googleToken('race@example.com'))]);
    expect(a.ok && b.ok && a.uid === b.uid).toBe(true);
    expect((await auth.listUsers(1000)).users).toHaveLength(1);
  });
});

describe('the emailed code, same account step', () => {
  async function issueCode(email: string) {
    await db.doc(`${COLLECTIONS.otpCodes}/${otpDocId(email)}`).set({
      eventId: EVENT_ID,
      email,
      code: '123456',
      attempts: 0,
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    });
  }

  it('signs in an address with no ticket, asking for a password next as before', async () => {
    await issueCode('nobody@example.com');
    const r = await verifySignInCode(db, auth, 'nobody@example.com', '123456', undefined);
    expect(r.ok).toBe(true);
    const user = await auth.getUserByEmail('nobody@example.com');
    expect(user.customClaims).toEqual(ATTENDEE);
    const profile = (await db.collection(COLLECTIONS.users).doc(user.uid).get()).data()!;
    expect(profile.mustSetPassword).toBe(true);
  });

  it('code then Google for one address is one account', async () => {
    await ticket('dee@example.com');
    await issueCode('dee@example.com');
    await verifySignInCode(db, auth, 'dee@example.com', '123456', undefined);
    const before = await auth.getUserByEmail('dee@example.com');
    const r = await google(googleToken('dee@example.com'));
    expect(r.ok && r.uid).toBe(before.uid);
    const profile = (await db.collection(COLLECTIONS.users).doc(before.uid).get()).data()!;
    expect(profile.name).toBe('Ticket Name');
  });

  it('ensureAppAccount reports the ticket for logs only; the claims are the same either way', async () => {
    await ticket('t@example.com');
    const withTicket = await ensureAppAccount(db, auth, { email: 't@example.com', method: 'google' });
    const without = await ensureAppAccount(db, auth, { email: 'n@example.com', method: 'google' });
    expect(withTicket.hasTicket).toBe(true);
    expect(without.hasTicket).toBe(false);
    expect((await auth.getUser(withTicket.uid)).customClaims).toEqual(
      (await auth.getUser(without.uid)).customClaims,
    );
  });
});
