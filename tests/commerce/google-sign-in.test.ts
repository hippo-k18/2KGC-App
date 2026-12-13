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
    // Not an attendee on organizer lists until there is a ticket (T478).
    expect(profile.appOnly).toBe(true);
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
    // The pre-T477 code sign-in made these verified (`createUser({ email,
    // emailVerified: true })`). An UNverified account with an automatic uid
    // is one whose holder put the address on it themselves, and is not
    // adopted (T565, tests/commerce/address-squatter.test.ts).
    const old = await auth.createUser({ email: 'bo@example.com', emailVerified: true });
    await auth.setCustomUserClaims(old.uid, ATTENDEE);

    const r = await google(googleToken('bo@example.com'));
    expect(r.ok && r.uid).toBe(old.uid);
    expect((await auth.listUsers(1000)).users).toHaveLength(1);
    expect((await auth.getUser(old.uid)).emailVerified).toBe(true);
  });

  it('then a purchase after a Google sign-in still finds the same account', async () => {
    const r = await google(googleToken('cy@example.com'));
    await ticket('cy@example.com');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'cy@example.com', name: 'Cy' });
    expect(provisioned.status).toBe('existing');
    expect(r.ok && r.uid).toBe(provisioned.uid);
    // The purchase makes the app account an attendee on organizer lists.
    expect((await db.collection(COLLECTIONS.users).doc(provisioned.uid!).get()).get('appOnly')).toBe(false);
  });

  it('keeps roles and flags already on the account', async () => {
    const u = await auth.createUser({ uid: uidForEmail('org@gmail.com'), email: 'org@gmail.com' });
    await auth.setCustomUserClaims(u.uid, { registered: true, roles: ['attendee', 'organizer'], eventId: EVENT_ID });
    await google(googleToken('org@gmail.com'));
    expect((await auth.getUser(u.uid)).customClaims?.roles).toEqual(['attendee', 'organizer']);

    // A refunded ticket's revoked claim is restored, other claims kept.
    // (A Gmail address: a non-Gmail one is refused for a flagged account, below.)
    const d = await auth.createUser({ email: 'demo.person@gmail.com' });
    await auth.setCustomUserClaims(d.uid, { registered: false, roles: ['attendee'], demo: true, eventId: EVENT_ID });
    await google(googleToken('demo.person@gmail.com'));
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

  it('signs in an address with no ticket, asking for no password (T571)', async () => {
    await issueCode('nobody@example.com');
    const r = await verifySignInCode(db, auth, 'nobody@example.com', '123456', undefined);
    expect(r.ok).toBe(true);
    const user = await auth.getUserByEmail('nobody@example.com');
    expect(user.customClaims).toEqual(ATTENDEE);
    const profile = (await db.collection(COLLECTIONS.users).doc(user.uid).get()).data()!;
    expect(profile.appOnly).toBe(true);
    expect(profile.mustSetPassword).toBeUndefined();
    expect(profile.mustChangePassword).toBeUndefined();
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
    expect(profile.appOnly).toBeUndefined();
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

/**
 * T478 blocker 1. An organizer corrects a ticket from a mistyped address to the
 * real one; the dashboard's `moveAppAccount` moves the Auth account to the new
 * address and it KEEPS the uid derived from the old one. Whoever controls the
 * old address must not get that account, by code, by Google or by buying.
 */
describe('after an organizer corrects a ticket address', () => {
  const OLD = 'rob.real@gmial.com';
  const NEW = 'rob.real@example.com';

  /** The dashboard's moveAppAccount, reduced to its two writes. */
  async function correct(): Promise<string> {
    await ticket(OLD);
    const p = await provisionAttendeeAccount(auth, db, { email: OLD, name: 'Rob Real' });
    expect(p.uid).toBe(uidForEmail(OLD));
    await auth.updateUser(p.uid!, { email: NEW, emailVerified: true });
    await db.collection(COLLECTIONS.users).doc(p.uid!).update({ email: NEW });
    await db.collection(COLLECTIONS.registrations).doc(registrationId(OLD)).update({ email: NEW });
    return p.uid!;
  }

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

  async function uidOfToken(token: string): Promise<string> {
    // A custom token's payload names the uid it signs in as.
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).uid;
  }

  it('a code for the old address gets a new account, not the corrected one', async () => {
    const moved = await correct();
    await issueCode(OLD);
    const r = await verifySignInCode(db, auth, OLD, '123456', undefined);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const uid = await uidOfToken(r.token);
    expect(uid).not.toBe(moved);
    expect((await auth.getUser(uid)).email).toBe(OLD);
    // The corrected account is untouched.
    const victim = await auth.getUser(moved);
    expect(victim.email).toBe(NEW);
    expect((await db.collection(COLLECTIONS.users).doc(moved).get()).get('email')).toBe(NEW);
  });

  it('Google for the old address gets a new account, not the corrected one', async () => {
    const moved = await correct();
    const r = await google(googleToken(OLD));
    expect(r.ok).toBe(true);
    expect(r.ok && r.uid).not.toBe(moved);
    expect(r.ok && (await auth.getUser(r.uid)).email).toBe(OLD);
  });

  it('the corrected person still signs in to their own account', async () => {
    const moved = await correct();
    const r = await google(googleToken(NEW));
    expect(r.ok && r.uid).toBe(moved);
  });

  it('a later purchase by the old address does not merge into the corrected account', async () => {
    const moved = await correct();
    const p = await provisionAttendeeAccount(auth, db, { email: OLD, name: 'Someone Else' });
    expect(p.status).toBe('created');
    expect(p.uid).not.toBe(moved);
    expect((await auth.getUser(p.uid!)).email).toBe(OLD);
    expect((await auth.getUser(moved)).email).toBe(NEW);
  });

  it('two simultaneous first sign-ins by the old address still make one new account', async () => {
    const moved = await correct();
    const [a, b] = await Promise.all([google(googleToken(OLD)), google(googleToken(OLD))]);
    expect(a.ok && b.ok && a.uid === b.uid && a.uid !== moved).toBe(true);
    expect((await auth.listUsers(1000)).users.filter((u) => u.email === OLD)).toHaveLength(1);
  });
});

/**
 * T478 item 5. Google says a non-Gmail address was verified at some point, not
 * that this person holds it today. An account with more than attendee access
 * is not handed over on that alone.
 */
describe('Google into an account with more than attendee access', () => {
  async function account(email: string, claims: Record<string, unknown>, uid = uidForEmail(email)) {
    const u = await auth.createUser({ uid, email });
    await auth.setCustomUserClaims(u.uid, claims);
    return u.uid;
  }

  it('refuses a non-Gmail Google sign-in into an organizer account, creating and changing nothing', async () => {
    const uid = await account('org@company.example', { registered: true, roles: ['attendee', 'organizer'], eventId: EVENT_ID });
    expect(await google(googleToken('org@company.example'))).toEqual({ ok: false, reason: 'use-code' });
    expect((await auth.getUser(uid)).providerData.some((p) => p.providerId === 'google.com')).toBe(false);
    expect((await auth.listUsers(1000)).users).toHaveLength(1);
  });

  it('refuses it into the demo login', async () => {
    await account('demo@knowledgegraph.example', { registered: true, roles: ['attendee'], demo: true, eventId: EVENT_ID }, 'demoUid1');
    expect(await google(googleToken('demo@knowledgegraph.example'))).toEqual({ ok: false, reason: 'use-code' });
  });

  it('allows it for a Gmail address', async () => {
    const uid = await account('boss@gmail.com', { registered: true, roles: ['attendee', 'organizer'], eventId: EVENT_ID });
    const r = await google(googleToken('boss@gmail.com'));
    expect(r.ok && r.uid).toBe(uid);
  });

  it('allows it when that Google identity is already linked to the account', async () => {
    const uid = await account('org2@company.example', { registered: true, roles: ['organizer'], eventId: EVENT_ID });
    await auth.updateUser(uid, {
      providerToLink: { providerId: 'google.com', uid: 'g-org2@company.example', email: 'org2@company.example' },
    });
    const r = await google(googleToken('org2@company.example'));
    expect(r.ok && r.uid).toBe(uid);
    // A different Google identity for the same address is still refused.
    expect(await google(googleToken('org2@company.example', { sub: 'someone-else' }))).toEqual({
      ok: false,
      reason: 'use-code',
    });
  });

  it('a plain attendee account with a non-Gmail address is unaffected, and gets the Google link', async () => {
    const uid = await account('pat@company.example', ATTENDEE);
    const r = await google(googleToken('pat@company.example'));
    expect(r.ok && r.uid).toBe(uid);
    const linked = (await auth.getUser(uid)).providerData.find((p) => p.providerId === 'google.com');
    expect(linked?.uid).toBe('g-pat@company.example');
  });

  it('the emailed code still works for the organizer', async () => {
    const uid = await account('org3@company.example', { registered: true, roles: ['organizer'], eventId: EVENT_ID });
    await db.doc(`${COLLECTIONS.otpCodes}/${otpDocId('org3@company.example')}`).set({
      eventId: EVENT_ID,
      email: 'org3@company.example',
      code: '123456',
      attempts: 0,
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    });
    const r = await verifySignInCode(db, auth, 'org3@company.example', '123456', undefined);
    expect(r.ok).toBe(true);
    expect((await auth.getUser(uid)).customClaims?.roles).toEqual(['organizer']);
  });
});
