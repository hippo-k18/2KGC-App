import { COLLECTIONS, TIME_ZONE, type SponsorLike, isSponsorExhibitor, isSponsorListed, mergeSponsorList, onboardingStatusOf } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { memberIdFor } from '../../apps/organizer/src/lib/team-core';
import { buildDayPlan, phaseAt, type SessionLike } from '../../app/src/lib/live-activity/timeline-core';
import { buildDemoPlan, TEAM_SCHEDULE } from './plan';
import { resetSeedOptions } from './reset';
import { SPONSOR_MANAGER_EMAIL, teamMemberId } from './sponsors';
import { TEAM } from './team';

/** T529: the demo seed in T523's merged sponsor model, and the Live Activity after a reset. */

const NOW = new Date('2026-12-07T19:20:00Z'); // Monday 14:20 in New York
const ORIGIN = 'https://www.knowledgegraph.tech';
const plan = buildDemoPlan({ now: NOW, photoOrigin: ORIGIN });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDoc = Record<string, any> & { id: string };
const top = (c: string): AnyDoc[] =>
  plan.writes
    .filter((w) => w.path.startsWith(`${c}/`) && w.path.split('/').length === 2)
    .map((w) => ({ ...(w.data as Record<string, unknown>), id: w.path.split('/')[1] }));

describe('demo sponsors in the merged model', () => {
  const sponsors = top(COLLECTIONS.sponsors);
  const listings = top(COLLECTIONS.exhibitorListings);

  it('flags the exhibitors and gives each a booth, and merges into one list', () => {
    const withBooth = sponsors.filter((s) => s.boothLocation);
    expect(withBooth.length).toBeGreaterThan(5);
    for (const s of sponsors) {
      expect(s.exhibitor).toBe(Boolean(s.boothLocation));
      expect(isSponsorListed(s as SponsorLike)).toBe(true);
      expect(isSponsorExhibitor(s as SponsorLike)).toBe(Boolean(s.boothLocation));
      // Contacts live in sponsorContacts, never on the public document.
      expect(s.contactEmail).toBeUndefined();
      expect(s.contactName).toBeUndefined();
    }
    const merged = mergeSponsorList(sponsors as any, listings as any);
    expect(merged).toHaveLength(sponsors.length + listings.length);
    expect(merged.filter((e) => e.kind === 'exhibitor').every((e) => e.booth && e.tier === null)).toBe(true);
  });

  it('writes contacts for every sponsor, on a reserved domain', () => {
    const contacts = top(COLLECTIONS.sponsorContacts);
    expect(contacts.map((c) => c.id).sort()).toEqual(sponsors.map((s) => s.id).sort());
    for (const c of contacts) {
      expect(c.staff.length).toBeGreaterThan(0);
      for (const p of c.staff) expect(p.email).toMatch(/@[a-z]+\.example\.invalid$/);
    }
  });

  it('sponsors some sessions, today included, and every sponsor exists', () => {
    const sessions = top(COLLECTIONS.sessions).filter((s) => s.sponsorId);
    expect(sessions.length).toBeGreaterThanOrEqual(4);
    const ids = new Set(sponsors.map((s) => s.id));
    for (const s of sessions) expect(ids.has(s.sponsorId)).toBe(true);
    expect(sessions.some((s) => s.startsAtLocal.endsWith('T10:00') && s.day === plan.days[2])).toBe(true);
  });

  it('posts two sponsor messages within the banner catch-up window', () => {
    const msgs = top(COLLECTIONS.announcements).filter((a) => a.sponsorId);
    expect(msgs).toHaveLength(2);
    for (const m of msgs) expect(NOW.getTime() - m.createdAt.getTime()).toBeLessThan(24 * 3_600_000);
  });

  it('has an onboarding example for every status', () => {
    const invites = top(COLLECTIONS.sponsorInvites);
    expect(new Set(invites.map((i) => i.status))).toEqual(new Set(['invited', 'submitted', 'approved', 'revoked']));
    for (const i of invites) {
      expect(onboardingStatusOf([{ status: i.status, invitedAtMs: i.invitedAt.getTime() }])).toBe(i.status);
      expect(i.expiresAt).toBeGreaterThan(i.invitedAt.getTime());
    }
  });

  it('makes Poyao the Sponsor manager on the dashboard, not by an app claim', () => {
    expect(teamMemberId(SPONSOR_MANAGER_EMAIL)).toBe(memberIdFor(SPONSOR_MANAGER_EMAIL));
    const member = top(COLLECTIONS.teamMembers).find((m) => m.id === memberIdFor(SPONSOR_MANAGER_EMAIL));
    expect(member).toMatchObject({ email: SPONSOR_MANAGER_EMAIL, roles: ['sponsorManager'], status: 'active' });
    for (const m of TEAM) expect(m.roles).not.toContain('sponsorManager');
    expect(TEAM.find((m) => m.key === 'poyao')?.email).toBe(SPONSOR_MANAGER_EMAIL);
  });
});

describe('the Live Activity after demo:reset', () => {
  it('anchors a reset to now by default, and --no-anchor opts out', () => {
    expect(resetSeedOptions(['--soft']).anchorNow).toBe(true);
    expect(resetSeedOptions(['--soft', '--no-anchor']).anchorNow).toBe(false);
  });

  for (const iso of ['2026-12-07T13:05:00Z', '2026-12-07T19:50:00Z', '2026-12-08T01:30:00Z']) {
    it(`shows a live session with Up next for every team member (${iso})`, () => {
      const now = new Date(iso);
      const reset = buildDemoPlan({ now, photoOrigin: ORIGIN, anchorNow: true });
      const sessions = reset.writes
        .filter((w) => w.path.startsWith('sessions/') && w.path.split('/').length === 2)
        .map((w) => {
          const d = w.data as Record<string, any>;
          return {
            title: d.title as string,
            day: d.day as string,
            id: w.path.split('/')[1],
            startsAt: { toMillis: () => d.startsAt.getTime() },
            endsAt: { toMillis: () => d.endsAt.getTime() },
          } satisfies SessionLike;
        });
      for (const { member, uid } of reset.team) {
        const saved = reset.writes
          .filter((w) => w.path.startsWith(`users/${uid}/savedSessions/`))
          .map((w) => w.path.split('/').pop()!);
        expect(saved).toEqual([...TEAM_SCHEDULE[member.key]]);
        const day = buildDayPlan({
          sessions,
          savedIds: new Set(saved),
          nowMs: now.getTime(),
          timeZone: TIME_ZONE,
          sponsorName: () => '',
        });
        expect(day?.source).toBe('schedule');
        const { phase } = phaseAt(day!, now.getTime());
        expect(phase.kind).toBe('now');
        expect(phase.nextTitle).not.toBe('');
      }
    });
  }
});
