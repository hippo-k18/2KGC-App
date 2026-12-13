/**
 * Who may run which messaging action (T523, after the T525 gate).
 *
 * The path guard in `requireAccess()` admits a server action when any page the
 * person can open imports it. A page that imports a whole actions module
 * therefore opens every action in it: Message Sponsors once let a Sponsor
 * manager send desk messages as "KGC Conference Desk" and mail every speaker.
 * So each messaging action also checks, inside itself, that the person can
 * open the screen the action belongs to. Pure, so the table is pinned by
 * `messaging-access.test.ts`.
 */
import type { TeamRole } from '@kgc/shared';
import type { AudienceId } from './messaging';
import { canOpen } from './team-core';

/** The screen that sends to each audience. Sending needs that screen. */
export const AUDIENCE_SCREEN: Record<AudienceId, string> = {
  speakers: 'content/speaker-center/message-speakers',
  sponsors: 'content/sponsor-center/message-sponsors',
  exhibitors: 'content/exhibitor-center/message-exhibitors',
};

/** Direct Messages, where the conference desk writes and reads. */
export const DESK_SCREEN = 'messaging';

/** Ticket Marketing's email campaigns, the other kind of background send. */
export const CAMPAIGN_SCREEN = 'tickets/ticket-marketing/email-campaign';

/** Engagement › Announcements, which emails announcements in the background (T569). */
export const ANNOUNCEMENT_SCREEN = 'engagement/announcements';

export const NOT_YOURS = 'Your role cannot send this message. Nothing was sent.';

export function canMessageAudience(roles: readonly TeamRole[], audience: string): boolean {
  // Own keys only: `constructor` and friends are not audiences.
  if (!Object.hasOwn(AUDIENCE_SCREEN, audience)) return false;
  return canOpen(roles, AUDIENCE_SCREEN[audience as AudienceId]);
}

export function canUseDesk(roles: readonly TeamRole[]): boolean {
  return canOpen(roles, DESK_SCREEN);
}

/** A background send's progress: only for someone who could have started it. */
export function canReadSendJob(
  roles: readonly TeamRole[],
  job: { kind: 'campaign' | 'message' | 'announcement'; audience: string },
): boolean {
  if (job.kind === 'announcement') return canOpen(roles, ANNOUNCEMENT_SCREEN);
  return job.kind === 'message' ? canMessageAudience(roles, job.audience) : canOpen(roles, CAMPAIGN_SCREEN);
}
