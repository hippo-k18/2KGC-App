import { describe, expect, it } from 'vitest';

import {
  ANNOUNCEMENT_CLAIM_STALE_MS,
  ANNOUNCEMENT_MAX_ATTEMPTS,
  SCHEDULE_MAX_LEAD_MS,
  announcementNoticeId,
  isEmailMode,
  parseAnnouncementAudience,
  queueAction,
  scheduleProblem,
  wantsEmail,
} from './announcement-audience';

describe('parseAnnouncementAudience', () => {
  it('reads each kind, de-duplicated and sorted', () => {
    expect(parseAnnouncementAudience({ kind: 'everyone' })).toEqual({ kind: 'everyone' });
    expect(parseAnnouncementAudience({ kind: 'tickets', ticketTypes: ['VIP', ' Main ', 'VIP'] })).toEqual({
      kind: 'tickets',
      ticketTypes: ['Main', 'VIP'],
    });
    expect(parseAnnouncementAudience({ kind: 'categories', categoryIds: ['press'] })).toEqual({
      kind: 'categories',
      categoryIds: ['press'],
    });
    expect(parseAnnouncementAudience({ kind: 'segment', segment: 'app:none' })).toEqual({
      kind: 'segment',
      segment: 'app:none',
    });
  });

  it('refuses an empty pick and an unknown kind', () => {
    expect(parseAnnouncementAudience({ kind: 'tickets', ticketTypes: [] })).toHaveProperty('error');
    expect(parseAnnouncementAudience({ kind: 'categories' })).toHaveProperty('error');
    expect(parseAnnouncementAudience({ kind: 'segment', segment: '' })).toHaveProperty('error');
    expect(parseAnnouncementAudience({ kind: 'segment', segment: 'nonsense' })).toHaveProperty('error');
    expect(parseAnnouncementAudience({ kind: 'admins' })).toHaveProperty('error');
  });
});

describe('scheduleProblem', () => {
  const now = Date.UTC(2027, 4, 3, 12);
  it('wants at least two minutes and at most four months', () => {
    expect(scheduleProblem(now + 60_000, now)).toMatch(/two minutes/);
    expect(scheduleProblem(now - 60_000, now)).toMatch(/two minutes/);
    expect(scheduleProblem(now + 5 * 60_000, now)).toBeNull();
    expect(scheduleProblem(now + SCHEDULE_MAX_LEAD_MS + 1, now)).toMatch(/four months/);
    expect(scheduleProblem(Number.NaN, now)).toMatch(/Enter/);
  });
});

describe('queueAction', () => {
  const now = 1_000_000_000;
  it('sends a scheduled entry only once it is due', () => {
    expect(queueAction({ status: 'scheduled', sendAtMs: now + 1 }, now)).toBeNull();
    expect(queueAction({ status: 'scheduled', sendAtMs: now }, now)).toBe('send');
    expect(queueAction({ status: 'scheduled' }, now)).toBeNull();
  });

  it('retries a stale send, then gives up', () => {
    const stale = now - ANNOUNCEMENT_CLAIM_STALE_MS;
    expect(queueAction({ status: 'sending', claimedAtMs: now - 1000, attempts: 1 }, now)).toBeNull();
    expect(queueAction({ status: 'sending', claimedAtMs: stale, attempts: 1 }, now)).toBe('retry');
    expect(queueAction({ status: 'sending', claimedAtMs: stale, attempts: ANNOUNCEMENT_MAX_ATTEMPTS }, now)).toBe(
      'fail',
    );
  });

  it('leaves drafts, sent and failed alone', () => {
    for (const status of ['draft', 'sent', 'failed']) {
      expect(queueAction({ status, sendAtMs: 0, claimedAtMs: 0 }, now)).toBeNull();
    }
  });
});

describe('wantsEmail', () => {
  it('follows Whova’s three choices', () => {
    const app = { signedIn: true, email: 'a@x.test' };
    const noApp = { signedIn: false, email: 'b@x.test' };
    expect([wantsEmail('all', app), wantsEmail('all', noApp)]).toEqual([true, true]);
    expect([wantsEmail('no-app', app), wantsEmail('no-app', noApp)]).toEqual([false, true]);
    expect([wantsEmail('none', app), wantsEmail('none', noApp)]).toEqual([false, false]);
    expect(wantsEmail('all', { signedIn: false })).toBe(false);
  });

  it('checks a mode', () => {
    expect(isEmailMode('no-app')).toBe(true);
    expect(isEmailMode('sms')).toBe(false);
  });
});

it('keys a notice by the announcement', () => {
  expect(announcementNoticeId('abc')).toBe('ann_abc');
});
