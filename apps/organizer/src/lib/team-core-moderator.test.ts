import { describe, expect, it } from 'vitest';

import { ROLE_LABELS, TEAM_ROLES, canOpen, homeFor } from './team-core';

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

  it('lands on the community board', () => {
    expect(homeFor(['moderator'])).toBe('/tools/moderator-tools/community-board');
  });
});
