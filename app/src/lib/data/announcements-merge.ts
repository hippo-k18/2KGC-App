import { EVENT_ID, type AnnouncementDoc, type NotificationDoc, type WithId } from '@kgc/shared';

/**
 * The event-wide announcements and the ones sent to a group this attendee is
 * in (T569), as one list, newest first.
 *
 * A targeted announcement arrives as a notice (`users/{uid}/notifications`,
 * type `announcement`) and is shaped here like any other announcement, so the
 * Home card, the Announcements screen and the in-app banner need no second
 * code path. Its id keeps the notice's `ann_` prefix, so it can never collide
 * with an event-wide one. Pure, so it is pinned by a test.
 */
export function mergeAnnouncements(
  wall: readonly WithId<AnnouncementDoc>[],
  notices: readonly WithId<NotificationDoc>[],
): WithId<AnnouncementDoc>[] {
  const targeted = notices
    .filter((n) => n.type === 'announcement')
    .map(
      (n): WithId<AnnouncementDoc> => ({
        id: n.id,
        eventId: EVENT_ID,
        title: n.title,
        body: n.body ?? '',
        authorId: '',
        push: false,
        createdAt: n.createdAt,
        updatedAt: n.createdAt,
      }),
    );
  if (targeted.length === 0) return [...wall];
  // A timestamp still pending on the server reads as null: newest, so first.
  const at = (a: WithId<AnnouncementDoc>) => a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
  return [...wall, ...targeted].sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id));
}
