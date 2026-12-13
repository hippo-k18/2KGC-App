/**
 * Sign in with Apple (T553), against the Firestore and Auth emulators.
 *
 *   - a real address Apple verified lands in the account for that address, so
 *     a ticket holder lands on their ticket (uid `registrationId(email)`);
 *   - a Hide My Email relay gets its own ticketless account, and can link a
 *     ticket under another address only with the code mailed to that address;
 *   - after the link, the same Apple identity signs in to the ticket holder;
 *   - forged, foreign, expired and replayed-nonce tokens get nothing;
 *   - takeover attempts on the link (no code, wrong code, a code for another
 *     address, a caller who never signed in with Apple) move nothing;
 *   - the session's ID token says `email_verified`, which is what the Demo
 *     Conference exchange accepts for any account, ticket or not;
 *   - deleting the account revokes Apple's token and removes the link.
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
import { deleteAccountData } from '../../apps/web/src/lib/account-deletion-core.js';
import { hashNonce } from '../../scripts/src/lib/apple-id-token.js';
import { linkAppleTicket, signInWithApple, type AppleSignInInput } from '../../scripts/src/lib/apple-sign-in.js';
import { registrationId } from '../../scripts/src/lib/ids.js';
import { otpDocId } from '../../scripts/src/lib/otp-ids.js';

let db: Firestore;
let auth: Auth;

const AUD = 'tech.knowledgegraph.kgc.preview';
const NONCE = 'nonce-for-the-test-0123456789';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'a1' }];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const ATTENDEE = { registered: true, roles: ['attendee'], eventId: EVENT_ID };
const RELAY = 'k3x9q2@privaterelay.appleid.com';

function appleToken(sub: string, email: string | undefined, extra: Record<string, unknown> = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'a1' });
  const body = b64({
    iss: 'https://appleid.apple.com',
    aud: AUD,
    sub,
    ...(email ? { email, email_verified: 'true' } : {}),
    ...(email?.endsWith('@privaterelay.appleid.com') ? { is_private_email: 'true' } : {}),
    nonce: hashNonce(NONCE),
    iat: now,
    exp: now + 600,
    ...extra,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}

const revocations: { url: string; body: URLSearchParams }[] = [];
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const revocation = {
  teamId: '2CCJX7WC3H',
  keyId: 'TESTKEY123',
  privateKeyPem: ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
};
const fakeApple = async (url: string, init: { body: string }) => {
  revocations.push({ url, body: new URLSearchParams(init.body) });
  return { ok: true, status: 200, json: async () => ({ refresh_token: 'apple-refresh-1' }) };
};

const apple = (input: AppleSignInInput) =>
  signInWithApple(db, auth, { nonce: NONCE, ...input }, undefined, {
    keys,
    audiences: [AUD],
    revocation: null,
  });

/** What the app holds after `signInWithCustomToken`: a real emulator ID token. */
async function idTokenFor(customToken: string): Promise<string> {
  const res = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=emulator`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: customToken, returnSecureToken: true }) },
  );
  const body = (await res.json()) as { idToken?: string };
  if (!body.idToken) throw new Error(`emulator sign-in failed: ${JSON.stringify(body)}`);
  return body.idToken;
}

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
  revocations.length = 0;
  await Promise.all(
    [COLLECTIONS.registrations, COLLECTIONS.otpCodes, COLLECTIONS.users, COLLECTIONS.appleSignIns, COLLECTIONS.rateLimits].map(clear),
  );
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

describe('Sign in with Apple', () => {
  it('gives a real verified address a normal account, storing the first-time name', async () => {
    const r = await apple({
      identityToken: appleToken('s-ada', 'Ada@Example.com'),
      fullName: { givenName: 'Ada', familyName: 'Lovelace' },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.uid).toBe(registrationId('ada@example.com'));
    expect(r.hasTicket).toBe(false);
    const user = await auth.getUser(r.uid);
    expect(user.emailVerified).toBe(true);
    expect(user.customClaims).toEqual(ATTENDEE);
    const profile = (await db.collection(COLLECTIONS.users).doc(r.uid).get()).data()!;
    expect(profile.name).toBe('Ada Lovelace');
    expect(profile.mustSetPassword).toBeUndefined();
    expect((await db.collection(COLLECTIONS.appleSignIns).doc('s-ada').get()).data()).toMatchObject({
      uid: r.uid,
      clientId: AUD,
      appleEmail: 'ada@example.com',
    });

    // The second sign-in has no name and no email: found by `sub`, name kept.
    const again = await apple({ identityToken: appleToken('s-ada', undefined) });
    expect(again.ok && again.uid).toBe(r.uid);
    expect((await db.collection(COLLECTIONS.users).doc(r.uid).get()).get('name')).toBe('Ada Lovelace');
  });

  it('lands a ticket holder on the account their purchase made, profile untouched', async () => {
    await ticket('bo@example.com');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'bo@example.com', name: 'Bo Buyer' });
    const r = await apple({ identityToken: appleToken('s-bo', 'bo@example.com'), fullName: 'Someone Else' });
    expect(r.ok && r.uid).toBe(provisioned.uid);
    expect(r.ok && r.uid).toBe(registrationId('bo@example.com'));
    expect(r.ok && r.hasTicket).toBe(true);
    expect((await db.collection(COLLECTIONS.users).doc(provisioned.uid!).get()).get('name')).toBe('Bo Buyer');
    expect((await auth.listUsers(1000)).users).toHaveLength(1);
  });

  it('gives a Hide My Email relay its own ticketless account', async () => {
    await ticket('cy@work.example');
    const r = await apple({ identityToken: appleToken('s-cy', RELAY), fullName: { givenName: 'Cy' } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.hasTicket).toBe(false);
    expect(r.uid).toBe(registrationId(RELAY));
    expect((await db.collection(COLLECTIONS.users).doc(r.uid).get()).get('appOnly')).toBe(true);
  });

  it('marks the session, and its ID token is verified: the Demo exchange accepts it', async () => {
    const r = await apple({ identityToken: appleToken('s-dee', RELAY) });
    if (!r.ok) throw new Error('sign-in failed');
    const decoded = await auth.verifyIdToken(await idTokenFor(r.token), true);
    expect(decoded.uid).toBe(r.uid);
    expect(decoded.email).toBe(RELAY);
    // `verifyLiveIdToken` (apps/web/src/lib/live-id-token.ts) accepts any live
    // account whose token says email_verified, with no ticket needed.
    expect(decoded.email_verified).toBe(true);
    expect(decoded.registered).toBe(true);
    expect(decoded.apple).toBe(true);
  });

  it('refuses forged, foreign, expired and wrong-nonce tokens, creating nothing', async () => {
    const bad = [
      appleToken('s-x', 'x@example.com', {}, attacker.privateKey),
      appleToken('s-x', 'x@example.com', { aud: 'com.example.other' }),
      appleToken('s-x', 'x@example.com', { iss: 'https://accounts.google.com' }),
      appleToken('s-x', 'x@example.com', { exp: Math.floor(Date.now() / 1000) - 3600 }),
      appleToken('s-x', 'x@example.com', { nonce: hashNonce('a-different-nonce-0123456789') }),
    ];
    for (const t of bad) expect(await apple({ identityToken: t })).toEqual({ ok: false, reason: 'invalid-token' });
    expect(await apple({ identityToken: appleToken('s-x', 'x@example.com'), nonce: 'stolen-without-the-raw-nonce' })).toEqual({
      ok: false,
      reason: 'invalid-token',
    });
    expect(await apple({ identityToken: undefined })).toEqual({ ok: false, reason: 'invalid-argument' });
    expect(await apple({ identityToken: appleToken('s-x', 'x@example.com'), nonce: undefined })).toEqual({
      ok: false,
      reason: 'invalid-argument',
    });
    expect((await auth.listUsers(1000)).users).toHaveLength(0);
    expect((await db.collection(COLLECTIONS.appleSignIns).get()).size).toBe(0);
  });

  it('refuses an unverified address and a first sign-in with no address', async () => {
    expect(await apple({ identityToken: appleToken('s-u', 'u@example.com', { email_verified: 'false' }) })).toEqual({
      ok: false,
      reason: 'email-unverified',
    });
    expect(await apple({ identityToken: appleToken('s-n', undefined) })).toEqual({ ok: false, reason: 'email-unverified' });
    expect((await auth.listUsers(1000)).users).toHaveLength(0);
  });

  it('will not hand an organizer account over on a non-Apple address, but will on iCloud', async () => {
    const org = await auth.createUser({ uid: registrationId('org@company.example'), email: 'org@company.example' });
    await auth.setCustomUserClaims(org.uid, { ...ATTENDEE, roles: ['attendee', 'organizer'] });
    expect(await apple({ identityToken: appleToken('s-org', 'org@company.example') })).toEqual({ ok: false, reason: 'use-code' });

    const icloud = await auth.createUser({ uid: registrationId('org@icloud.com'), email: 'org@icloud.com' });
    await auth.setCustomUserClaims(icloud.uid, { ...ATTENDEE, roles: ['attendee', 'organizer'] });
    const r = await apple({ identityToken: appleToken('s-org2', 'org@icloud.com') });
    expect(r.ok && r.uid).toBe(icloud.uid);
    expect((await auth.getUser(icloud.uid)).customClaims?.roles).toEqual(['attendee', 'organizer']);
  });

  it('stores Apple refresh token when the key is configured, for revocation later', async () => {
    const r = await signInWithApple(
      db,
      auth,
      { identityToken: appleToken('s-rt', 'rt@example.com'), nonce: NONCE, authorizationCode: 'one-time-code' },
      undefined,
      { keys, audiences: [AUD], revocation, fetch: fakeApple },
    );
    expect(r.ok).toBe(true);
    expect(revocations[0].url).toBe('https://appleid.apple.com/auth/token');
    expect(revocations[0].body.get('code')).toBe('one-time-code');
    expect(revocations[0].body.get('client_id')).toBe(AUD);
    expect((await db.collection(COLLECTIONS.appleSignIns).doc('s-rt').get()).get('refreshToken')).toBe('apple-refresh-1');
  });
});

/**
 * What anyone signed in can do with their own ID token through the public
 * Auth API: change the account's address, which leaves it unverified.
 */
async function changeOwnEmail(customToken: string, email: string): Promise<void> {
  const idToken = await idTokenFor(customToken);
  const res = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:update?key=emulator`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken, email, returnSecureToken: true }),
    },
  );
  if (!res.ok) throw new Error(`accounts:update failed: ${res.status} ${await res.text()}`);
}

// T560 must-fix. The attack: sign in with Hide My Email, change the account's
// address to the victim's through `accounts:update` (unverified), sign in with
// Apple again. The linked branch used to pass that stored address to
// `ensureAppAccount`, which marked it verified, so the Demo exchange (which
// accepts any `email_verified` token) handed over the victim's demo account,
// and the account caught the victim's later sign-ins. Now the link is honoured
// only while the account still holds the address proven for it.
describe('a linked account whose address was changed by its holder (T560)', () => {
  const VICTIM = 'hartigan.victim@example.com';

  async function attack(sub = 's-mallory') {
    await ticket(VICTIM);
    const first = await apple({ identityToken: appleToken(sub, RELAY) });
    if (!first.ok) throw new Error('relay sign-in failed');
    await changeOwnEmail(first.token, VICTIM);
    const changed = await auth.getUser(first.uid);
    expect(changed.email).toBe(VICTIM);
    expect(changed.emailVerified).toBe(false);
    return { first, again: await apple({ identityToken: appleToken(sub, RELAY) }) };
  }

  it('refuses the Apple sign-in and never marks the changed address verified', async () => {
    const { first, again } = await attack();
    expect(again).toEqual({ ok: false, reason: 'use-code' });

    const user = await auth.getUser(first.uid);
    expect(user.email).toBe(VICTIM);
    expect(user.emailVerified).toBe(false);
    // The only session the attacker holds is the one from before, which
    // still says unverified, on a uid that is not the victim's automatic one:
    // the Demo exchange (`verifyLiveIdToken`) refuses it on both paths.
    const decoded = await auth.verifyIdToken(await idTokenFor(first.token), true);
    expect(decoded.email).toBe(VICTIM);
    expect(decoded.email_verified).toBe(false);
    expect(decoded.uid).not.toBe(registrationId(VICTIM));

    // Nothing was made for the victim's address, and the link is unchanged.
    await expect(auth.getUser(registrationId(VICTIM))).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect((await db.collection(COLLECTIONS.users).doc(registrationId(VICTIM)).get()).exists).toBe(false);
    const link = await db.collection(COLLECTIONS.appleSignIns).doc('s-mallory').get();
    expect(link.get('uid')).toBe(first.uid);
    expect(link.get('provenEmail')).toBe(RELAY);
    expect(link.get('linkedEmail')).toBeUndefined();
  });

  it('gives the demo route nothing: it runs this same function and stops at the refusal', async () => {
    // `/api/demo/auth/apple` calls `signInWithApple` against the demo project
    // and gives a Demo pass and `ensureAppAccount` only for `provenEmail` on
    // success; tests/demo-www/demo-routes.test.ts checks that it makes
    // nothing on a refusal.
    const { first, again } = await attack('s-mallory-demo');
    expect(again.ok).toBe(false);
    expect((await auth.getUser(first.uid)).emailVerified).toBe(false);
  });

  it('keeps refusing on repeats, and the victim proving the address does not open it to the attacker', async () => {
    const { first } = await attack('s-repeat');
    for (let i = 0; i < 3; i++) {
      expect((await apple({ identityToken: appleToken('s-repeat', RELAY) })).ok).toBe(false);
    }
    expect((await auth.getUser(first.uid)).emailVerified).toBe(false);
    // Even once the address is verified on that account (as the victim's own
    // sign-in would), the attacker's Apple link still does not lead into it.
    await auth.updateUser(first.uid, { emailVerified: true });
    expect(await apple({ identityToken: appleToken('s-repeat', RELAY) })).toEqual({ ok: false, reason: 'use-code' });
  });

  it('honours the link again once the holder puts the proven address back', async () => {
    const { first } = await attack('s-back');
    await changeOwnEmail(first.token, RELAY);
    const back = await apple({ identityToken: appleToken('s-back', RELAY) });
    expect(back.ok && back.uid).toBe(first.uid);
    expect(back.ok && back.provenEmail).toBe(RELAY);
  });

  it('does the same for a ticket account linked by code whose address is then changed', async () => {
    await ticket('ticket@work.example');
    const relay = await apple({ identityToken: appleToken('s-linked', RELAY) });
    if (!relay.ok) throw new Error('relay sign-in failed');
    await issueCode('ticket@work.example');
    const linked = await linkAppleTicket(db, auth, relay.uid, 'ticket@work.example', '123456', undefined);
    if (!linked.ok) throw new Error('link failed');
    const ok = await apple({ identityToken: appleToken('s-linked', RELAY) });
    expect(ok.ok && ok.provenEmail).toBe('ticket@work.example');

    await ticket(VICTIM);
    await changeOwnEmail(linked.token, VICTIM);
    expect(await apple({ identityToken: appleToken('s-linked', RELAY) })).toEqual({ ok: false, reason: 'use-code' });
    expect((await auth.getUser(linked.uid)).emailVerified).toBe(false);
  });
});

describe('linking a ticket under another address (Hide My Email)', () => {
  async function relayAccount(sub = 's-relay') {
    const r = await apple({ identityToken: appleToken(sub, RELAY) });
    if (!r.ok) throw new Error('relay sign-in failed');
    return r;
  }

  it('links with the code sent to the ticket address, and Apple signs in there from then on', async () => {
    await ticket('ticket@work.example');
    const provisioned = await provisionAttendeeAccount(auth, db, { email: 'ticket@work.example', name: 'Tia Ticket' });
    const relay = await relayAccount();
    await issueCode('ticket@work.example');

    const linked = await linkAppleTicket(db, auth, relay.uid, 'Ticket@Work.example', '123456', undefined);
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(linked.uid).toBe(provisioned.uid);
    expect(linked.uid).toBe(registrationId('ticket@work.example'));
    expect(linked.hasTicket).toBe(true);
    const decoded = await auth.verifyIdToken(await idTokenFor(linked.token));
    expect(decoded.email).toBe('ticket@work.example');

    // Next time Apple still says "relay", and the ticket holder is who signs in.
    const next = await apple({ identityToken: appleToken('s-relay', RELAY) });
    expect(next.ok && next.uid).toBe(provisioned.uid);
    expect(next.ok && next.hasTicket).toBe(true);
    expect((await db.collection(COLLECTIONS.users).doc(provisioned.uid!).get()).get('name')).toBe('Tia Ticket');

    // The code is used up: it cannot be replayed, and the relay account no
    // longer holds the Apple link.
    expect(await linkAppleTicket(db, auth, linked.uid, 'ticket@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'no-code',
    });
    expect(await linkAppleTicket(db, auth, relay.uid, 'ticket@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'not-apple',
    });
  });

  it('refuses without the code, with a wrong code, and with a code for another address', async () => {
    await ticket('victim@work.example');
    const victim = await provisionAttendeeAccount(auth, db, { email: 'victim@work.example', name: 'Victim' });
    const relay = await relayAccount();

    expect(await linkAppleTicket(db, auth, relay.uid, 'victim@work.example', '', undefined)).toEqual({
      ok: false,
      reason: 'invalid-argument',
    });
    expect(await linkAppleTicket(db, auth, relay.uid, 'victim@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'no-code',
    });
    await issueCode('victim@work.example', '654321');
    expect(await linkAppleTicket(db, auth, relay.uid, 'victim@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'wrong-code',
    });
    // A code the attacker got for their own address does not open the victim's.
    await issueCode('attacker@example.com', '111111');
    expect(await linkAppleTicket(db, auth, relay.uid, 'victim@work.example', '111111', undefined)).toEqual({
      ok: false,
      reason: 'wrong-code',
    });

    const link = await db.collection(COLLECTIONS.appleSignIns).doc('s-relay').get();
    expect(link.get('uid')).toBe(relay.uid);
    expect(link.get('linkedEmail')).toBeUndefined();
    const next = await apple({ identityToken: appleToken('s-relay', RELAY) });
    expect(next.ok && next.uid).not.toBe(victim.uid);
  });

  it('refuses a caller who is not signed in, or never signed in with Apple, without using the code', async () => {
    await ticket('victim2@work.example');
    await issueCode('victim2@work.example');
    expect(await linkAppleTicket(db, auth, null, 'victim2@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'unauthenticated',
    });
    const codeUser = await auth.createUser({ email: 'code-only@example.com' });
    expect(await linkAppleTicket(db, auth, codeUser.uid, 'victim2@work.example', '123456', undefined)).toEqual({
      ok: false,
      reason: 'not-apple',
    });
    // Still there, untouched by either attempt.
    expect((await db.doc(`${COLLECTIONS.otpCodes}/${otpDocId('victim2@work.example')}`).get()).get('attempts')).toBe(0);
  });
});

describe('deleting an account that signed in with Apple', () => {
  it('revokes the stored Apple token and removes the link', async () => {
    const r = await signInWithApple(
      db,
      auth,
      { identityToken: appleToken('s-del', 'del@example.com'), nonce: NONCE, authorizationCode: 'code' },
      undefined,
      { keys, audiences: [AUD], revocation, fetch: fakeApple },
    );
    if (!r.ok) throw new Error('sign-in failed');
    const counts = await deleteAccountData(auth, db, r.uid, { appleRevocation: revocation, appleFetch: fakeApple });
    expect(counts).toMatchObject({ appleLinks: 1, appleRevoked: 1, authAccount: true });
    const revoke = revocations.find((c) => c.url === 'https://appleid.apple.com/auth/revoke')!;
    expect(revoke.body.get('token')).toBe('apple-refresh-1');
    expect(revoke.body.get('client_id')).toBe(AUD);
    expect((await db.collection(COLLECTIONS.appleSignIns).doc('s-del').get()).exists).toBe(false);
  });

  it('still deletes everything when no Sign in with Apple key is configured', async () => {
    const r = await apple({ identityToken: appleToken('s-del2', 'del2@example.com') });
    if (!r.ok) throw new Error('sign-in failed');
    const counts = await deleteAccountData(auth, db, r.uid, { appleRevocation: null });
    expect(counts).toMatchObject({ appleLinks: 1, appleRevoked: 0, authAccount: true, profile: true });
    expect((await db.collection(COLLECTIONS.appleSignIns).doc('s-del2').get()).exists).toBe(false);

    // A new Apple sign-in afterwards makes a fresh account rather than failing.
    const again = await apple({ identityToken: appleToken('s-del2', 'del2@example.com') });
    expect(again.ok).toBe(true);
  });
});
