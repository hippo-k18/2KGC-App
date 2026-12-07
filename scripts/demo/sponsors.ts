import { createHash } from 'node:crypto';

import {
  COLLECTIONS,
  DEMO_LOGO_PATH,
  EVENT_ID,
  SPONSOR_INVITE_TTL_MS,
  type SponsorContactsDoc,
  type SponsorDraft,
  type SponsorOnboardingStatus,
  type TeamRole,
} from '@kgc/shared';

import { FIXTURE_SESSIONS } from '../../app/src/data/demo/agenda.js';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '../../app/src/data/demo/sponsors.js';
import { rekey, type DemoWrite } from './rekey.js';

/**
 * Sponsors and exhibitors for the Demo Conference, in ONE file on purpose,
 * written in T523's merged model (`packages/shared/src/sponsors-core.ts`):
 *
 * - `sponsors/{id}`: tier, logo, links, and the Exhibitor flag with a booth
 *   number for the ones with a stand. No contact on the public document
 *   (T523's follow-up: contacts live in `sponsorContacts`).
 * - `sponsorContacts/{id}`: the staff, booth needs and talk title. Server-only.
 * - `exhibitors/{id}` + `exhibitorListings/{id}`: exhibitors that are not
 *   sponsors. The listing is written here because the mirror trigger cannot
 *   run on Spark (and the dashboard writes it itself since T523).
 * - Sponsored sessions (`sessions/{id}.sponsorId`, the "Sponsored by" chip):
 *   `SPONSORED_SESSIONS`, applied by `plan.ts`.
 * - Sponsor messages (`announcements/{id}.sponsorId`, the in-app banner).
 * - `sponsorInvites/{id}`: one onboarding example per status, for the
 *   Sponsor Manager's tags. No token is minted, so no link opens.
 * - `teamMembers/{id}`: Poyao, the Sponsor manager (T523's dashboard role).
 *
 * Logos are static files on www (`apps/web/public/demo-event/logos/`), copied
 * from the app's bundled sample logos, because the demo project has no Cloud
 * Storage on the Spark plan.
 */

/** Poyao runs sponsorships: Sponsor manager on the dashboard (T523's `sponsorManager`). */
export const SPONSOR_MANAGER_EMAIL = 'poya@knowledgegraph.tech';
export const SPONSOR_MANAGER_ROLES: readonly TeamRole[] = ['sponsorManager'];

/**
 * `teamMembers/{id}`'s id for an address. The same derivation as
 * `memberIdFor` in `apps/organizer/src/lib/team-core.ts` (pinned by a test),
 * copied because the dashboard is not a workspace member.
 */
export function teamMemberId(email: string): string {
  return `team_${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)}`;
}

/**
 * Sessions with a sponsor, on top of the two the fixtures already carry
 * (`demo-s-103`, `demo-s-203`). Fixture ids; `plan.ts` re-keys them. Two are
 * in today's 10:00 block, which `demo:reset` puts at the current hour, so a
 * sponsored session is live after a reset and the Live Activity shows its chip.
 */
export const EXTRA_SPONSORED_SESSIONS: Readonly<Record<string, string>> = {
  'demo-s-205': 'demo-spn-quillmesh',
  'demo-s-210': 'demo-spn-orchard',
  'demo-s-211': 'demo-spn-saltmarsh',
  'demo-s-302': 'demo-spn-lattice',
};

/** Every sponsored session, re-keyed: session id to sponsor id. */
export function sponsoredSessions(): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of FIXTURE_SESSIONS) {
    const sponsor = EXTRA_SPONSORED_SESSIONS[s.id] ?? s.sponsorId;
    if (sponsor) out.set(rekey(s.id), rekey(sponsor));
  }
  for (const id of Object.keys(EXTRA_SPONSORED_SESSIONS)) {
    if (!FIXTURE_SESSIONS.some((s) => s.id === id)) throw new Error(`No fixture session ${id}`);
  }
  return out;
}

/** [sponsor fixture id, title, body, hours ago]. Shown as banners within a day. */
const SPONSOR_MESSAGES: [string, string, string, number][] = [
  ['demo-spn-quillmesh', 'Live GraphRAG demo at booth 1',
    'Our engineers run the demo on the hour, every hour, until 5 PM. Bring a question for the graph.', 3],
  ['demo-spn-orchard', 'Bring your ontology to booth 5',
    'Ten minute reviews of your SHACL shapes and class model, all afternoon. No slides, just your model.', 0.5],
];

/** Staff on the contacts document. Invented people on a reserved domain. */
const STAFF_NAMES = [
  ['Ines Aldana', 'Head of partnerships'],
  ['Marcus Feld', 'Solutions engineer'],
  ['Priya Venkat', 'Developer advocate'],
  ['Tomas Ruiz', 'Field marketing'],
  ['Lena Okafor', 'Account executive'],
] as const;

/** What the exhibitors asked for on the onboarding form. */
const BOOTH_NEEDS: Record<string, string> = {
  'demo-spn-quillmesh': 'Two power strips, a 55 inch screen and wired internet for the hourly demo.',
  'demo-spn-lattice': 'One power strip and a high table.',
  'demo-spn-tessellate': 'A table for the puzzle and a lockable cupboard for the prizes.',
};

/** The talk a sponsor named on the onboarding form. */
const SESSION_TITLES: Record<string, string> = {
  'demo-spn-quillmesh': 'Workshop: build a GraphRAG app in two hours',
  'demo-spn-orchard': 'Provenance you can query',
};

interface InviteSpec {
  id: string;
  /** Fixture sponsor id, or a new `dx-spn-` id an approval would create. */
  sponsor: string;
  companyName: string;
  tier: string;
  status: SponsorOnboardingStatus;
  daysAgo: number;
  draft?: Partial<SponsorDraft>;
}

/**
 * One example per onboarding status, so the Sponsor Manager shows every tag:
 * Approved, Ready to review, Invited and Link stopped.
 */
const INVITES: InviteSpec[] = [
  { id: 'dx-inv-quillmesh', sponsor: 'demo-spn-quillmesh', companyName: 'Quillmesh', tier: 'platinum', status: 'approved', daysAgo: 20 },
  { id: 'dx-inv-kestrel', sponsor: 'demo-spn-kestrel', companyName: 'Kestrelworks', tier: 'gold', status: 'submitted', daysAgo: 6,
    draft: {
      description: 'Pipelines that load and keep large graphs current from hundreds of sources. Now with change data capture.',
      wantsBooth: true,
      boothNeeds: 'One power strip and a monitor stand.',
      sessionTitle: 'Keeping a graph fresh without a nightly rebuild',
    } },
  { id: 'dx-inv-driftwood', sponsor: 'dx-spn-driftwood', companyName: 'Driftwood Analytics', tier: 'silver', status: 'submitted', daysAgo: 3,
    draft: {
      description: 'Graph dashboards for operations teams.',
      website: 'https://example.com/driftwood',
      wantsBooth: false,
      staff: [{ name: 'Noor Haddad', email: 'noor@driftwood.example.invalid', role: 'Founder' }],
    } },
  { id: 'dx-inv-brightquarry', sponsor: 'demo-spn-brightquarry', companyName: 'Brightquarry Institute', tier: 'bronze', status: 'invited', daysAgo: 2 },
  { id: 'dx-inv-meridian', sponsor: 'demo-spn-meridian', companyName: 'Meridian Loop', tier: 'silver', status: 'revoked', daysAgo: 9 },
];

const DAY = 86_400_000;
const HOUR = 3_600_000;

export function sponsorWrites(photoOrigin: string, now: Date, authorUid: string): DemoWrite[] {
  const logo = (id: string) => `${photoOrigin}${DEMO_LOGO_PATH}/${id}.png`;
  const slugOf = (id: string) => id.replace(/^dx-(spn|exh)-/, '');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const out: DemoWrite[] = [];

  FIXTURE_SPONSORS.forEach((s, i) => {
    const id = rekey(s.id);
    const slug = slugOf(id);
    const booth = s.boothLocation?.trim();
    out.push({
      path: `${COLLECTIONS.sponsors}/${id}`,
      data: {
        eventId: EVENT_ID,
        name: s.name,
        tier: s.tier,
        ...(booth ? { boothLocation: booth } : {}),
        exhibitor: Boolean(booth),
        hidden: false,
        description: s.description,
        offers: s.offers ?? [],
        website: `https://example.com/${slug}`,
        ...(s.links ? { links: s.links } : {}),
        logoURL: logo(id),
        createdAt: now,
        updatedAt: now,
      },
    });
    const staff = [0, 1, 2]
      .slice(0, 1 + (i % 3))
      .map((k) => STAFF_NAMES[(i + k) % STAFF_NAMES.length])
      .map(([name, role]) => ({
        name,
        email: `${name.split(' ')[0].toLowerCase()}@${slug}.example.invalid`,
        role,
      }));
    const contacts: Omit<SponsorContactsDoc, 'updatedAt'> & { updatedAt: Date } = {
      eventId: EVENT_ID,
      sponsorId: id,
      staff,
      ...(BOOTH_NEEDS[s.id] ? { boothNeeds: BOOTH_NEEDS[s.id] } : {}),
      ...(SESSION_TITLES[s.id] ? { sessionTitle: SESSION_TITLES[s.id] } : {}),
      updatedAt: now,
      updatedBy: SPONSOR_MANAGER_EMAIL,
    };
    out.push({ path: `${COLLECTIONS.sponsorContacts}/${id}`, data: { ...contacts } });
  });

  for (const e of FIXTURE_EXHIBITORS) {
    const id = rekey(e.id);
    const slug = slugOf(id);
    // The server-only record the dashboard reads...
    out.push({
      path: `${COLLECTIONS.exhibitors}/${id}`,
      data: {
        eventId: EVENT_ID,
        name: e.name,
        boothNumber: e.boothNumber,
        description: e.description,
        logoURL: logo(id),
        contactName: `${e.name} team`,
        contactEmail: `booth@${slug}.example.invalid`,
        passesAllocated: 3,
        passesUsed: 1,
        status: 'confirmed',
        createdAt: now,
        updatedAt: now,
      },
    });
    // ...and the attendee-readable projection the app reads.
    out.push({
      path: `${COLLECTIONS.exhibitorListings}/${id}`,
      data: {
        eventId: EVENT_ID,
        exhibitorId: id,
        name: e.name,
        boothNumber: e.boothNumber,
        description: e.description,
        logoURL: logo(id),
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  // Sponsor messages: announcements carrying a sponsorId, shown as banners.
  SPONSOR_MESSAGES.forEach(([sponsor, title, body, hoursAgo], i) => {
    const when = ago(hoursAgo * HOUR);
    out.push({
      path: `${COLLECTIONS.announcements}/dx-spm-${i + 1}`,
      data: {
        eventId: EVENT_ID,
        title,
        body,
        authorId: authorUid,
        push: false,
        sponsorId: rekey(sponsor),
        createdAt: when,
        updatedAt: when,
      },
    });
  });

  // Onboarding examples. Approved ones were copied to the sponsor already.
  for (const inv of INVITES) {
    const sponsorId = inv.sponsor.startsWith('demo-') ? rekey(inv.sponsor) : inv.sponsor;
    const invitedMs = now.getTime() - inv.daysAgo * DAY;
    const fixture = FIXTURE_SPONSORS.find((s) => s.id === inv.sponsor);
    const draft: SponsorDraft = {
      name: inv.companyName,
      ...(fixture?.description ? { description: fixture.description } : {}),
      ...(fixture ? { wantsBooth: Boolean(fixture.boothLocation) } : {}),
      ...inv.draft,
    };
    const submitted = inv.status === 'submitted' || inv.status === 'approved';
    out.push({
      path: `${COLLECTIONS.sponsorInvites}/${inv.id}`,
      data: {
        eventId: EVENT_ID,
        sponsorId,
        companyName: inv.companyName,
        tier: inv.tier,
        status: inv.status,
        draft,
        expiresAt: invitedMs + SPONSOR_INVITE_TTL_MS,
        linksValidFrom: invitedMs,
        invitedAt: new Date(invitedMs),
        invitedBy: SPONSOR_MANAGER_EMAIL,
        ...(submitted ? { submittedAt: new Date(invitedMs + DAY) } : {}),
        ...(inv.status === 'approved'
          ? { approvedAt: new Date(invitedMs + 2 * DAY), approvedBy: SPONSOR_MANAGER_EMAIL }
          : {}),
        updatedAt: new Date(invitedMs + (inv.status === 'approved' ? 2 : submitted ? 1 : 0) * DAY),
      },
    });
  }

  // Poyao on the demo project's dashboard team, as Sponsor manager. Active, no
  // passphrase or invite token: the dashboard signs a member in by emailed
  // code, and nothing here sends one.
  out.push({
    path: `${COLLECTIONS.teamMembers}/${teamMemberId(SPONSOR_MANAGER_EMAIL)}`,
    data: {
      eventId: EVENT_ID,
      email: SPONSOR_MANAGER_EMAIL,
      name: 'Poyao',
      roles: [...SPONSOR_MANAGER_ROLES],
      status: 'active',
      sessionEpoch: `seed-${createHash('sha256').update(SPONSOR_MANAGER_EMAIL).digest('hex').slice(0, 16)}`,
      invitedBy: 'demo seed',
      updatedBy: 'demo seed',
      createdAt: now,
      updatedAt: now,
    },
    merge: true,
  });

  return out;
}
