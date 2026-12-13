import { describe, expect, it } from 'vitest';

import { ROLE_LABELS, TEAM_ROLES, canOpen, canRunAction, homeFor } from './team-core';

describe('the community moderator role (T541)', () => {
  it('opens the community board and the community screens, and nothing else', () => {
    expect(TEAM_ROLES).toContain('moderator');
    expect(ROLE_LABELS.moderator.label).toBe('Community moderator');
    expect(canOpen(['moderator'], 'tools/moderator-tools/community-board')).toBe(true);
    expect(canOpen(['moderator'], 'engagement/community/discussion-topics')).toBe(true);
    expect(canOpen(['moderator'], 'engagement/community/reports')).toBe(true);
    expect(canOpen(['moderator'], 'tickets/orders-and-transactions/attendee-orders')).toBe(false);
    expect(canOpen(['moderator'], 'attendees/admin-settings')).toBe(false);
    expect(canOpen(['moderator'], 'tools/moderator-tools/qa-manager')).toBe(false);
  });

  it('opens Session Chats too (T555), but not Gamification', () => {
    expect(canOpen(['moderator'], 'tools/moderator-tools/session-chats')).toBe(true);
    expect(canOpen(['moderator'], 'engagement/gamification')).toBe(false);
    expect(ROLE_LABELS.moderator.covers).toMatch(/Session chats/);
  });

  it('cannot open Attendee Matchmaking, which names hidden attendees (T564)', () => {
    expect(canOpen(['moderator'], 'engagement/community/attendee-matchmaking')).toBe(false);
    expect(canOpen(['moderator'], '/engagement/community/attendee-matchmaking/?q=a')).toBe(false);
    expect(canOpen(['moderator'], 'engagement/community/discussion-topics')).toBe(true);
    expect(canOpen(['owner'], 'engagement/community/attendee-matchmaking')).toBe(true);
    expect(canRunAction(['moderator'], ['app/(dash)/engagement/community/attendee-matchmaking/page'])).toBe(false);
  });

  it('lands on the community board', () => {
    expect(homeFor(['moderator'])).toBe('/tools/moderator-tools/community-board');
  });
});

describe('Session Chats and Gamification access (T555)', () => {
  const CHATS = 'tools/moderator-tools/session-chats';

  it('opens Session Chats for owners, Agenda and the community moderator', () => {
    expect(canOpen(['owner'], CHATS)).toBe(true);
    expect(canOpen(['agenda'], CHATS)).toBe(true);
    expect(canOpen(['agenda'], `${CHATS}?session=abc`)).toBe(true);
    expect(canOpen(['moderator'], CHATS)).toBe(true);
    expect(ROLE_LABELS.agenda.covers).toMatch(/Session Chats/);
  });

  it('keeps Session Chats from the other roles', () => {
    for (const role of ['finance', 'sponsors', 'sponsorManager', 'checkin', 'reviews', 'trackOwner', 'learn'] as const) {
      expect(canOpen([role], CHATS)).toBe(false);
    }
  });

  it('gives Agenda Session Chats and no other moderator tool', () => {
    expect(canOpen(['agenda'], 'tools/moderator-tools/community-board')).toBe(false);
    expect(canOpen(['agenda'], 'tools/moderator-tools')).toBe(false);
  });

  it('keeps Gamification to owners', () => {
    expect(canOpen(['owner'], 'engagement/gamification')).toBe(true);
    for (const role of TEAM_ROLES.filter((r) => r !== 'owner')) {
      expect(canOpen([role], 'engagement/gamification')).toBe(false);
    }
  });

  it('lets Agenda run the chat switch from the session editor and Session Chats', () => {
    expect(
      canRunAction(['agenda'], [
        'app/(dash)/content/agenda-center/session-manager/[id]/page',
        'app/(dash)/tools/moderator-tools/session-chats/page',
      ]),
    ).toBe(true);
    expect(canRunAction(['moderator'], ['app/(dash)/tools/moderator-tools/session-chats/page'])).toBe(true);
    expect(canRunAction(['finance'], ['app/(dash)/tools/moderator-tools/session-chats/page'])).toBe(false);
  });
});
