import { createHash } from 'node:crypto';
import { wantsEmail, type AnnouncementAudience, type AnnouncementEmailMode } from '@kgc/shared';
import type { AttendeeRow } from './attendees-core';
import { dedupeByEmail, type BulkRecipient } from './send-jobs-core';
import { allSegments, segmentFamilies } from './segments-core';

/**
 * Who a targeted announcement reaches (T569), with no Firestore handle.
 *
 * The audience is resolved from the attendee list when the announcement is
 * sent, not when it is written, so a scheduled send to "VIP ticket holders"
 * reaches the people holding VIP at that moment. The rows are the same ones
 * the Attendees and Segments screens list (`mergeAttendees`), so the count on
 * the form and the people reached cannot drift apart.
 */

/** A ticket that was cancelled or passed to someone else: no longer theirs. */
const gone = (r: AttendeeRow) => r.registrationStatus === 'cancelled' || r.registrationStatus === 'transferred';

/** Who is in the audience: rows from the attendee list. */
export function audienceMembers(
  audience: AnnouncementAudience,
  rows: readonly AttendeeRow[],
  listed: ReadonlySet<string>,
): AttendeeRow[] {
  const live = (r: AttendeeRow) => !gone(r);
  switch (audience.kind) {
    case 'everyone':
      return [...rows];
    case 'tickets': {
      const names = new Set(audience.ticketTypes);
      return rows.filter((r) => live(r) && r.ticketType !== undefined && names.has(r.ticketType));
    }
    case 'categories': {
      const ids = new Set(audience.categoryIds);
      return rows.filter((r) => live(r) && r.categoryId !== undefined && ids.has(r.categoryId));
    }
    case 'segment': {
      const seg = allSegments(segmentFamilies([...rows], listed)).find((s) => s.key === audience.segment);
      return seg ? seg.members : [];
    }
  }
}

export interface AudienceRecipients {
  /** App accounts that get it in the app (and by push, if chosen). */
  appUids: string[];
  /** Addresses to email, one per address, under the chosen email mode. */
  emails: BulkRecipient[];
}

/**
 * The two delivery lists for an audience.
 *
 * Nobody with a cancelled or transferred ticket is emailed, and the shared demo login is
 * never emailed (it is not a person). For `everyone`, the in-app list is every
 * app account, which is what `announcements/{id}` reaches anyway.
 */
export function audienceRecipients(
  members: readonly AttendeeRow[],
  email: AnnouncementEmailMode,
): AudienceRecipients {
  const appUids = [...new Set(members.filter((m) => m.signedIn && m.uid).map((m) => m.uid as string))];
  const emails = dedupeByEmail(
    members
      .filter((m) => !gone(m) && !m.demo)
      .filter((m) => wantsEmail(email, { signedIn: m.signedIn, email: m.email }))
      .map((m) => ({ email: m.email, name: m.name })),
  );
  return { appUids, emails };
}

/** What the tables call an audience, in words. */
export function audienceLabel(
  audience: AnnouncementAudience,
  names: { categories?: Readonly<Record<string, string>>; segments?: Readonly<Record<string, string>> } = {},
): string {
  switch (audience.kind) {
    case 'everyone':
      return 'Everyone in the app';
    case 'tickets':
      return `Ticket: ${audience.ticketTypes.join(', ')}`;
    case 'categories':
      return `Category: ${audience.categoryIds.map((id) => names.categories?.[id] ?? id).join(', ')}`;
    case 'segment':
      return `Segment: ${names.segments?.[audience.segment] ?? audience.segment}`;
  }
}

/**
 * The bulk-send campaign id for one announcement's email. Fixed per
 * announcement, so a retried send resumes the same campaign and `emailLog`
 * keeps anybody from getting it twice. Shaped like the other campaign ids
 * (`kind_32hex`) so the progress poller accepts it.
 */
export function announcementCampaignId(queueId: string): string {
  return `ann_${createHash('sha256').update(`announcement\u0000${queueId}`).digest('hex').slice(0, 32)}`;
}

/** "May 4, 9:30 AM ET" from a wall clock in the event zone. */
export function wallClockLabel(local: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return local;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = Number(m[4]);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${hour}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
}
