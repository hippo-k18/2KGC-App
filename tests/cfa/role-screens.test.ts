/**
 * What each role is offered on the call for speakers screens (T609), by
 * rendering the real pages against a Firestore emulator.
 *
 * Two promises. No link on these screens leads somewhere the person cannot
 * open: the role map sends them home instead, which reads as a broken button.
 * And the session-type filter offers a track owner only their own types, with
 * a `?type=` from outside them ignored.
 *
 * Only the sign-in is faked. The roles, the scope and the path rules are the
 * dashboard's own.
 *
 * Run with: npm run test:cfa
 */
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, SUBMISSION_IDENTITY_DOC, type TeamRole } from '@kgc/shared';
import { renderToStaticMarkup } from '../../apps/organizer/node_modules/react-dom/server';

const who = vi.hoisted(() => ({ roles: [] as string[], keys: [] as string[] }));

vi.mock('@/lib/auth', async () => {
  const { cfpScope } = await import('@/lib/team-core');
  const access = () => ({ email: 'someone@kgc.test', roles: who.roles as TeamRole[], cfpScopes: who.keys });
  const scope = () => cfpScope(who.roles as TeamRole[], who.keys);
  const no = async () => {
    throw new Error('no action runs in this suite');
  };
  return {
    requireAccess: async () => access(),
    requireCfpAccess: async () => ({ access: access(), scope: scope() }),
    requireCfpAdmin: async () => {
      if (scope() !== null) throw new Error('sent home');
      return access().email;
    },
    requireOrganizer: no,
    requireSubmissionActor: no,
    requireTrackMover: no,
    reauthenticate: no,
    sendConfirmCode: no,
    submissionsInScope: no,
    OUT_OF_SCOPE: '',
  };
});
vi.mock('../../apps/organizer/node_modules/next/navigation', () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('not found');
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../../apps/organizer/node_modules/next/font/local', () => ({ default: () => ({ className: '', style: {}, variable: '' }) }));

import { db } from '@/lib/firestore';
import { canExport, canOpen } from '@/lib/team-core';
import SetupPage from '@/app/(dash)/content/call-for-speakers-abstracts/page';
import SubmissionsPage from '@/app/(dash)/content/call-for-speakers-abstracts/submissions/page';
import SubmissionPage from '@/app/(dash)/content/call-for-speakers-abstracts/submissions/[id]/page';
import ReviewPage from '@/app/(dash)/content/call-for-speakers-abstracts/review/page';
import SpeakersPage from '@/app/(dash)/content/call-for-speakers-abstracts/speakers/page';
import ReviewersPage from '@/app/(dash)/content/call-for-speakers-abstracts/reviewers/page';
import RollingReviewPage from '@/app/(dash)/content/call-for-speakers-abstracts/rolling-review/page';
import FormBuilderPage from '@/app/(dash)/content/call-for-speakers-abstracts/form-builder/page';

const CALL = 'live-like-call';
const TYPES = ['talk', 'workshop', 'panel', 'hcls', 'poster', 'demo'];
const BASE = '/content/call-for-speakers-abstracts';
const SESSION_MANAGER = '/content/agenda-center/session-manager';

type Query = Record<string, string>;
type AnyPage = (props: { params: Promise<never>; searchParams: Promise<never> }) => Promise<ReactNode>;

async function html(page: unknown, query: Query = {}, params: Query = {}): Promise<string> {
  const el = await (page as AnyPage)({
    params: Promise.resolve(params as never),
    searchParams: Promise.resolve(query as never),
  });
  return renderToStaticMarkup(el as never);
}

function as(roles: TeamRole[], keys: string[] = []) {
  who.roles = roles;
  who.keys = keys;
}

const hrefs = (page: string) => [...page.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

/** Links to dashboard screens, or downloads, these roles cannot open. */
const deadLinks = (page: string) =>
  hrefs(page).filter((h) => {
    if (!h.startsWith('/')) return false;
    if (h.startsWith('/export/')) return !canExport(who.roles as TeamRole[], h.slice('/export/'.length).split('?')[0]);
    return !canOpen(who.roles as TeamRole[], h);
  });

/** The types on the filter, read off its links; null when there is no filter. */
function filterTypes(page: string): string[] | null {
  const group = /aria-label="Session type">(.*?)<\/div>/s.exec(page)?.[1];
  if (group === undefined) return null;
  return hrefs(group).flatMap((h) => new URL(h, 'http://x').searchParams.get('type') ?? []);
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:cfa');
  }
});

async function wipe() {
  await db().recursiveDelete(db().collection(COLLECTIONS.submissions));
  for (const name of [COLLECTIONS.calls, COLLECTIONS.reviewers]) {
    const snap = await db().collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
}

/** id, session type, status, track. */
const SUBS: [string, string, string, string?][] = [
  ['h1', 'hcls', 'submitted'],
  ['h2', 'hcls', 'accepted'],
  ['p1', 'poster', 'submitted'],
  ['t1', 'talk', 'submitted'],
  ['w1', 'workshop', 'submitted', 'trackA'],
];

beforeEach(async () => {
  await wipe();
  const now = new Date();
  await db().collection(COLLECTIONS.calls).doc(CALL).set({
    eventId: EVENT_ID,
    title: 'Live-like call',
    status: 'published',
    opensAt: new Date(now.getTime() - 864e5),
    closesAt: new Date(now.getTime() + 30 * 864e5),
    sessionTypes: TYPES,
    trackIds: [],
    askTrack: false,
    form: [],
    formVersion: 1,
    priorVersions: [],
    rubric: [],
    reviewsPerSubmission: 2,
    cfp: { enabled: true },
    createdAt: now,
    updatedAt: now,
  });
  for (const [id, sessionType, status, trackId] of SUBS) {
    const ref = db().collection(COLLECTIONS.submissions).doc(id);
    await ref.set({
      eventId: EVENT_ID,
      callId: CALL,
      title: `Title ${id}`,
      abstract: 'A short abstract.',
      sessionType,
      ...(trackId ? { trackId } : {}),
      answers: {},
      formVersion: 1,
      status,
      submittedAt: now,
      reviewsAssigned: 0,
      reviewsSubmitted: 0,
      ...(status === 'accepted' ? { decision: { accept: true, by: 'x', at: now, round: 1 } } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await ref
      .collection(SUBCOLLECTIONS.identity)
      .doc(SUBMISSION_IDENTITY_DOC)
      .set({ eventId: EVENT_ID, submissionId: id, callId: CALL, name: `Author ${id}`, email: `${id}@authors.test`, coAuthors: [] });
  }
});

const TRACK_SCREENS: [string, unknown, Query, Query][] = [
  ['submissions', SubmissionsPage, {}, {}],
  ['ranking', SubmissionsPage, { view: 'ranking' }, {}],
  ['submission', SubmissionPage, {}, { id: 'h1' }],
  ['accepted submission', SubmissionPage, {}, { id: 'h2' }],
  ['review', ReviewPage, {}, {}],
  ['speakers', SpeakersPage, {}, {}],
];
const CHAIR_SCREENS: [string, unknown, Query, Query][] = [
  ['setup', SetupPage, {}, {}],
  ...TRACK_SCREENS,
  ['reviewers', ReviewersPage, {}, {}],
  ['dates and emails', RollingReviewPage, {}, {}],
  ['form', FormBuilderPage, {}, {}],
];

describe('links on the call for speakers screens', () => {
  it('lead a program chair only to screens they can open', async () => {
    as(['reviews']);
    for (const [name, page, q, p] of CHAIR_SCREENS) {
      const out = await html(page, q, p);
      expect(hrefs(out).length, name).toBeGreaterThan(0);
      expect(deadLinks(out), name).toEqual([]);
    }
  });

  it('lead a track owner only to screens they can open, with and without a call', async () => {
    as(['trackOwner'], ['type:hcls']);
    for (const [name, page, q, p] of TRACK_SCREENS) {
      const out = await html(page, q, p);
      expect(hrefs(out).length, name).toBeGreaterThan(0);
      expect(deadLinks(out), name).toEqual([]);
    }
    await wipe();
    for (const page of [SubmissionsPage, ReviewPage, SpeakersPage]) {
      expect(deadLinks(await html(page))).toEqual([]);
    }
  });

  it('offer Session Manager to an owner, and to a program chair who also holds Agenda', async () => {
    for (const roles of [['owner'], ['reviews', 'agenda'], ['trackOwner', 'reviews', 'agenda']] as TeamRole[][]) {
      as(roles);
      expect(hrefs(await html(SetupPage)), roles.join()).toContain(SESSION_MANAGER);
    }
    as(['reviews', 'trackOwner', 'finance']);
    expect(await html(SetupPage)).not.toContain('Session Manager');
  });

  it('still offer an owner and a program chair the first call', async () => {
    await wipe();
    for (const roles of [['owner'], ['reviews']] as TeamRole[][]) {
      as(roles);
      expect(hrefs(await html(SubmissionsPage))).toContain(`${BASE}?new=1`);
    }
  });
});

describe('the session-type filter', () => {
  const screens: [string, unknown][] = [
    ['submissions', SubmissionsPage],
    ['review', ReviewPage],
  ];

  it('offers every type to those who see the whole call', async () => {
    for (const roles of [['owner'], ['reviews'], ['trackOwner', 'reviews']] as TeamRole[][]) {
      as(roles, ['type:hcls']);
      for (const [name, page] of screens) expect(filterTypes(await html(page)), `${roles.join()} ${name}`).toEqual(TYPES);
    }
  });

  it('offers a track owner their own types, and no filter for a single one', async () => {
    as(['trackOwner'], ['type:hcls', 'type:poster']);
    for (const [name, page] of screens) expect(filterTypes(await html(page)), name).toEqual(['hcls', 'poster']);
    // Another role beside it does not widen the call for speakers.
    as(['trackOwner', 'agenda'], ['type:hcls', 'type:poster']);
    for (const [name, page] of screens) expect(filterTypes(await html(page)), name).toEqual(['hcls', 'poster']);
    as(['trackOwner'], ['type:hcls']);
    for (const [name, page] of screens) expect(filterTypes(await html(page)), name).toBeNull();
  });

  it('offers the types found in a real track', async () => {
    as(['trackOwner'], ['track:trackA', 'type:hcls']);
    for (const [name, page] of screens) expect(filterTypes(await html(page)), name).toEqual(['workshop', 'hcls']);
  });

  it('filters by a type they have, and ignores one they do not', async () => {
    as(['trackOwner'], ['type:hcls', 'type:poster']);
    for (const [name, page] of screens) {
      const own = await html(page, { type: 'poster' });
      expect(own, name).toContain('Title p1');
      expect(own, name).not.toContain('Title h1');
      const plain = await html(page);
      for (const type of ['talk', 'nonsense']) {
        const out = await html(page, { type });
        expect(out, `${name} ${type}`).toContain('Title h1');
        expect(out, `${name} ${type}`).toContain('Title p1');
        expect(out, `${name} ${type}`).not.toContain('Title t1');
        expect(filterTypes(out), `${name} ${type}`).toEqual(filterTypes(plain));
      }
    }
  });
});
