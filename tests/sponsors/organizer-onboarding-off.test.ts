/**
 * T551: the KGC team fills in sponsor details, not the sponsors.
 *
 * With `SPONSOR_SELF_ONBOARDING` off (the real constant, not a mock):
 * - every onboarding action on Sponsor Manager refuses with a plain sentence,
 *   and the library under it refuses again, writing nothing;
 * - the onboarding email is never sent;
 * - the sponsor form saves every field the onboarding form used to collect,
 *   logo file included, against the Firestore and Storage emulators.
 *
 *   npm run test:sponsors
 */
// The dashboard's own copy of the Admin SDK (gotcha 8).
import { getStorage as storageOf } from '../../apps/organizer/node_modules/firebase-admin/lib/storage/index.js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({
  requireAccess: async () => ({ email: 'poyao@kgc.test', roles: ['sponsorManager'], cfpScopes: [] }),
  requireOrganizer: async () => 'poyao@kgc.test',
  currentAccess: async () => ({ email: 'poyao@kgc.test', roles: ['sponsorManager'], cfpScopes: [] }),
  reauthenticate: async () => true,
  requirePassphrase: () => false,
}));
vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('../../apps/organizer/node_modules/next/navigation.js', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import {
  COLLECTIONS,
  EVENT_ID,
  SELF_ONBOARDING_OFF_MESSAGE,
  SPONSOR_SELF_ONBOARDING,
  type SponsorContactsDoc,
  type SponsorDoc,
} from '@kgc/shared';
import { sendSponsorOnboardingLink } from '@kgc/scripts/src/lib/email';
import { db } from '@/lib/firestore';
import { ROLE_LABELS } from '@/lib/team-core';
import {
  SponsorAdminError,
  approveInvite,
  createSponsorInvite,
  emailInvite,
  newInviteLink,
  revokeInvite,
} from '@/lib/sponsor-admin';
import {
  approveInviteAction,
  emailInviteAction,
  inviteSponsorAction,
  newInviteLinkAction,
  revokeInviteAction,
} from '@/app/(dash)/content/sponsor-center/sponsor-manager/area-actions';
import { saveSponsorAction } from '@/app/(dash)/content/sponsor-center/sponsor-manager/actions';

const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? 'demo-sponsors.appspot.com';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
const DAY = 24 * 60 * 60 * 1000;
const storage = () => {
  db();
  return storageOf();
};

const WATCHED = [
  COLLECTIONS.sponsors,
  COLLECTIONS.sponsorInvites,
  COLLECTIONS.sponsorContacts,
  COLLECTIONS.auditLog,
  COLLECTIONS.emailLog,
  COLLECTIONS.sessions,
];

async function wipe() {
  for (const c of WATCHED) {
    const snap = await db().collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  try {
    await storage().bucket(BUCKET).deleteFiles({ force: true });
  } catch {
    // Empty bucket.
  }
}

async function count(c: string): Promise<number> {
  return (await db().collection(c).get()).size;
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('These tests write documents. Run them with: npm run test:sponsors');
  }
  delete process.env.RESEND_API_KEY;
});

beforeEach(async () => {
  await wipe();
  await db().collection(COLLECTIONS.sponsors).doc('acme').set({
    eventId: EVENT_ID, name: 'Acme', tier: 'gold', createdAt: new Date(), updatedAt: new Date(),
  });
  // A submitted draft made while onboarding was on: kept, never approved now.
  await db().collection(COLLECTIONS.sponsorInvites).doc('inv_old').set({
    eventId: EVENT_ID, sponsorId: 'acme', companyName: 'Acme', tier: 'gold', status: 'submitted',
    draft: { name: 'Acme From The Form', description: 'Typed by the sponsor' },
    expiresAt: Date.now() + 30 * DAY, linksValidFrom: Date.now() - DAY,
    invitedAt: new Date(), invitedBy: 'poyao@kgc.test', updatedAt: new Date(),
  });
});

describe('onboarding is off on the dashboard', () => {
  it('the constant is off, and the Sponsor manager role no longer mentions onboarding links', () => {
    expect(SPONSOR_SELF_ONBOARDING).toBe(false);
    expect(ROLE_LABELS.sponsorManager.covers).toBe('The Sponsor Center: sponsors, tiers and sponsor messages, and nothing else');
    expect(ROLE_LABELS.sponsorManager.covers).not.toMatch(/onboarding/i);
  });

  it('every onboarding action refuses with the plain sentence and writes nothing', async () => {
    const before = {
      invites: await count(COLLECTIONS.sponsorInvites),
      audit: await count(COLLECTIONS.auditLog),
      email: await count(COLLECTIONS.emailLog),
    };
    const draftBefore = (await db().collection(COLLECTIONS.sponsorInvites).doc('inv_old').get()).data();

    const results = [
      await inviteSponsorAction({}, form({ companyName: 'Globex', tier: 'gold' })),
      await inviteSponsorAction({}, form({ id: 'acme' })),
      await newInviteLinkAction({}, form({ inviteId: 'inv_old' })),
      await emailInviteAction({}, form({ inviteId: 'inv_old', to: 'ana@acme.example.com' })),
      await revokeInviteAction({}, form({ inviteId: 'inv_old' })),
      await approveInviteAction({}, form({ inviteId: 'inv_old' })),
    ];
    for (const r of results) {
      expect(r.ok).toBeFalsy();
      expect(r.error).toBe(SELF_ONBOARDING_OFF_MESSAGE);
      expect((r as { link?: string }).link).toBeUndefined();
    }

    expect(await count(COLLECTIONS.sponsorInvites)).toBe(before.invites);
    expect(await count(COLLECTIONS.auditLog)).toBe(before.audit);
    expect(await count(COLLECTIONS.emailLog)).toBe(before.email);
    expect((await db().collection(COLLECTIONS.sponsorInvites).doc('inv_old').get()).data()).toEqual(draftBefore);
    // The approved sponsor data is untouched: the draft was not published.
    expect((await db().collection(COLLECTIONS.sponsors).doc('acme').get()).get('name')).toBe('Acme');
  });

  it('the library refuses too, for a caller that skips the action', async () => {
    const calls: (() => Promise<unknown>)[] = [
      () => createSponsorInvite('poyao@kgc.test', { sponsorId: 'globex', companyName: 'Globex', tier: 'gold' }),
      () => newInviteLink('poyao@kgc.test', 'inv_old'),
      () => emailInvite('poyao@kgc.test', 'inv_old', 'ana@acme.example.com'),
      () => revokeInvite('poyao@kgc.test', 'inv_old'),
      () => approveInvite('poyao@kgc.test', 'inv_old'),
    ];
    for (const call of calls) {
      const err = await call().then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(SponsorAdminError);
      expect((err as Error).message).toBe(SELF_ONBOARDING_OFF_MESSAGE);
    }
    expect(await count(COLLECTIONS.sponsorInvites)).toBe(1);
    expect((await db().collection(COLLECTIONS.sponsorInvites).doc('inv_old').get()).get('status')).toBe('submitted');
  });

  it('the onboarding email is never sent, even if called directly', async () => {
    process.env.RESEND_API_KEY = 're_test_would_send';
    try {
      const outcome = await sendSponsorOnboardingLink(db() as never, {
        to: 'ana@acme.example.com',
        companyName: 'Acme',
        link: 'http://localhost:3200/sponsor-onboarding/x',
        expiresLabel: '30 days',
        actor: 'poyao@kgc.test',
      });
      expect(outcome).toBe('skipped');
    } finally {
      delete process.env.RESEND_API_KEY;
    }
    expect(await count(COLLECTIONS.emailLog)).toBe(0);
  });
});

describe('the sponsor form covers everything the onboarding form collected', () => {
  function fullForm(over: Record<string, string> = {}): FormData {
    const f = form({
      name: 'Globex Graph',
      tier: 'gold',
      website: 'globex.example.com',
      description: 'We build knowledge graphs for hospitals.',
      links: 'LinkedIn, https://www.linkedin.com/company/globex\nCareers, https://globex.example.com/jobs',
      boothLocation: 'A12',
      exhibitor: 'on',
      shown: 'on',
      boothNeeds: 'Power, a table and a 55 inch screen',
      offers: 'Live demo at 2pm',
      contactName: 'Ana Diaz',
      contactEmail: 'ana@globex.example.com',
      staff: 'Ana Diaz, ana@globex.example.com, Booth lead\nBo Li, bo@globex.example.com',
      sessionTitle: 'Graphs at the bedside',
      ...over,
    });
    f.set('logo', new File([PNG], 'logo.png', { type: 'image/png' }));
    return f;
  }

  it('saves every field, the logo file and the contacts, for a new sponsor', async () => {
    const res = await saveSponsorAction({}, fullForm());
    expect(res.error).toBeUndefined();
    expect(res.ok).toBe(true);

    const s = (await db().collection(COLLECTIONS.sponsors).doc('globex-graph').get()).data() as SponsorDoc;
    expect(s).toMatchObject({
      eventId: EVENT_ID,
      name: 'Globex Graph',
      tier: 'gold',
      website: 'https://globex.example.com/',
      description: 'We build knowledge graphs for hospitals.',
      links: [
        { label: 'LinkedIn', url: 'https://www.linkedin.com/company/globex' },
        { label: 'Careers', url: 'https://globex.example.com/jobs' },
      ],
      boothLocation: 'A12',
      exhibitor: true,
      offers: ['Live demo at 2pm'],
      contactName: 'Ana Diaz',
      contactEmail: 'ana@globex.example.com',
    });
    expect(s.hidden).toBeUndefined();
    expect(s.logoURL).toMatch(new RegExp(`/v0/b/${BUCKET}/o/sponsors%2Fglobex-graph%2Flogo\\.png\\?alt=media&token=`));

    // The file is really in the bucket, at the sponsor's own path, not a draft path.
    const [files] = await storage().bucket(BUCKET).getFiles({ prefix: 'sponsors/globex-graph/' });
    expect(files.map((f) => f.name)).toEqual(['sponsors/globex-graph/logo.png']);
    const [drafts] = await storage().bucket(BUCKET).getFiles({ prefix: 'sponsorInvites/' });
    expect(drafts).toEqual([]);
    const fetched = await fetch(s.logoURL!);
    expect(fetched.ok).toBe(true);
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(PNG);

    const c = (await db().collection(COLLECTIONS.sponsorContacts).doc('globex-graph').get()).data() as SponsorContactsDoc;
    expect(c.staff).toEqual([
      { name: 'Ana Diaz', email: 'ana@globex.example.com', role: 'Booth lead' },
      { name: 'Bo Li', email: 'bo@globex.example.com' },
    ]);
    expect(c.boothNeeds).toBe('Power, a table and a 55 inch screen');
    expect(c.sessionTitle).toBe('Graphs at the bedside');
    expect(c.updatedBy).toBe('poyao@kgc.test');

    // Nothing went through an invite.
    expect(await count(COLLECTIONS.sponsorInvites)).toBe(1);
  });

  it('clearing booth needs and the talk title deletes them, and keeps staff', async () => {
    await saveSponsorAction({}, fullForm());
    const f = fullForm({ id: 'globex-graph', boothNeeds: '', sessionTitle: '' });
    f.delete('logo');
    expect((await saveSponsorAction({}, f)).ok).toBe(true);
    const c = (await db().collection(COLLECTIONS.sponsorContacts).doc('globex-graph').get()).data() as SponsorContactsDoc;
    expect(c.boothNeeds).toBeUndefined();
    expect(c.sessionTitle).toBeUndefined();
    expect(c.staff).toHaveLength(2);
    // The logo stays when no new file is picked.
    expect((await db().collection(COLLECTIONS.sponsors).doc('globex-graph').get()).get('logoURL')).toMatch(/logo\.png/);
  });

  it('applies the onboarding form validation', async () => {
    const res = await saveSponsorAction(
      {},
      fullForm({
        name: 'G'.repeat(121),
        description: 'x'.repeat(2001),
        website: 'javascript:alert(1)',
        links: 'not a link',
        staff: 'Ana Diaz, not-an-email',
        sessionTitle: 't'.repeat(201),
      }),
    );
    expect(res.ok).toBeFalsy();
    expect(Object.keys(res.fieldErrors ?? {}).sort()).toEqual(
      ['description', 'links', 'name', 'sessionTitle', 'staff', 'website'],
    );
    expect(await count(COLLECTIONS.sponsorContacts)).toBe(0);
    const [files] = await storage().bucket(BUCKET).getFiles({ prefix: 'sponsors/' });
    expect(files).toEqual([]);
  });

  it('booth needs are cut at 1,000 characters, as on the onboarding form', async () => {
    expect((await saveSponsorAction({}, fullForm({ boothNeeds: 'p'.repeat(1500) }))).ok).toBe(true);
    const c = (await db().collection(COLLECTIONS.sponsorContacts).doc('globex-graph').get()).data() as SponsorContactsDoc;
    expect(c.boothNeeds).toHaveLength(1000);
  });

  it('refuses a logo that is not an image, and saves nothing', async () => {
    const f = fullForm();
    f.set('logo', new File([new TextEncoder().encode('<svg><script>1</script></svg>')], 'logo.svg', { type: 'image/svg+xml' }));
    const res = await saveSponsorAction({}, f);
    expect(res.ok).toBeFalsy();
    expect(res.fieldErrors?.logo).toMatch(/not a PNG/);
    expect((await db().collection(COLLECTIONS.sponsors).doc('globex-graph').get()).exists).toBe(false);
  });
});
