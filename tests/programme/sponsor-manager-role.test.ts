/**
 * The Sponsor manager role (T523): the Sponsor Center and nothing else.
 *
 * The dashboard writes with the Admin SDK, so `firestore.rules` is not under
 * it; these path rules (`team-core.ts`, enforced by `requireOrganizer()`) are
 * the whole boundary between a sponsor manager and the rest of the event. A
 * server action is admitted only when a screen the role may open imports it,
 * which is what stops the action ids of other screens being replayed.
 *
 * Run with: npm test
 */
import { describe, expect, it } from 'vitest';
import { NAV, allPaths } from '../../apps/organizer/src/lib/nav';
import {
  ROLE_LABELS,
  canExport,
  canOpen,
  canRunAction,
  homeFor,
  parseRoles,
  seesEventStats,
} from '../../apps/organizer/src/lib/team-core';

const SM = ['sponsorManager'] as const;
const CENTER = 'content/sponsor-center';

describe('a sponsor manager', () => {
  it('is a role an owner can tick, with a plain label', () => {
    expect(parseRoles(['sponsorManager'])).toEqual(['sponsorManager']);
    expect(ROLE_LABELS.sponsorManager.label).toBe('Sponsor manager');
  });

  it('lands on Sponsor Manager', () => {
    expect(homeFor([...SM])).toBe(`/${CENTER}/sponsor-manager`);
  });

  it('opens every Sponsor Center screen', () => {
    for (const p of allPaths(NAV).filter((p) => p === CENTER || p.startsWith(`${CENTER}/`))) {
      expect(canOpen([...SM], p), p).toBe(true);
    }
  });

  it('opens nothing outside the Sponsor Center', () => {
    const outside = allPaths(NAV).filter((p) => !(p === CENTER || p.startsWith(`${CENTER}/`)));
    expect(outside.length).toBeGreaterThan(100);
    for (const p of outside) expect(canOpen([...SM], p), p).toBe(false);
  });

  it('cannot open the screens that hold other people\'s data, named one by one', () => {
    for (const p of [
      'attendees/admin-settings',
      'attendees/manage-attendees/attendees',
      'tickets/orders-and-transactions/sponsor-orders',
      'tickets/sponsor-ticket-setup/sponsor-tickets',
      'content/agenda-center/session-manager',
      'content/exhibitor-center/exhibitor-manager',
      'engagement/announcements',
      'content/call-for-speakers-abstracts/submissions',
      'content/learn-page',
      'marketing/event-webpages/sponsor-webpage/sponsor-list',
    ]) {
      expect(canOpen([...SM], p), p).toBe(false);
    }
  });

  it('runs the sponsor area actions, and not the Session Manager\'s, the refund or Admin Settings\' ones', () => {
    expect(canRunAction([...SM], [`app/(dash)/${CENTER}/sponsor-manager/page`])).toBe(true);
    expect(canRunAction([...SM], ['app/(dash)/content/agenda-center/session-manager/[id]/page'])).toBe(false);
    expect(canRunAction([...SM], ['app/(dash)/tickets/orders-and-transactions/attendee-orders/page'])).toBe(false);
    expect(canRunAction([...SM], ['app/(dash)/attendees/admin-settings/page'])).toBe(false);
    expect(canRunAction([...SM], ['app/(dash)/engagement/announcements/page'])).toBe(false);
  });

  it('downloads the sponsor list and nothing else', () => {
    expect(canExport([...SM], 'sponsors')).toBe(true);
    expect(canExport([...SM], 'sponsor-report')).toBe(true);
    for (const k of ['attendees', 'orders', 'sessions', 'speakers', 'checked-in', 'cfp-submissions']) {
      expect(canExport([...SM], k), k).toBe(false);
    }
  });

  it('does not see the ticket and attendee totals in the masthead', () => {
    expect(seesEventStats([...SM])).toBe(false);
    expect(seesEventStats(['sponsorManager', 'finance'])).toBe(true);
  });

  it('the older Sponsors role is unchanged, and Agenda still keeps out of the Sponsor Center', () => {
    expect(canOpen(['sponsors'], 'content/exhibitor-center/exhibitor-manager')).toBe(true);
    expect(canOpen(['agenda'], `${CENTER}/sponsor-manager`)).toBe(false);
    expect(canOpen(['agenda'], 'content/agenda-center/session-manager')).toBe(true);
  });
});
