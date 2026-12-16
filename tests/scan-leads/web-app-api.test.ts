/**
 * T563: the website's `/api/app/*` routes against the Firestore and Auth
 * emulators, with the real Admin SDK, real ID tokens from the Auth emulator
 * and the real route handlers where they need no Next cache.
 *
 * Every test uses its own uids, addresses and stand ids rather than clearing
 * the emulator, because the dashboard project in this config may share it.
 *
 *   npm run test:scan-leads
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { NextRequest } from '../../apps/web/node_modules/next/server.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, EXHIBITOR_STAFF_CLAIM } from '@kgc/shared';
import { sendContactsExport, sendLeadsExport } from '@kgc/scripts/src/lib/email';
import { POST as refreshRoute } from '@/app/api/app/staff/refresh/route';
import { POST as scanRoute } from '@/app/api/app/leads/scan/route';
import { POST as saveRoute } from '@/app/api/app/leads/save/route';
import { POST as pushRoute } from '@/app/api/push/message/route';
import { POST as requestCodeRoute } from '@/app/api/auth/request-code/route';
import { POST as verifyCodeRoute } from '@/app/api/auth/verify-code/route';
import { POST as googleRoute } from '@/app/api/auth/google/route';
import { POST as appleRoute } from '@/app/api/auth/apple/route';
import { exportContacts } from '@/lib/app-contacts-core';
import { LEAD_SCAN_LIMIT, exportLeads } from '@/lib/app-leads-core';
import { uidLimiterId } from '@/lib/app-auth-core';
import { adminAuth, db } from '@/lib/firestore';

const AUTH_EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const RUN = Math.random().toString(36).slice(2, 8);
const CAPTURE = mkdtempSync(path.join(tmpdir(), 'kgc-scan-leads-mail-'));
let savedCapture: string | undefined;
let savedKey: string | undefined;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !AUTH_EMULATOR) {
    throw new Error('These tests need the Firestore and Auth emulators. Run them with: npm run test:scan-leads');
  }
  savedCapture = process.env.EMAIL_CAPTURE_DIR;
  savedKey = process.env.RESEND_API_KEY;
  process.env.EMAIL_CAPTURE_DIR = CAPTURE;
  delete process.env.RESEND_API_KEY;
});

afterAll(() => {
  rmSync(CAPTURE, { recursive: true, force: true });
  if (savedCapture === undefined) delete process.env.EMAIL_CAPTURE_DIR;
  else process.env.EMAIL_CAPTURE_DIR = savedCapture;
  if (savedKey !== undefined) process.env.RESEND_API_KEY = savedKey;
});

/** A real ID token from the Auth emulator, the same kind the app sends. */
async function idTokenFor(uid: string): Promise<string> {
  const custom = await adminAuth().createCustomToken(uid);
  const res = await fetch(
    `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: custom, returnSecureToken: true }) },
  );
  const json = (await res.json()) as { idToken?: string };
  if (!json.idToken) throw new Error(`no id token: ${JSON.stringify(json)}`);
  return json.idToken;
}

/** An app account: registered, verified, plus whatever other claims it already holds. */
async function account(tag: string, extra: Record<string, unknown> = {}, verified = true) {
  const uid = `u-${tag}-${RUN}`;
  const email = `${tag}-${RUN}@scan.test`;
  await adminAuth().createUser({ uid, email, emailVerified: verified, displayName: `Person ${tag}` });
  await adminAuth().setCustomUserClaims(uid, { registered: true, roles: ['attendee'], ...extra });
  return { uid, email, token: await idTokenFor(uid) };
}

async function stand(id: string, staff: { name: string; email: string }[], over: Record<string, unknown> = {}) {
  await db().collection(COLLECTIONS.sponsors).doc(id).set({ eventId: EVENT_ID, name: `Stand ${id}`, tier: 'gold', ...over });
  await db().collection(COLLECTIONS.sponsorContacts).doc(id).set({ eventId: EVENT_ID, sponsorId: id, staff });
}

async function badge(tag: string, over: Record<string, unknown> = {}) {
  const id = `reg_${tag}_${RUN}`;
  const qrSecret = `${tag}${RUN}`.replace(/[^A-Za-z0-9]/g, '').padEnd(32, 'x').slice(0, 32);
  await db().collection(COLLECTIONS.registrations).doc(id).set({
    eventId: EVENT_ID, status: 'active', qrSecret, name: `Attendee ${tag}`, email: `${tag}-${RUN}@attendee.test`,
    company: 'Badge Co', ...over,
  });
  return { id, qrSecret };
}

const post = (route: (req: NextRequest) => Promise<Response>, token: string | null, body: unknown) =>
  route(
    new NextRequest('https://www.knowledgegraph.tech/api/app/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }),
  );

const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, any> });

const coreDeps = () => ({
  db: db(),
  verifyIdToken: (t: string) => adminAuth().verifyIdToken(t),
  now: new Date(),
  sendLeadsExport,
  sendContactsExport,
});

describe('POST /api/app/staff/refresh', () => {
  it('adds the claim for a listed address, removes it after the list is edited, and keeps other claims', async () => {
    const me = await account('refresh', { roles: ['attendee', 'speaker'], speakerId: 'sp1' });
    const sid = `refresh-${RUN}`;
    await stand(sid, [{ name: 'Me', email: me.email.toUpperCase() }], { boothLocation: 'C7' });

    const first = await json(await post(refreshRoute, me.token, {}));
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ changed: true, sponsors: [{ id: sid, name: `Stand ${sid}`, boothLocation: 'C7' }] });
    let user = await adminAuth().getUser(me.uid);
    expect(user.customClaims).toEqual({ registered: true, roles: ['attendee', 'speaker'], speakerId: 'sp1', [EXHIBITOR_STAFF_CLAIM]: [sid] });

    // The new claim reaches a fresh token.
    const fresh = await adminAuth().verifyIdToken(await idTokenFor(me.uid));
    expect(fresh[EXHIBITOR_STAFF_CLAIM]).toEqual([sid]);

    expect((await json(await post(refreshRoute, me.token, {}))).body.changed).toBe(false);

    await db().collection(COLLECTIONS.sponsorContacts).doc(sid).update({ staff: [{ name: 'Someone else', email: `x-${RUN}@scan.test` }] });
    const after = await json(await post(refreshRoute, me.token, {}));
    expect(after.body).toEqual({ changed: true, sponsors: [] });
    user = await adminAuth().getUser(me.uid);
    expect(user.customClaims).toEqual({ registered: true, roles: ['attendee', 'speaker'], speakerId: 'sp1' });
  });

  it('refuses without a token, and an unverified address', async () => {
    expect((await post(refreshRoute, null, {})).status).toBe(401);
    const unverified = await account('unverified', {}, false);
    expect((await post(refreshRoute, unverified.token, {})).status).toBe(403);
  });
});

describe('POST /api/app/leads/scan and /save', () => {
  it('finds, saves, then says already; the stored lead is built from the registration', async () => {
    const me = await account('staff');
    const sid = `acme-${RUN}`;
    await stand(sid, [{ name: 'Staff', email: me.email }]);
    await db().collection(COLLECTIONS.users).doc(me.uid).set({ name: 'Staff Person' });
    const b = await badge('grace', { claimedByUid: `u-grace-${RUN}` });
    await db().collection(COLLECTIONS.users).doc(`u-grace-${RUN}`).set({ company: 'US Navy', title: 'Rear Admiral' });
    await db().doc(`${COLLECTIONS.sponsors}/${sid}/leadSettings/config`).set({
      eventId: EVENT_ID, sponsorId: sid, qualifiers: [{ id: 'q1', label: 'Budget?', kind: 'choice', options: ['Yes', 'No'] }],
    });

    const scan = await json(await post(scanRoute, me.token, { sponsorId: sid, code: b.qrSecret }));
    expect(scan.status).toBe(200);
    expect(scan.body).toMatchObject({ outcome: 'found', attendee: { registrationId: b.id, company: 'US Navy', title: 'Rear Admiral' } });
    // No address before the attendee agrees (T595), only a hint they can recognise.
    expect(scan.body.attendee.email).toBeUndefined();
    expect(scan.body.attendee.emailHint).toBe('g•••@attendee.test');
    expect(JSON.stringify(scan.body)).not.toContain(`grace-${RUN}@attendee.test`);
    expect((await db().doc(`${COLLECTIONS.sponsors}/${sid}/leads/${b.id}`).get()).exists).toBe(false);

    const save = await json(
      await post(saveRoute, me.token, {
        sponsorId: sid, code: b.qrSecret, name: 'Mallory', email: 'mallory@evil.test',
        rating: 'hot', tags: ['AI', 'ai'], note: 'Demo please', answers: { q1: 'Yes', q2: 'x' },
      }),
    );
    expect(save.body).toEqual({ outcome: 'saved', registrationId: b.id, name: 'Attendee grace' });

    const stored = (await db().doc(`${COLLECTIONS.sponsors}/${sid}/leads/${b.id}`).get()).data()!;
    expect(stored).toMatchObject({
      source: 'app-scan', name: 'Attendee grace', email: `grace-${RUN}@attendee.test`, company: 'US Navy',
      rating: 'hot', tags: ['AI'], note: 'Demo please', answers: { q1: 'Yes' },
      scannedBy: { uid: me.uid, name: 'Staff Person', email: me.email },
      consent: { source: 'badge-scan-app' },
    });
    expect(stored.scannedAt.toMillis()).toBe(stored.consent.grantedAt.toMillis());

    const again = await json(await post(saveRoute, me.token, { sponsorId: sid, code: b.qrSecret, note: 'changed' }));
    expect(again.body.outcome).toBe('already');
    expect((await db().doc(`${COLLECTIONS.sponsors}/${sid}/leads/${b.id}`).get()).get('note')).toBe('Demo please');

    const rescan = await json(await post(scanRoute, me.token, { sponsorId: sid, code: b.qrSecret }));
    expect(rescan.body.outcome).toBe('already');
    expect(rescan.body.lead).toMatchObject({ rating: 'hot', scannedByName: 'Staff Person' });
    expect(typeof rescan.body.lead.scannedAtMs).toBe('number');
  });

  it('turns an attendee\'s own request into a lead, keeping their message', async () => {
    const me = await account('staff2');
    const sid = `req-${RUN}`;
    await stand(sid, [{ name: 'Staff', email: me.email }]);
    const b = await badge('req');
    await db().doc(`${COLLECTIONS.sponsors}/${sid}/leads/${b.id}`).set({
      uid: 'u-attendee', name: 'Typed Name', email: 'typed@x.test', message: 'Send me the deck', createdAt: new Date(),
    });
    const save = await json(await post(saveRoute, me.token, { sponsorId: sid, code: b.qrSecret }));
    expect(save.body.outcome).toBe('saved');
    const stored = (await db().doc(`${COLLECTIONS.sponsors}/${sid}/leads/${b.id}`).get()).data()!;
    expect(stored).toMatchObject({ source: 'app-scan', note: 'Send me the deck', name: 'Attendee req' });
    expect(stored.message).toBeUndefined();
    expect(stored.uid).toBeUndefined();
  });

  it('refuses staff of another stand and an archived stand, and reports odd codes', async () => {
    const me = await account('staff3');
    const mine = `mine-${RUN}`;
    const theirs = `theirs-${RUN}`;
    const archived = `arch-${RUN}`;
    await stand(mine, [{ name: 'Staff', email: me.email }]);
    await stand(theirs, [{ name: 'Other', email: `other-${RUN}@scan.test` }]);
    await stand(archived, [{ name: 'Staff', email: me.email }], { archivedAt: new Date() });
    const b = await badge('odd');

    const other = await json(await post(scanRoute, me.token, { sponsorId: theirs, code: b.qrSecret }));
    expect(other).toMatchObject({ status: 403, body: { outcome: 'not-staff' } });
    expect((await json(await post(saveRoute, me.token, { sponsorId: archived, code: b.qrSecret }))).body.outcome).toBe('not-staff');

    expect((await json(await post(scanRoute, me.token, { sponsorId: mine, code: 'https://x.test' }))).body.outcome).toBe('unreadable');
    expect((await json(await post(scanRoute, me.token, { sponsorId: mine, code: 'N'.repeat(32) }))).body.outcome).toBe('unknown');
    const gone = await badge('gone', { status: 'refunded' });
    expect((await json(await post(scanRoute, me.token, { sponsorId: mine, code: gone.qrSecret }))).body.outcome).toBe('not-active');
  });
});

describe('POST /api/app/leads/scan limits (T595)', () => {
  it('locks a staffer out after ten codes that match no badge, even for a real badge', async () => {
    const me = await account('guesser');
    const sid = `guess-${RUN}`;
    await stand(sid, [{ name: 'Staff', email: me.email }]);
    const b = await badge('real');
    for (let i = 0; i < 10; i++) {
      const miss = await json(await post(scanRoute, me.token, { sponsorId: sid, code: 'N'.repeat(31) + String.fromCharCode(65 + i) }));
      expect(miss.body.outcome).toBe('unknown');
    }
    const locked = await json(await post(scanRoute, me.token, { sponsorId: sid, code: b.qrSecret }));
    expect(locked).toMatchObject({ status: 429, body: { outcome: 'rate-limited' } });

    // Another staffer on the same stand is not affected.
    const colleague = await account('colleague');
    await db().collection(COLLECTIONS.sponsorContacts).doc(sid).set(
      { staff: [{ name: 'Staff', email: me.email }, { name: 'Colleague', email: colleague.email }] },
      { merge: true },
    );
    expect((await json(await post(scanRoute, colleague.token, { sponsorId: sid, code: b.qrSecret }))).body.outcome).toBe('found');
  });

  it('refuses a staffer past the hourly scan cap', async () => {
    const me = await account('busy');
    const sid = `busy-${RUN}`;
    await stand(sid, [{ name: 'Staff', email: me.email }]);
    const b = await badge('busy');
    const now = new Date();
    await db()
      .collection(COLLECTIONS.rateLimits)
      .doc(uidLimiterId('appleads-scan', me.uid))
      .set({
        kind: 'app-leads-scan',
        windows: Object.fromEntries(LEAD_SCAN_LIMIT.map((c) => [String(c.windowMs), { count: c.windowMs === LEAD_SCAN_LIMIT[0].windowMs ? c.max : 0, start: now }])),
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 86_400_000),
      });
    const res = await json(await post(scanRoute, me.token, { sponsorId: sid, code: b.qrSecret }));
    expect(res).toMatchObject({ status: 429, body: { outcome: 'rate-limited' } });
  });
});

describe('no-store on push and sign-in answers (T595, from T576)', () => {
  const call = (route: (req: NextRequest) => Promise<Response>, body: unknown, token?: string) =>
    route(
      new NextRequest('https://www.knowledgegraph.tech/api/x', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': `192.0.2.${Math.floor(Math.random() * 250) + 1}`,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  const noStore = (res: Response) => expect(res.headers.get('cache-control') ?? '').toContain('no-store');

  it('POST /api/push/message, refused and accepted alike', async () => {
    const unauth = await call(pushRoute, {});
    expect(unauth.status).toBe(401);
    noStore(unauth);
    const me = await account('pusher');
    const bad = await call(pushRoute, { threadId: 'nope', messageId: 'nope' }, me.token);
    expect(bad.status).toBeGreaterThanOrEqual(400);
    noStore(bad);
  });

  it('the app sign-in routes', async () => {
    for (const [route, body] of [
      [requestCodeRoute, { email: 'not-an-address' }],
      [verifyCodeRoute, { email: 'x@y.test', code: '1' }],
      [googleRoute, {}],
      [appleRoute, {}],
    ] as const) {
      const res = await call(route, body);
      expect(res.status).toBeGreaterThanOrEqual(400);
      noStore(res);
    }
  });
});

describe('the exports', () => {
  const captured = () =>
    readdirSync(CAPTURE).map((f) => JSON.parse(readFileSync(path.join(CAPTURE, f), 'utf8')) as Record<string, any>);

  it('mails a stand\'s leads to the caller, keeping only the filename', async () => {
    const me = await account('exporter');
    const sid = `exp-${RUN}`;
    await stand(sid, [{ name: 'Staff', email: me.email }]);
    const b = await badge('lead');
    expect((await json(await post(saveRoute, me.token, { sponsorId: sid, code: b.qrSecret }))).body.outcome).toBe('saved');

    const r = await exportLeads(coreDeps(), me.token, { sponsorId: sid });
    expect(r.body).toMatchObject({ outcome: 'sent', to: me.email, count: 1 });
    const mail = captured().find((m) => m.template === 'leads-export' && m.to === me.email)!;
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatch(/^kgc-2027-leads-.*\.csv$/);
    expect(JSON.stringify(mail)).not.toContain(`lead-${RUN}@attendee.test`);

    const log = await db().collection(COLLECTIONS.emailLog).where('to', '==', me.email).get();
    expect(log.docs.map((d) => d.get('template'))).toContain('leads-export');
    const bodies = await Promise.all(log.docs.map((d) => db().collection(COLLECTIONS.emailBodies).doc(d.id).get()));
    expect(JSON.stringify(bodies.map((s) => s.data()))).not.toContain(`lead-${RUN}@attendee.test`);
  });

  it('mails accepted contacts with my note only, and sends nothing with none', async () => {
    const me = await account('contacts');
    const other = `u-pal-${RUN}`;
    const pending = `u-pend-${RUN}`;
    const id = [me.uid, other].sort().join('_');
    await db().collection(COLLECTIONS.connections).doc(id).set({
      eventId: EVENT_ID, users: [me.uid, other].sort(), requestedBy: other, viaCode: 'x', status: 'accepted',
      createdAt: new Date(), acceptedAt: new Date(),
      cards: { [me.uid]: { name: 'Me', email: me.email }, [other]: { name: 'Pal Person', email: `pal-${RUN}@x.test`, company: 'Pal Co' } },
    });
    await db().doc(`${COLLECTIONS.connections}/${id}/notes/${me.uid}`).set({ note: 'my note', updatedAt: new Date() });
    await db().doc(`${COLLECTIONS.connections}/${id}/notes/${other}`).set({ note: 'THEIR NOTE', updatedAt: new Date() });
    const pid = [me.uid, pending].sort().join('_');
    await db().collection(COLLECTIONS.connections).doc(pid).set({
      eventId: EVENT_ID, users: [me.uid, pending].sort(), requestedBy: me.uid, viaCode: 'y', status: 'pending',
      createdAt: new Date(), cards: { [me.uid]: { name: 'Me', email: me.email } },
    });

    // Read what would be attached by capturing the sender's input.
    let files: { filename: string; content: string }[] = [];
    const r = await exportContacts(
      { ...coreDeps(), sendContactsExport: async (store, input) => ((files = input.attachments), sendContactsExport(store, input)) },
      me.token,
      { format: 'both' },
    );
    expect(r.body).toMatchObject({ outcome: 'sent', to: me.email, count: 1 });
    const text = files.map((f) => Buffer.from(f.content, 'base64').toString('utf8')).join('\n');
    expect(text).toContain('Pal Person');
    expect(text).toContain('my note');
    expect(text).not.toContain('THEIR NOTE');
    expect(files.map((f) => f.filename)).toEqual(['contacts.csv', 'contacts.vcf']);
    const mail = captured().find((m) => m.template === 'contacts-export' && m.to === me.email)!;
    expect(mail.attachments).toEqual(['contacts.csv', 'contacts.vcf']);

    const lonely = await account('lonely');
    const empty = await exportContacts(coreDeps(), lonely.token, { format: 'csv' });
    expect(empty.body).toMatchObject({ outcome: 'empty', count: 0 });
    expect(captured().some((m) => m.to === lonely.email)).toBe(false);
  });
});
