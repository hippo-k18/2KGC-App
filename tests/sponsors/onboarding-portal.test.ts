/**
 * The sponsor onboarding form's store (T523), against the Firestore and
 * Storage emulators.
 *
 * `sponsorInvites` has no rules match block and every write is the Admin SDK,
 * so nothing underneath `apps/web/src/lib/sponsor-onboarding.ts` would catch
 * a mistake in it. These tests are the boundary: each is an attack somebody
 * holding (or forging) a link could try.
 *
 * Run with: npm run test:sponsors
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * T551 switched sponsor self-onboarding off (`SPONSOR_SELF_ONBOARDING` in
 * `@kgc/shared`). These tests keep the dormant flow working for the day it is
 * switched back on, so they run with the flag on. The flag-off behaviour is
 * pinned in `onboarding-off.test.ts` and `organizer-onboarding-off.test.ts`.
 */
vi.mock('@kgc/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@kgc/shared')>()),
  SPONSOR_SELF_ONBOARDING: true,
}));

import { COLLECTIONS, EVENT_ID, type SponsorInviteDoc } from '@kgc/shared';
import { mintExhibitorToken } from '@kgc/scripts/src/lib/exhibitor-token';
import { SPONSOR_TOKEN_TTL_MS, mintSponsorToken } from '@kgc/scripts/src/lib/sponsor-token';
import { db } from '@/lib/firestore';
import {
  openSponsorInvite,
  removeSponsorDraftLogo,
  saveSponsorDraft,
  uploadSponsorDraftLogo,
} from '@/lib/sponsor-onboarding';
import { MAX_LOGO_BYTES, type SponsorDraftForm } from '@/lib/sponsor-onboarding-core';
import { saveDraftAction } from '@/app/sponsor-onboarding/[token]/actions';

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST)) {
    throw new Error('These tests write documents and files. Run them with: npm run test:sponsors');
  }
});

const DAY = 24 * 60 * 60 * 1000;
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? 'demo-sponsors.appspot.com';
const storageHost = () =>
  (process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST ?? '').replace(/^https?:\/\//, '');

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const pngFile = (name = 'logo.png') => new File([PNG], name, { type: 'image/png' });

const invites = () => db().collection(COLLECTIONS.sponsorInvites);

function inviteDoc(over: Partial<SponsorInviteDoc> = {}): Record<string, unknown> {
  return {
    eventId: EVENT_ID,
    sponsorId: 'acme',
    companyName: 'Acme Graph',
    tier: 'gold',
    status: 'invited',
    draft: { name: 'Acme Graph' },
    expiresAt: Date.now() + 30 * DAY,
    invitedAt: new Date(),
    invitedBy: 'poyao@example.com',
    updatedAt: new Date(),
    ...over,
  };
}

async function seed(id: string, over: Partial<SponsorInviteDoc> = {}): Promise<string> {
  await invites().doc(id).set(inviteDoc(over));
  return mintSponsorToken(id);
}

async function read(id: string): Promise<SponsorInviteDoc> {
  return (await invites().doc(id).get()).data() as SponsorInviteDoc;
}

function form(over: Partial<SponsorDraftForm> = {}): SponsorDraftForm {
  return {
    name: 'Acme Graph Inc',
    description: 'We build graph databases.',
    website: 'acme.example.com',
    links: 'LinkedIn, https://www.linkedin.com/company/acme',
    wantsBooth: true,
    boothNeeds: 'Power and a table',
    staff: 'Ana Diaz, ana@acme.example.com\nBo Li, bo@acme.example.com',
    sessionTitle: 'Graphs at scale',
    ...over,
  };
}

/** Objects in the bucket under a prefix, read as the emulator's admin. */
async function filesUnder(prefix: string): Promise<string[]> {
  const res = await fetch(
    `http://${storageHost()}/v0/b/${BUCKET}/o?prefix=${encodeURIComponent(prefix)}`,
    { headers: { Authorization: 'Bearer owner' } },
  );
  if (!res.ok) return [];
  const body = (await res.json()) as { items?: { name: string }[] };
  return (body.items ?? []).map((i) => i.name);
}

async function clearBucket(): Promise<void> {
  for (const name of await filesUnder('')) {
    await fetch(`http://${storageHost()}/v0/b/${BUCKET}/o/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner' },
    });
  }
}

async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    const returned = await run();
    throw new Error(`Expected a redirect; the action returned ${JSON.stringify(returned)}`);
  } catch (err) {
    const digest = (err as { digest?: unknown }).digest;
    if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT')) throw err;
    return digest.split(';')[2];
  }
}

beforeEach(async () => {
  const snap = await invites().get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
  const sponsors = await db().collection(COLLECTIONS.sponsors).get();
  await Promise.all(sponsors.docs.map((d) => d.ref.delete()));
  await clearBucket();
});

afterAll(async () => {
  await clearBucket();
});

describe('openSponsorInvite: the one door', () => {
  it('opens a fresh link for its own invite, editable', async () => {
    const token = await seed('inv-a');
    const grant = await openSponsorInvite(token);
    expect(grant?.inviteId).toBe('inv-a');
    expect(grant?.canEdit).toBe(true);
    expect(grant?.invite.companyName).toBe('Acme Graph');
  });

  it('refuses a tampered token', async () => {
    const token = await seed('inv-a');
    await seed('inv-b');
    const [, sig] = token.split('.');
    const body = Buffer.from(JSON.stringify({ t: 'spn', iid: 'inv-b', iat: Date.now() })).toString('base64url');
    expect(await openSponsorInvite(`${body}.${sig}`)).toBeNull();
    expect(await openSponsorInvite(`${token}x`)).toBeNull();
    expect(await openSponsorInvite('')).toBeNull();
  });

  it('refuses an exhibitor token for an id that is also an invite', async () => {
    await seed('inv-a');
    expect(await openSponsorInvite(mintExhibitorToken('inv-a'))).toBeNull();
  });

  it('refuses a token past its own age', async () => {
    await seed('inv-a');
    const old = mintSponsorToken('inv-a', Date.now() - SPONSOR_TOKEN_TTL_MS - 60_000);
    expect(await openSponsorInvite(old)).toBeNull();
  });

  it('refuses an invite past expiresAt', async () => {
    const token = await seed('inv-a', { expiresAt: Date.now() - 1000 });
    expect(await openSponsorInvite(token)).toBeNull();
  });

  it('refuses a revoked invite', async () => {
    const token = await seed('inv-a', { status: 'revoked' });
    expect(await openSponsorInvite(token)).toBeNull();
  });

  it('refuses a link superseded by a newer one, and opens the newer one', async () => {
    await invites().doc('inv-a').set(inviteDoc({ linksValidFrom: Date.now() }));
    const older = mintSponsorToken('inv-a', Date.now() - 60_000);
    expect(await openSponsorInvite(older)).toBeNull();
    expect(await openSponsorInvite(mintSponsorToken('inv-a'))).not.toBeNull();
  });

  it('refuses an invite from another event, and one that does not exist', async () => {
    const token = await seed('inv-a', { eventId: 'kgc-2026' });
    expect(await openSponsorInvite(token)).toBeNull();
    expect(await openSponsorInvite(mintSponsorToken('inv-nobody'))).toBeNull();
  });

  it('opens an approved invite read-only', async () => {
    const token = await seed('inv-a', { status: 'approved' });
    const grant = await openSponsorInvite(token);
    expect(grant?.canEdit).toBe(false);
  });
});

describe('saveSponsorDraft', () => {
  it('saves the draft and leaves the invite invited', async () => {
    const token = await seed('inv-a');
    const result = await saveSponsorDraft(token, form(), { submit: false });
    expect(result).toEqual({ outcome: 'saved', status: 'invited' });

    const inv = await read('inv-a');
    expect(inv.status).toBe('invited');
    expect(inv.draft.name).toBe('Acme Graph Inc');
    expect(inv.draft.website).toBe('https://acme.example.com/');
    expect(inv.draft.staff).toEqual([
      { name: 'Ana Diaz', email: 'ana@acme.example.com' },
      { name: 'Bo Li', email: 'bo@acme.example.com' },
    ]);
    expect(inv.draft.wantsBooth).toBe(true);
    expect(inv.draft.boothNeeds).toBe('Power and a table');
    expect(inv.submittedAt).toBeUndefined();
  });

  it('submit moves invited to submitted, and a submitted draft stays editable', async () => {
    const token = await seed('inv-a');
    expect(await saveSponsorDraft(token, form(), { submit: true })).toEqual({ outcome: 'saved', status: 'submitted' });
    let inv = await read('inv-a');
    expect(inv.status).toBe('submitted');
    expect(inv.submittedAt).toBeDefined();

    expect(await saveSponsorDraft(token, form({ description: 'Changed' }), { submit: false })).toEqual({
      outcome: 'saved',
      status: 'submitted',
    });
    inv = await read('inv-a');
    expect(inv.status).toBe('submitted');
    expect(inv.draft.description).toBe('Changed');
  });

  it('really removes a cleared field (gotcha 9, the nested map)', async () => {
    const token = await seed('inv-a');
    await saveSponsorDraft(token, form(), { submit: false });
    await saveSponsorDraft(
      token,
      form({ description: '', website: '', sessionTitle: '', wantsBooth: false, staff: '', links: '' }),
      { submit: false },
    );
    const { draft } = await read('inv-a');
    expect('description' in draft).toBe(false);
    expect('website' in draft).toBe(false);
    expect('sessionTitle' in draft).toBe(false);
    expect('boothNeeds' in draft).toBe(false);
    expect(draft.wantsBooth).toBe(false);
    expect(draft.staff).toEqual([]);
    expect(draft.links).toEqual([]);
  });

  it('keeps the uploaded logo when the form is saved', async () => {
    const token = await seed('inv-a');
    const up = await uploadSponsorDraftLogo(token, pngFile());
    expect(up.outcome).toBe('saved');
    await saveSponsorDraft(token, form(), { submit: false });
    expect((await read('inv-a')).draft.logoURL).toBe(up.outcome === 'saved' ? up.logoURL : 'x');
  });

  it('refuses an invalid form and writes nothing', async () => {
    const token = await seed('inv-a');
    const result = await saveSponsorDraft(token, form({ name: '', staff: 'no email here' }), { submit: true });
    expect(result.outcome).toBe('invalid');
    if (result.outcome === 'invalid') expect(Object.keys(result.fieldErrors).sort()).toEqual(['name', 'staff']);
    const inv = await read('inv-a');
    expect(inv.status).toBe('invited');
    expect(inv.draft).toEqual({ name: 'Acme Graph' });
  });

  it('token A never changes invite B', async () => {
    const a = await seed('inv-a');
    await seed('inv-b', { sponsorId: 'globex', companyName: 'Globex' });
    await saveSponsorDraft(a, form({ name: 'Written by A' }), { submit: true });

    const b = await read('inv-b');
    expect(b.draft).toEqual({ name: 'Acme Graph' });
    expect(b.status).toBe('invited');
    expect((await read('inv-a')).draft.name).toBe('Written by A');
  });

  it('refuses every dead link for writes and leaves the invite as it was', async () => {
    const cases: [string, Partial<SponsorInviteDoc>, number?][] = [
      ['expired', { expiresAt: Date.now() - 1000 }],
      ['revoked', { status: 'revoked' }],
      ['superseded', { linksValidFrom: Date.now() }, Date.now() - 60_000],
      ['other-event', { eventId: 'kgc-2026' }],
      ['old-token', {}, Date.now() - SPONSOR_TOKEN_TTL_MS - 60_000],
    ];
    for (const [id, over, iat] of cases) {
      await invites().doc(id).set(inviteDoc(over));
      const token = mintSponsorToken(id, iat);
      expect(await saveSponsorDraft(token, form(), { submit: true }), id).toEqual({ outcome: 'closed' });
      expect(await uploadSponsorDraftLogo(token, pngFile()), id).toEqual({ outcome: 'closed' });
      const inv = await read(id);
      expect(inv.draft, id).toEqual({ name: 'Acme Graph' });
      expect(inv.status, id).toBe(over.status ?? 'invited');
      expect(await filesUnder(`sponsorInvites/${id}/`), id).toEqual([]);
    }
  });

  it('refuses a tampered token for writes', async () => {
    const token = await seed('inv-a');
    const tampered = token.slice(0, -3) + (token.endsWith('AAA') ? 'BBB' : 'AAA');
    expect(await saveSponsorDraft(tampered, form(), { submit: true })).toEqual({ outcome: 'closed' });
    expect((await read('inv-a')).draft).toEqual({ name: 'Acme Graph' });
  });

  it('an approved invite is read-only: no save, no submit, no logo', async () => {
    const token = await seed('inv-a', { status: 'approved', draft: { name: 'Approved name', description: 'Kept' } });
    expect(await saveSponsorDraft(token, form({ description: '' }), { submit: true })).toEqual({ outcome: 'locked' });
    expect(await uploadSponsorDraftLogo(token, pngFile())).toEqual({ outcome: 'locked' });
    expect(await removeSponsorDraftLogo(token)).toEqual({ outcome: 'locked' });
    const inv = await read('inv-a');
    expect(inv.status).toBe('approved');
    expect(inv.draft).toEqual({ name: 'Approved name', description: 'Kept' });
    expect(await filesUnder('sponsorInvites/inv-a/')).toEqual([]);
  });
});

describe('saveDraftAction: the posted form', () => {
  it('ignores sponsorId, tier, status, eventId and logoURL in the form', async () => {
    const token = await seed('inv-a');
    await seed('inv-b', { sponsorId: 'globex' });
    const fd = new FormData();
    fd.set('token', token);
    fd.set('intent', 'save');
    fd.set('name', 'Acme Graph Inc');
    fd.set('sponsorId', 'globex');
    fd.set('tier', 'platinum');
    fd.set('status', 'approved');
    fd.set('eventId', 'kgc-2026');
    fd.set('logoURL', 'https://evil.example/logo.png');
    fd.set('inviteId', 'inv-b');

    const url = await redirectOf(() => saveDraftAction(fd));
    expect(url).toMatch(/\?r=saved$/);

    const inv = await read('inv-a');
    expect(inv.sponsorId).toBe('acme');
    expect(inv.tier).toBe('gold');
    expect(inv.status).toBe('invited');
    expect(inv.eventId).toBe(EVENT_ID);
    expect(inv.draft.logoURL).toBeUndefined();
    expect(Object.keys(inv.draft).sort()).toEqual(['links', 'name', 'staff', 'wantsBooth']);
    expect((await read('inv-b')).draft).toEqual({ name: 'Acme Graph' });
    expect((await db().collection(COLLECTIONS.sponsors).get()).empty).toBe(true);
  });

  it('Submit for review moves the invite to submitted', async () => {
    const token = await seed('inv-a');
    const fd = new FormData();
    fd.set('token', token);
    fd.set('intent', 'submit');
    fd.set('name', 'Acme Graph Inc');
    expect(await redirectOf(() => saveDraftAction(fd))).toMatch(/\?r=submitted$/);
    expect((await read('inv-a')).status).toBe('submitted');
  });

  it('sends a dead link back to the page, which 404s, without saying why', async () => {
    const token = await seed('inv-a', { status: 'revoked' });
    const fd = new FormData();
    fd.set('token', token);
    fd.set('intent', 'submit');
    fd.set('name', 'Acme Graph Inc');
    const url = await redirectOf(() => saveDraftAction(fd));
    expect(url).not.toContain('?');
    expect((await read('inv-a')).status).toBe('revoked');
  });
});

describe('uploadSponsorDraftLogo', () => {
  it('stores the logo under the invite folder only and sets draft.logoURL', async () => {
    const token = await seed('inv-a');
    await seed('inv-b');
    const result = await uploadSponsorDraftLogo(token, pngFile('../../sponsors/globex/logo.png'));
    expect(result.outcome).toBe('saved');
    if (result.outcome !== 'saved') return;

    expect(await filesUnder('')).toEqual(['sponsorInvites/inv-a/logo.png']);
    expect(result.logoURL).toContain(encodeURIComponent('sponsorInvites/inv-a/logo.png'));
    expect(result.logoURL).toMatch(/[?&]token=[0-9a-f-]{36}$/);
    expect((await read('inv-a')).draft.logoURL).toBe(result.logoURL);
    expect((await read('inv-b')).draft.logoURL).toBeUndefined();

    // The token URL serves the bytes, as the dashboard will read them.
    const res = await fetch(result.logoURL);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it('replaces a logo of another format rather than keeping both', async () => {
    const token = await seed('inv-a');
    await uploadSponsorDraftLogo(token, pngFile());
    const second = await uploadSponsorDraftLogo(token, new File([JPEG], 'logo.png', { type: 'image/png' }));
    expect(second.outcome).toBe('saved');
    expect(await filesUnder('sponsorInvites/inv-a/')).toEqual(['sponsorInvites/inv-a/logo.jpg']);
  });

  it('rejects a non-image whatever it claims to be, and writes nothing', async () => {
    const token = await seed('inv-a');
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], 'logo.png', {
      type: 'image/png',
    });
    const result = await uploadSponsorDraftLogo(token, svg);
    expect(result.outcome).toBe('rejected');
    expect(await filesUnder('')).toEqual([]);
    expect((await read('inv-a')).draft.logoURL).toBeUndefined();
  });

  it('rejects an oversized file and an empty one', async () => {
    const token = await seed('inv-a');
    const big = new Uint8Array(MAX_LOGO_BYTES + 1);
    big.set(PNG);
    const tooBig = await uploadSponsorDraftLogo(token, new File([big], 'logo.png', { type: 'image/png' }));
    expect(tooBig.outcome).toBe('rejected');
    const empty = await uploadSponsorDraftLogo(token, new File([], 'logo.png', { type: 'image/png' }));
    expect(empty.outcome).toBe('rejected');
    expect(await filesUnder('')).toEqual([]);
  });

  it('removing the logo clears draft.logoURL and deletes the file', async () => {
    const token = await seed('inv-a');
    await uploadSponsorDraftLogo(token, pngFile());
    expect(await removeSponsorDraftLogo(token)).toEqual({ outcome: 'removed' });
    expect('logoURL' in (await read('inv-a')).draft).toBe(false);
    expect(await filesUnder('sponsorInvites/inv-a/')).toEqual([]);
  });
});
