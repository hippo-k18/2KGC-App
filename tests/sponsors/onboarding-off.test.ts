/**
 * T551: sponsor self-onboarding is switched off (`SPONSOR_SELF_ONBOARDING` in
 * `@kgc/shared` is false), so `/sponsor-onboarding/{token}` on www is a 404 and
 * its writes refuse, even for a link that is valid in every other way.
 *
 * Runs with the real constant, not a mock: this is what live does today.
 * The flow with the flag on is still pinned in `onboarding-portal.test.ts`.
 *
 *   npm run test:sponsors
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, SPONSOR_SELF_ONBOARDING, type SponsorInviteDoc } from '@kgc/shared';
import { mintSponsorToken } from '@kgc/scripts/src/lib/sponsor-token';
import { db } from '@/lib/firestore';
import {
  openSponsorInvite,
  removeSponsorDraftLogo,
  saveSponsorDraft,
  uploadSponsorDraftLogo,
} from '@/lib/sponsor-onboarding';
import { removeLogoAction, saveDraftAction, uploadLogoAction } from '@/app/sponsor-onboarding/[token]/actions';
import SponsorOnboardingPage from '@/app/sponsor-onboarding/[token]/page';

const DAY = 24 * 60 * 60 * 1000;
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? 'demo-sponsors.appspot.com';
const storageHost = () =>
  (process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST ?? '').replace(/^https?:\/\//, '');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);

const invites = () => db().collection(COLLECTIONS.sponsorInvites);
const DRAFT = { name: 'Acme Graph', description: 'Kept as it was.', links: [], staff: [] };

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !storageHost()) {
    throw new Error('These tests read documents and files. Run them with: npm run test:sponsors');
  }
});

/** A link that would open if onboarding were on: fresh, invited, this event. */
async function seedValid(id: string, over: Partial<SponsorInviteDoc> = {}): Promise<string> {
  await invites().doc(id).set({
    eventId: EVENT_ID,
    sponsorId: 'acme',
    companyName: 'Acme Graph',
    tier: 'gold',
    status: 'invited',
    draft: DRAFT,
    expiresAt: Date.now() + 30 * DAY,
    invitedAt: new Date(),
    invitedBy: 'poyao@example.com',
    updatedAt: new Date(),
    ...over,
  });
  return mintSponsorToken(id);
}

async function filesUnder(prefix: string): Promise<string[]> {
  const res = await fetch(`http://${storageHost()}/v0/b/${BUCKET}/o?prefix=${encodeURIComponent(prefix)}`, {
    headers: { Authorization: 'Bearer owner' },
  });
  if (!res.ok) return [];
  const body = (await res.json()) as { items?: { name: string }[] };
  return (body.items ?? []).map((i) => i.name);
}

/** The digest Next puts on the error `notFound()` / `redirect()` throws. */
async function digestOf(run: () => Promise<unknown>): Promise<string> {
  try {
    const returned = await run();
    throw new Error(`Expected Next to interrupt; it returned ${JSON.stringify(returned)}`);
  } catch (err) {
    const digest = (err as { digest?: unknown }).digest;
    if (typeof digest !== 'string') throw err;
    return digest;
  }
}

beforeEach(async () => {
  const snap = await invites().get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
});

describe('sponsor self-onboarding is off on www', () => {
  it('the constant is off', () => {
    expect(SPONSOR_SELF_ONBOARDING).toBe(false);
  });

  it('a valid link does not open', async () => {
    const token = await seedValid('inv-off-a');
    expect(await openSponsorInvite(token)).toBeNull();
  });

  it('the page is a 404 for a valid link, a submitted one and a forged one', async () => {
    const valid = await seedValid('inv-off-b');
    const submitted = await seedValid('inv-off-c', { status: 'submitted' });
    for (const token of [valid, submitted, 'not-a-token']) {
      const digest = await digestOf(() =>
        SponsorOnboardingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }),
      );
      expect(digest).toBe('NEXT_HTTP_ERROR_FALLBACK;404');
    }
  });

  it('saving refuses and leaves the stored draft and status alone', async () => {
    const token = await seedValid('inv-off-d');
    const before = (await invites().doc('inv-off-d').get()).data();
    const res = await saveSponsorDraft(
      token,
      {
        name: 'Changed Name',
        description: 'Changed',
        website: '',
        links: '',
        wantsBooth: false,
        boothNeeds: '',
        staff: '',
        sessionTitle: '',
      },
      { submit: true },
    );
    expect(res).toEqual({ outcome: 'closed' });
    expect((await invites().doc('inv-off-d').get()).data()).toEqual(before);
  });

  it('the save action sends the sponsor to the 404 page and writes nothing', async () => {
    const token = await seedValid('inv-off-e');
    const before = (await invites().doc('inv-off-e').get()).data();
    const fd = new FormData();
    fd.set('token', token);
    fd.set('intent', 'submit');
    fd.set('name', 'Changed Name');
    const digest = await digestOf(() => saveDraftAction(fd));
    expect(digest.startsWith('NEXT_REDIRECT')).toBe(true);
    expect(digest).toContain(`/sponsor-onboarding/${encodeURIComponent(token)};`);
    expect(digest).not.toContain('?r=');
    expect((await invites().doc('inv-off-e').get()).data()).toEqual(before);
  });

  it('a logo upload refuses, stores no file and does not touch the draft', async () => {
    const token = await seedValid('inv-off-f');
    expect(await uploadSponsorDraftLogo(token, new File([PNG], 'logo.png', { type: 'image/png' }))).toEqual({
      outcome: 'closed',
    });
    const fd = new FormData();
    fd.set('token', token);
    fd.set('file', new File([PNG], 'logo.png', { type: 'image/png' }));
    const res = await uploadLogoAction(fd);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/KGC team now fills in sponsor details/);
    expect(await filesUnder('sponsorInvites/inv-off-f/')).toEqual([]);
    expect((await invites().doc('inv-off-f').get()).get('draft.logoURL')).toBeUndefined();
  });

  it('removing a logo refuses and keeps the one on the draft', async () => {
    const token = await seedValid('inv-off-g', { draft: { ...DRAFT, logoURL: 'https://example.com/kept.png' } });
    expect(await removeSponsorDraftLogo(token)).toEqual({ outcome: 'closed' });
    const res = await removeLogoAction(token);
    expect(res.ok).toBe(false);
    expect((await invites().doc('inv-off-g').get()).get('draft.logoURL')).toBe('https://example.com/kept.png');
  });
});
