/**
 * Admin Settings › Organizers and speakers in the app (T599), against the Auth
 * and Firestore emulators: a grant and a revoke move the `roles` claim and
 * `users/{uid}.roles` together, keep every other claim and role, and each
 * leaves one audit entry. The refusals guard the accounts sign-in would not
 * adopt either.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { registrationId } from '../../scripts/src/lib/ids';
import { listAppRoleHolders, searchAppPeople, setAppRole } from '../../apps/organizer/src/lib/app-roles';

const PROJECT = process.env.GCLOUD_PROJECT ?? 'demo-kgc-t599';
const ACTOR = 'owner@example.com';
const ADA = 'ada.roles@example.com';
const adaUid = registrationId(ADA);

let db: Firestore;
let auth: Auth;

const claimsOf = async (uid: string) => (await auth.getUser(uid)).customClaims ?? {};
const profileRoles = async (uid: string) => (await db.doc(`${COLLECTIONS.users}/${uid}`).get()).get('roles');
const audits = async (uid: string) =>
  (await db.collection(COLLECTIONS.auditLog).where('targetId', '==', uid).get()).docs.map((d) => d.data());

async function profile(uid: string, email: string, name: string, extra: Record<string, unknown> = {}) {
  await db.doc(`${COLLECTIONS.users}/${uid}`).set({ eventId: EVENT_ID, email, name, roles: ['attendee'], ...extra });
}

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Needs both the Firestore and the Auth emulator.');
  }
  // The dashboard's `db()` initialises the default app from GCLOUD_PROJECT;
  // this test reads and writes through the same one.
  process.env.GCLOUD_PROJECT = PROJECT;
  const app = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp({ projectId: PROJECT });
  db = getFirestore(app);
  auth = getAuth(app);
});

beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

  await auth.createUser({ uid: adaUid, email: ADA, emailVerified: true });
  await auth.setCustomUserClaims(adaUid, {
    registered: true,
    eventId: EVENT_ID,
    exhibitorStaff: ['acme'],
    roles: ['attendee', 'reviewer'],
  });
  await profile(adaUid, ADA, 'Ada Lovelace', { roles: ['attendee', 'reviewer'] });
});

describe('granting and revoking a role in the app', () => {
  it('grant sets the claim and the profile, keeps the rest, and is audited', async () => {
    const res = await setAppRole({ email: ADA, uid: adaUid, role: 'organizer', grant: true, actor: ACTOR });
    expect(res).toMatchObject({ ok: true, roles: ['attendee', 'reviewer', 'organizer'] });

    expect(await claimsOf(adaUid)).toEqual({
      registered: true,
      eventId: EVENT_ID,
      exhibitorStaff: ['acme'],
      roles: ['attendee', 'reviewer', 'organizer'],
    });
    expect(await profileRoles(adaUid)).toEqual(['attendee', 'reviewer', 'organizer']);

    const log = await audits(adaUid);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      actor: ACTOR,
      action: 'appRole.grant',
      eventId: EVENT_ID,
      targetPath: `${COLLECTIONS.users}/${adaUid}`,
      subject: 'Ada Lovelace',
      before: { roles: ['attendee', 'reviewer'] },
      after: { roles: ['attendee', 'reviewer', 'organizer'] },
    });
  });

  it('revoke takes away only that role, keeps the other claims, and is audited', async () => {
    await setAppRole({ email: ADA, uid: adaUid, role: 'speaker', grant: true, actor: ACTOR });
    await setAppRole({ email: ADA, uid: adaUid, role: 'organizer', grant: true, actor: ACTOR });
    const res = await setAppRole({ email: ADA, uid: adaUid, role: 'organizer', grant: false, actor: ACTOR });
    expect(res.ok).toBe(true);

    expect(await claimsOf(adaUid)).toEqual({
      registered: true,
      eventId: EVENT_ID,
      exhibitorStaff: ['acme'],
      roles: ['attendee', 'reviewer', 'speaker'],
    });
    expect(await profileRoles(adaUid)).toEqual(['attendee', 'reviewer', 'speaker']);

    const log = await audits(adaUid);
    expect(log.map((e) => e.action).sort()).toEqual(['appRole.grant', 'appRole.grant', 'appRole.revoke']);
    const revoke = log.find((e) => e.action === 'appRole.revoke');
    expect(revoke).toMatchObject({
      before: { roles: ['attendee', 'reviewer', 'speaker', 'organizer'] },
      after: { roles: ['attendee', 'reviewer', 'speaker'] },
    });
  });

  it('a change that changes nothing writes no audit entry', async () => {
    await setAppRole({ email: ADA, uid: adaUid, role: 'speaker', grant: true, actor: ACTOR });
    const again = await setAppRole({ email: ADA, uid: adaUid, role: 'speaker', grant: true, actor: ACTOR });
    expect(again).toMatchObject({ ok: true });
    expect(again.ok && again.message).toMatch(/already a Speaker/);
    expect(await audits(adaUid)).toHaveLength(1);
  });

  it('lines up a profile that disagrees with the claim', async () => {
    await db.doc(`${COLLECTIONS.users}/${adaUid}`).update({ roles: ['attendee', 'organizer'] });
    await setAppRole({ email: ADA, uid: adaUid, role: 'organizer', grant: true, actor: ACTOR });
    expect(await profileRoles(adaUid)).toEqual(['attendee', 'reviewer', 'organizer']);
  });

  it('says when app access is off and does not turn it on', async () => {
    await auth.setCustomUserClaims(adaUid, { registered: false, roles: ['attendee'] });
    const res = await setAppRole({ email: ADA, uid: adaUid, role: 'speaker', grant: true, actor: ACTOR });
    expect(res.ok && res.message).toMatch(/sign in again/);
    expect(await claimsOf(adaUid)).toEqual({ registered: false, roles: ['attendee', 'speaker'] });
  });
});

describe('refusals', () => {
  it('refuses an account that holds an address it never proved (T565)', async () => {
    const victim = 'grace.roles@example.com';
    const squatter = await auth.createUser({ email: victim, emailVerified: false });
    await auth.setCustomUserClaims(squatter.uid, { registered: true, roles: ['attendee'] });
    await profile(squatter.uid, victim, 'Squatter');

    const res = await setAppRole({ email: victim, uid: squatter.uid, role: 'organizer', grant: true, actor: ACTOR });
    expect(res.ok).toBe(false);
    expect(await claimsOf(squatter.uid)).toEqual({ registered: true, roles: ['attendee'] });
    expect(await audits(squatter.uid)).toHaveLength(0);
  });

  it('refuses an account with no profile, and writes no profile', async () => {
    const email = 'noprofile.roles@example.com';
    const uid = registrationId(email);
    await auth.createUser({ uid, email, emailVerified: true });
    const res = await setAppRole({ email, uid, role: 'speaker', grant: true, actor: ACTOR });
    expect(res.ok).toBe(false);
    expect((await db.doc(`${COLLECTIONS.users}/${uid}`).get()).exists).toBe(false);
    expect((await auth.getUser(uid)).customClaims ?? {}).toEqual({});
  });

  it('refuses an address with no account', async () => {
    const res = await setAppRole({ email: 'nobody.roles@example.com', uid: 'x', role: 'speaker', grant: true, actor: ACTOR });
    expect(res.ok).toBe(false);
  });

  it('refuses the shared demo login', async () => {
    const email = 'demo.roles@example.com';
    const uid = registrationId(email);
    await auth.createUser({ uid, email, emailVerified: true });
    await auth.setCustomUserClaims(uid, { registered: true, roles: ['attendee'], demo: true });
    await profile(uid, email, 'Demo', { demo: true });
    const res = await setAppRole({ email, uid, role: 'organizer', grant: true, actor: ACTOR });
    expect(res.ok).toBe(false);
    expect((await claimsOf(uid)).roles).toEqual(['attendee']);
  });

  it('refuses when the row on screen names a different account', async () => {
    const res = await setAppRole({ email: ADA, uid: 'someone-else', role: 'organizer', grant: true, actor: ACTOR });
    expect(res.ok).toBe(false);
    expect((await claimsOf(adaUid)).roles).toEqual(['attendee', 'reviewer']);
  });
});

describe('finding people', () => {
  it('searches profiles by name and email, and lists a ticket with no account', async () => {
    await db.doc(`${COLLECTIONS.registrations}/reg_x`).set({ eventId: EVENT_ID, email: 'adam.ticket@example.com', name: 'Adam Ticket', status: 'active' });
    const byName = await searchAppPeople('lovelace');
    expect(byName).toHaveLength(1);
    expect(byName[0]).toMatchObject({ uid: adaUid, email: ADA, roles: ['attendee', 'reviewer'] });
    expect(byName[0].blocked).toBeUndefined();

    const byEmail = await searchAppPeople('ada');
    expect(byEmail.map((p) => p.email).sort()).toEqual([ADA, 'adam.ticket@example.com']);
    expect(byEmail.find((p) => p.email === 'adam.ticket@example.com')).toMatchObject({ uid: null, blocked: expect.any(String) });
  });

  it('lists who holds a role, from the claim', async () => {
    expect(await listAppRoleHolders()).toEqual([]);
    await setAppRole({ email: ADA, uid: adaUid, role: 'speaker', grant: true, actor: ACTOR });
    const holders = await listAppRoleHolders();
    expect(holders).toHaveLength(1);
    expect(holders[0]).toMatchObject({ uid: adaUid, roles: ['attendee', 'reviewer', 'speaker'], profileDiffers: false });
  });
});
