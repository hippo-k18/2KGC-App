import { beforeEach, describe, expect, it } from 'vitest';

import { EVENT_ID } from '@kgc/shared';
import type { ContactsExportInput, LeadsExportInput } from '../../../../scripts/src/lib/email';
import type { AppToken } from './app-auth-core';
import { exportContacts, type ContactsDeps } from './app-contacts-core';
import { exportLeads, maskEmail, refreshStaff, saveLead, scanLead, type LeadsDeps } from './app-leads-core';

/**
 * The `/api/app/*` cores (T563) against an in-memory store that does what
 * they call: doc get/set/create, equality and array-contains queries, getAll
 * and transactions (the real rate limiter runs on it).
 */

type Data = Record<string, unknown>;

function fakeDb(docs: Map<string, Data>) {
  const snap = (path: string) => ({
    id: path.split('/').pop()!,
    exists: docs.has(path),
    data: () => (docs.has(path) ? { ...docs.get(path) } : undefined),
  });
  const ref = (path: string): any => ({
    path,
    id: path.split('/').pop(),
    get: async () => snap(path),
    set: async (d: Data) => void docs.set(path, d),
    create: async (d: Data) => {
      if (docs.has(path)) throw Object.assign(new Error('exists'), { code: 6 });
      docs.set(path, d);
    },
    collection: (c: string) => col(`${path}/${c}`),
  });
  const children = (path: string) =>
    [...docs.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'));
  const query = (path: string, filters: ((d: Data) => boolean)[], max = Infinity): any => ({
    where: (field: string, op: string, value: unknown) =>
      query(path, [
        ...filters,
        (d: Data) => (op === 'array-contains' ? Array.isArray(d[field]) && (d[field] as unknown[]).includes(value) : d[field] === value),
      ], max),
    limit: (n: number) => query(path, filters, n),
    get: async () => ({
      docs: children(path)
        .filter((k) => filters.every((f) => f(docs.get(k)!)))
        .slice(0, max)
        .map(snap),
    }),
  });
  const col = (path: string): any => ({ doc: (id: string) => ref(`${path}/${id}`), ...query(path, []) });
  return {
    collection: (c: string) => col(c),
    getAll: async (...refs: any[]) => refs.map((r) => snap(r.path)),
    runTransaction: async (fn: (tx: any) => Promise<unknown>) =>
      fn({
        get: (r: any) => r.get(),
        set: (r: any, d: Data) => void docs.set(r.path, d),
        create: (r: any, d: Data) => {
          if (docs.has(r.path)) throw new Error('exists');
          docs.set(r.path, d);
        },
      }),
  } as any;
}

const TOKENS: Record<string, AppToken> = {
  ada: { uid: 'u-ada', email: 'Ada@Acme.test', email_verified: true, registered: true, name: 'Token Ada' },
  bob: { uid: 'u-bob', email: 'bob@kgc.test', email_verified: true, registered: true },
  unverified: { uid: 'u-unv', email: 'ada@acme.test', email_verified: false, registered: true },
  demo: { uid: 'u-demo', email: 'ada@acme.test', email_verified: true, registered: true, demo: true },
  unregistered: { uid: 'u-unr', email: 'ada@acme.test', email_verified: true, registered: false },
  other: { uid: 'u-oth', email: 'olga@other.test', email_verified: true, registered: true },
};

const BADGE = 'Q'.repeat(32);
const BADGE_GONE = 'R'.repeat(32);
const NOW = new Date('2027-05-04T14:00:00Z');

let docs: Map<string, Data>;
let leadMails: LeadsExportInput[];
let contactMails: ContactsExportInput[];
let claims: Record<string, Record<string, unknown>>;

function deps(): LeadsDeps & ContactsDeps {
  return {
    db: fakeDb(docs),
    verifyIdToken: async (t) => {
      const tok = TOKENS[t];
      if (!tok) throw new Error('bad token');
      return tok;
    },
    now: NOW,
    auth: {
      getUser: async (uid: string) => {
        const tok = Object.values(TOKENS).find((t) => t.uid === uid)!;
        return { uid, email: tok.email, customClaims: claims[uid] ?? {} };
      },
      setCustomUserClaims: async (uid: string, c: Record<string, unknown>) => void (claims[uid] = c),
    } as any,
    sendLeadsExport: async (_db, input) => (leadMails.push(input), 'sent'),
    sendContactsExport: async (_db, input) => (contactMails.push(input), 'sent'),
    timeZone: async () => 'America/New_York',
  };
}

beforeEach(() => {
  leadMails = [];
  contactMails = [];
  claims = { 'u-ada': { registered: true, roles: ['attendee'] } };
  docs = new Map<string, Data>([
    ['sponsors/acme', { eventId: EVENT_ID, name: 'Acme Graph', tier: 'gold', boothLocation: 'B4' }],
    ['sponsorContacts/acme', { eventId: EVENT_ID, sponsorId: 'acme', staff: [{ name: 'Ada', email: ' ada@ACME.test ' }] }],
    ['sponsors/other', { eventId: EVENT_ID, name: 'Other Co', tier: 'silver' }],
    ['sponsorContacts/other', { eventId: EVENT_ID, sponsorId: 'other', staff: [{ name: 'Olga', email: 'olga@other.test' }] }],
    ['sponsors/old', { eventId: EVENT_ID, name: 'Old Co', tier: 'silver', archivedAt: new Date() }],
    ['sponsorContacts/old', { eventId: EVENT_ID, sponsorId: 'old', staff: [{ name: 'Ada', email: 'ada@acme.test' }] }],
    ['registrations/reg_1', {
      eventId: EVENT_ID, status: 'active', qrSecret: BADGE, claimCode: 'ABC234', name: 'Grace Hopper',
      email: 'grace@navy.test', company: 'PO Company', claimedByUid: 'u-grace',
    }],
    ['users/u-grace', { company: 'US Navy', title: 'Rear Admiral', bio: 'never read' }],
    ['registrations/reg_2', { eventId: EVENT_ID, status: 'refunded', qrSecret: BADGE_GONE, name: 'Gone', email: 'gone@x.test' }],
    ['users/u-ada', { name: 'Ada Lovelace' }],
    ['sponsors/acme/leadSettings/config', {
      eventId: EVENT_ID, sponsorId: 'acme',
      qualifiers: [
        { id: 'q1', label: 'Budget?', kind: 'choice', options: ['Yes', 'No'] },
        { id: 'q2', label: 'Use case', kind: 'text' },
      ],
    }],
  ]);
});

describe('the gate', () => {
  it('refuses a missing or bad token with 401', async () => {
    expect((await scanLead(deps(), undefined, { sponsorId: 'acme', code: BADGE })).status).toBe(401);
    expect((await scanLead(deps(), 'nope', { sponsorId: 'acme', code: BADGE })).status).toBe(401);
    expect((await exportContacts(deps(), undefined, { format: 'csv' })).status).toBe(401);
    expect((await refreshStaff(deps(), undefined)).status).toBe(401);
  });

  it('refuses an unverified address, the demo login and an unregistered account with 403', async () => {
    for (const t of ['unverified', 'demo', 'unregistered']) {
      const r = await scanLead(deps(), t, { sponsorId: 'acme', code: BADGE });
      expect(r.status, t).toBe(403);
      expect(r.body.message, t).toBeTruthy();
      expect((await exportContacts(deps(), t, { format: 'csv' })).status, t).toBe(403);
    }
  });

  it('refuses somebody not on this stand, staff of another stand, and an archived stand', async () => {
    const bob = await scanLead(deps(), 'bob', { sponsorId: 'acme', code: BADGE });
    expect(bob.status).toBe(403);
    expect(bob.body.outcome).toBe('not-staff');
    expect((await scanLead(deps(), 'other', { sponsorId: 'acme', code: BADGE })).body.outcome).toBe('not-staff');
    expect((await saveLead(deps(), 'ada', { sponsorId: 'old', code: BADGE })).body.outcome).toBe('not-staff');
    expect((await exportLeads(deps(), 'ada', { sponsorId: 'missing' })).body.outcome).toBe('not-staff');
    expect((await scanLead(deps(), 'ada', { sponsorId: '../x', code: BADGE })).status).toBe(400);
  });

  it('refuses a stand from another event', async () => {
    docs.set('sponsors/acme', { ...docs.get('sponsors/acme')!, eventId: 'kgc-2026' });
    expect((await scanLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE })).body.outcome).toBe('not-staff');
  });
});

describe('scan', () => {
  it('finds the badge, with company and title from the profile, and writes nothing but its scan count', async () => {
    const outsideLimits = () => [...docs.keys()].filter((k) => !k.startsWith('rateLimits/')).length;
    const before = outsideLimits();
    const r = await scanLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      outcome: 'found',
      attendee: { registrationId: 'reg_1', name: 'Grace Hopper', emailHint: 'g•••@navy.test', company: 'US Navy', title: 'Rear Admiral' },
    });
    // The address only after "I agree" (T595).
    expect(JSON.stringify(r.body)).not.toContain('grace@navy.test');
    expect(String(r.body.wording)).toContain('Acme Graph');
    expect(JSON.stringify(r.body)).not.toContain('never read');
    expect(outsideLimits()).toBe(before);
  });

  it('masks an address to its first letter and domain', () => {
    expect(maskEmail('grace@navy.test')).toBe('g•••@navy.test');
    expect(maskEmail('not-an-address')).toBe('');
  });

  it('accepts the claim code in any case', async () => {
    const r = await scanLead(deps(), 'ada', { sponsorId: 'acme', code: 'abc234' });
    expect(r.body.outcome).toBe('found');
  });

  it('says unreadable, unknown and not-active', async () => {
    for (const code of ['https://evil.test/?x=1', 'kgc-connect:' + 'a'.repeat(32), '', 42, { $gt: '' }]) {
      expect((await scanLead(deps(), 'ada', { sponsorId: 'acme', code })).body.outcome, String(code)).toBe('unreadable');
    }
    expect((await scanLead(deps(), 'ada', { sponsorId: 'acme', code: 'Z'.repeat(32) })).body.outcome).toBe('unknown');
    expect((await scanLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE_GONE })).body.outcome).toBe('not-active');
  });

  it('says already, with the stand\'s lead, once saved', async () => {
    await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE, rating: 'hot', tags: ['AI'] });
    const r = await scanLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE });
    expect(r.body.outcome).toBe('already');
    expect(r.body.lead).toMatchObject({ rating: 'hot', tags: ['AI'], scannedByName: 'Ada Lovelace' });
  });
});

describe('save', () => {
  it('builds the lead from the registration, never from names in the request', async () => {
    const r = await saveLead(deps(), 'ada', {
      sponsorId: 'acme',
      code: BADGE,
      name: 'Mallory',
      email: 'mallory@evil.test',
      registrationId: 'reg_2',
      rating: 'warm',
      tags: [' AI ', 'ai', '', 'Graphs', 7],
      note: '  Wants the healthcare demo  ',
      answers: { q1: 'Yes', q2: ' RAG on graphs ', q9: 'dropped' },
    });
    expect(r.body).toMatchObject({ outcome: 'saved', registrationId: 'reg_1', name: 'Grace Hopper' });
    const lead = docs.get('sponsors/acme/leads/reg_1')!;
    expect(lead).toMatchObject({
      eventId: EVENT_ID,
      sponsorId: 'acme',
      registrationId: 'reg_1',
      source: 'app-scan',
      name: 'Grace Hopper',
      email: 'grace@navy.test',
      company: 'US Navy',
      title: 'Rear Admiral',
      rating: 'warm',
      tags: ['AI', 'Graphs'],
      note: 'Wants the healthcare demo',
      answers: { q1: 'Yes', q2: 'RAG on graphs' },
      scannedBy: { uid: 'u-ada', name: 'Ada Lovelace', email: 'ada@acme.test' },
      consent: { source: 'badge-scan-app' },
    });
    expect(lead.scannedAt).toEqual(NOW);
    expect((lead.consent as Data).grantedAt).toEqual(NOW);
    expect(String((lead.consent as Data).wording)).toContain('Acme Graph');
    expect(JSON.stringify(lead)).not.toContain('mallory');
    expect(docs.has('sponsors/acme/leads/reg_2')).toBe(false);
  });

  it('leaves out a rating that is not hot, warm or cold, a choice that is not an option, and every empty field', async () => {
    await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE, rating: 'lukewarm', tags: [], note: '  ', answers: { q1: 'Maybe' } });
    const lead = docs.get('sponsors/acme/leads/reg_1')!;
    for (const k of ['rating', 'tags', 'note', 'answers']) expect(k in lead, k).toBe(false);
    expect(Object.values(lead).some((v) => v === undefined)).toBe(false);
  });

  it('says already on a second save and keeps the first', async () => {
    await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE, note: 'first' });
    const r = await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE, note: 'second' });
    expect(r.body.outcome).toBe('already');
    expect(docs.get('sponsors/acme/leads/reg_1')!.note).toBe('first');
  });

  it('turns an attendee\'s own request into a lead, keeping their message as the note', async () => {
    docs.set('sponsors/acme/leads/reg_1', { uid: 'u-grace', name: 'Grace', email: 'grace@navy.test', message: 'Send me the deck', createdAt: new Date() });
    expect((await scanLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE })).body.outcome).toBe('found');
    expect((await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE })).body.outcome).toBe('saved');
    const lead = docs.get('sponsors/acme/leads/reg_1')!;
    expect(lead).toMatchObject({ source: 'app-scan', note: 'Send me the deck' });
    expect('message' in lead).toBe(false);
  });

  it('writes nothing for an unknown or inactive badge', async () => {
    expect((await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE_GONE })).body.outcome).toBe('not-active');
    expect((await saveLead(deps(), 'ada', { sponsorId: 'acme', code: 'nope!' })).body.outcome).toBe('unreadable');
    expect([...docs.keys()].some((k) => k.startsWith('sponsors/acme/leads/'))).toBe(false);
  });
});

describe('lead export', () => {
  it('mails the CSV to the caller\'s own address, with a column per qualifier', async () => {
    await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE, answers: { q1: 'Yes' } });
    const r = await exportLeads(deps(), 'ada', { sponsorId: 'acme', to: 'someone@else.test' });
    expect(r.body).toMatchObject({ outcome: 'sent', to: 'ada@acme.test', count: 1 });
    expect(leadMails).toHaveLength(1);
    expect(leadMails[0].to).toBe('ada@acme.test');
    const csv = Buffer.from(leadMails[0].attachments[0].content, 'base64').toString('utf8');
    expect(csv).toContain('Budget?');
    expect(csv).toContain('Grace Hopper');
    expect(leadMails[0].attachments[0].filename).toMatch(/^kgc-2027-leads-acme-graph-2027-05-04\.csv$/);
  });

  it('sends nothing with no leads', async () => {
    const r = await exportLeads(deps(), 'ada', { sponsorId: 'acme' });
    expect(r.body).toMatchObject({ outcome: 'empty', count: 0 });
    expect(leadMails).toHaveLength(0);
  });

  it('allows five an hour', async () => {
    await saveLead(deps(), 'ada', { sponsorId: 'acme', code: BADGE });
    for (let i = 0; i < 5; i++) expect((await exportLeads(deps(), 'ada', { sponsorId: 'acme' })).status).toBe(200);
    const sixth = await exportLeads(deps(), 'ada', { sponsorId: 'acme' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.message).toBeTruthy();
    expect(leadMails).toHaveLength(5);
  });
});

describe('contacts export', () => {
  const conn = (id: string, c: Data) => docs.set(`connections/${id}`, { eventId: EVENT_ID, viaCode: 'x', createdAt: new Date(), ...c });

  beforeEach(() => {
    const at = (ms: number) => ({ toMillis: () => ms });
    conn('u-ada_u-bob', {
      users: ['u-ada', 'u-bob'], requestedBy: 'u-bob', status: 'accepted', acceptedAt: at(Date.parse('2027-05-04T15:00:00Z')),
      cards: { 'u-ada': { name: 'Ada', email: 'ada@acme.test' }, 'u-bob': { name: 'Bob Builder', email: 'bob@kgc.test', company: 'Bob Co' } },
    });
    conn('u-ada_u-cat', {
      users: ['u-ada', 'u-cat'], requestedBy: 'u-ada', status: 'pending',
      cards: { 'u-ada': { name: 'Ada', email: 'ada@acme.test' } },
    });
    conn('u-ada_u-old', {
      eventId: 'kgc-2026', users: ['u-ada', 'u-old'], requestedBy: 'u-ada', status: 'accepted',
      cards: { 'u-ada': { name: 'Ada', email: 'ada@acme.test' }, 'u-old': { name: 'Old Friend', email: 'old@x.test' } },
    });
    docs.set('connections/u-ada_u-bob/notes/u-ada', { note: 'Met at the keynote', updatedAt: new Date() });
    docs.set('connections/u-ada_u-bob/notes/u-bob', { note: 'BOBS PRIVATE NOTE', updatedAt: new Date() });
  });

  it('mails accepted contacts at this event as the other person\'s card with my note only', async () => {
    const r = await exportContacts(deps(), 'ada', { format: 'both' });
    expect(r.body).toMatchObject({ outcome: 'sent', to: 'ada@acme.test', count: 1 });
    const mail = contactMails[0];
    expect(mail.attachments.map((a) => a.filename)).toEqual(['contacts.csv', 'contacts.vcf']);
    const all = mail.attachments.map((a) => Buffer.from(a.content, 'base64').toString('utf8')).join('\n');
    expect(all).toContain('Bob Builder');
    expect(all).toContain('Met at the keynote');
    expect(all).not.toContain('BOBS PRIVATE NOTE');
    expect(all).not.toContain('Old Friend');
    expect(all).not.toContain('u-cat');
  });

  it('sends one file for csv or vcard, and refuses another format', async () => {
    await exportContacts(deps(), 'ada', { format: 'vcard' });
    expect(contactMails[0].attachments.map((a) => a.filename)).toEqual(['contacts.vcf']);
    expect((await exportContacts(deps(), 'ada', { format: 'pdf' })).status).toBe(400);
  });

  it('sends nothing when there are no contacts', async () => {
    const r = await exportContacts(deps(), 'other', { format: 'csv' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'empty', count: 0 });
    expect(r.body.message).toBeTruthy();
    expect(contactMails).toHaveLength(0);
  });

  it('allows five an hour', async () => {
    for (let i = 0; i < 5; i++) expect((await exportContacts(deps(), 'ada', { format: 'csv' })).status).toBe(200);
    expect((await exportContacts(deps(), 'ada', { format: 'csv' })).status).toBe(429);
  });
});

describe('staff refresh', () => {
  it('adds the claim, lists the stands, and keeps other claims', async () => {
    const r = await refreshStaff(deps(), 'ada');
    expect(r.body).toEqual({ changed: true, sponsors: [{ id: 'acme', name: 'Acme Graph', boothLocation: 'B4' }] });
    expect(claims['u-ada']).toEqual({ registered: true, roles: ['attendee'], exhibitorStaff: ['acme'] });
    expect((await refreshStaff(deps(), 'ada')).body.changed).toBe(false);
  });
});
