import type { TeamRole } from '@kgc/shared';
import { describe, expect, it } from 'vitest';
import { canMessageAudience, canReadSendJob, canUseDesk } from './messaging-access';

const r = (...roles: TeamRole[]) => roles;

describe('messaging actions check their own role (T525)', () => {
  it('a Sponsor manager may send to sponsors and nobody else, and never as the desk', () => {
    const roles = r('sponsorManager');
    expect(canMessageAudience(roles, 'sponsors')).toBe(true);
    expect(canMessageAudience(roles, 'speakers')).toBe(false);
    expect(canMessageAudience(roles, 'exhibitors')).toBe(false);
    expect(canUseDesk(roles)).toBe(false);
  });

  it('the older sponsors role keeps sponsors and exhibitors, and loses speakers and the desk', () => {
    const roles = r('sponsors');
    expect(canMessageAudience(roles, 'sponsors')).toBe(true);
    expect(canMessageAudience(roles, 'exhibitors')).toBe(true);
    expect(canMessageAudience(roles, 'speakers')).toBe(false);
    expect(canUseDesk(roles)).toBe(false);
  });

  it('the agenda role messages speakers but not sponsors', () => {
    expect(canMessageAudience(r('agenda'), 'speakers')).toBe(true);
    expect(canMessageAudience(r('agenda'), 'sponsors')).toBe(false);
  });

  it('the owner may do all of it', () => {
    for (const a of ['speakers', 'sponsors', 'exhibitors']) expect(canMessageAudience(r('owner'), a)).toBe(true);
    expect(canUseDesk(r('owner'))).toBe(true);
  });

  it('an unknown or inherited audience name opens nothing', () => {
    expect(canMessageAudience(r('owner'), 'everyone')).toBe(false);
    expect(canMessageAudience(r('sponsorManager'), 'constructor')).toBe(false);
    expect(canMessageAudience(r('sponsorManager'), '__proto__')).toBe(false);
  });

  it('send progress is readable only by someone who could have started the send', () => {
    const roles = r('sponsorManager');
    expect(canReadSendJob(roles, { kind: 'message', audience: 'sponsors' })).toBe(true);
    expect(canReadSendJob(roles, { kind: 'message', audience: 'speakers' })).toBe(false);
    expect(canReadSendJob(roles, { kind: 'campaign', audience: 'list_1' })).toBe(false);
    expect(canReadSendJob(r('finance'), { kind: 'campaign', audience: 'list_1' })).toBe(true);
  });

  it('an announcement email is readable only by someone who can open Announcements (T569)', () => {
    expect(canReadSendJob(r('owner'), { kind: 'announcement', audience: 'announcement' })).toBe(true);
    expect(canReadSendJob(r('sponsorManager'), { kind: 'announcement', audience: 'announcement' })).toBe(false);
    expect(canReadSendJob(r('finance'), { kind: 'announcement', audience: 'announcement' })).toBe(false);
  });
});
