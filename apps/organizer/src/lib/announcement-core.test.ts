import { describe, expect, it } from 'vitest';

import {
  announcementCampaignId,
  audienceLabel,
  audienceMembers,
  audienceRecipients,
  wallClockLabel,
} from './announcement-core';
import { mergeAttendees } from './attendees-core';

const user = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  data: { email: `${id}@example.com`, name: id, visibleInDirectory: true, onboarded: true, ...extra },
});
const reg = (id: string, email: string, extra: Record<string, unknown> = {}) => ({
  id,
  data: { email, status: 'active' as const, ticketType: 'Main', ...extra },
});

// ada: VIP, in the app. bo: Main, no app. cy: VIP, cancelled, in the app.
// dee: staff with no ticket, in the app. demo: the shared login.
const rows = mergeAttendees(
  [user('ada'), user('cy'), user('dee'), user('demo', { demo: true })],
  [
    reg('reg_ada', 'ada@example.com', { ticketType: 'VIP', categoryId: 'press' }),
    reg('reg_bo', 'bo@example.com', { name: 'bo' }),
    reg('reg_cy', 'cy@example.com', { ticketType: 'VIP', status: 'cancelled' }),
    reg('reg_demo', 'demo@example.com', { demo: true, ticketType: 'Demo' }),
  ],
);
const listed = new Set(['ada']);

const names = (xs: { name: string }[]) => xs.map((x) => x.name).sort();

describe('audienceMembers', () => {
  it('everyone is every row', () => {
    expect(audienceMembers({ kind: 'everyone' }, rows, listed)).toHaveLength(rows.length);
  });

  it('by ticket type leaves out a cancelled ticket', () => {
    expect(names(audienceMembers({ kind: 'tickets', ticketTypes: ['VIP'] }, rows, listed))).toEqual(['ada']);
    expect(names(audienceMembers({ kind: 'tickets', ticketTypes: ['VIP', 'Main'] }, rows, listed))).toEqual(
      expect.arrayContaining(['ada', 'bo']),
    );
  });

  it('by category', () => {
    expect(names(audienceMembers({ kind: 'categories', categoryIds: ['press'] }, rows, listed))).toEqual(['ada']);
  });

  it('by segment uses the Segments screen’s own groups', () => {
    expect(names(audienceMembers({ kind: 'segment', segment: 'app:none' }, rows, listed))).toEqual(['bo']);
    expect(names(audienceMembers({ kind: 'segment', segment: 'dir:listed' }, rows, listed))).toEqual(['ada']);
    expect(audienceMembers({ kind: 'segment', segment: 'no:such' }, rows, listed)).toEqual([]);
  });
});

describe('audienceRecipients', () => {
  const vip = audienceMembers({ kind: 'tickets', ticketTypes: ['VIP', 'Main'] }, rows, listed);

  it('puts only signed-in people in the app list', () => {
    expect(audienceRecipients(vip, 'none').appUids).toEqual(['ada']);
    expect(audienceRecipients(vip, 'none').emails).toEqual([]);
  });

  it('emails everyone, or only those without the app', () => {
    expect(audienceRecipients(vip, 'all').emails.map((e) => e.email).sort()).toEqual([
      'ada@example.com',
      'bo@example.com',
    ]);
    expect(audienceRecipients(vip, 'no-app').emails.map((e) => e.email)).toEqual(['bo@example.com']);
  });

  it('never emails a cancelled ticket or the demo login, even sent to everyone', () => {
    const all = audienceRecipients(audienceMembers({ kind: 'everyone' }, rows, listed), 'all');
    const mailed = all.emails.map((e) => e.email);
    expect(mailed).not.toContain('cy@example.com');
    expect(mailed).not.toContain('demo@example.com');
    expect(new Set(mailed).size).toBe(mailed.length);
  });
});

describe('labels and ids', () => {
  it('names an audience', () => {
    expect(audienceLabel({ kind: 'everyone' })).toBe('Everyone in the app');
    expect(audienceLabel({ kind: 'tickets', ticketTypes: ['VIP', 'Main'] })).toBe('Ticket: VIP, Main');
    expect(audienceLabel({ kind: 'categories', categoryIds: ['press'] }, { categories: { press: 'Press' } })).toBe(
      'Category: Press',
    );
    expect(audienceLabel({ kind: 'segment', segment: 'app:none' })).toBe('Segment: app:none');
  });

  it('fixes the campaign id per announcement, in the shape the progress poller accepts', () => {
    const id = announcementCampaignId('q1');
    expect(id).toBe(announcementCampaignId('q1'));
    expect(id).not.toBe(announcementCampaignId('q2'));
    expect(id).toMatch(/^[a-z]+_[0-9a-f]{32}$/);
  });

  it('reads a wall clock aloud', () => {
    expect(wallClockLabel('2027-05-04T09:05')).toBe('May 4, 9:05 AM');
    expect(wallClockLabel('2027-05-04T12:30')).toBe('May 4, 12:30 PM');
    expect(wallClockLabel('2027-05-04T00:00')).toBe('May 4, 12:00 AM');
  });
});
