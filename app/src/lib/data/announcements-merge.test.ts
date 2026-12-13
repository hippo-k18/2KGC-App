import { describe, expect, it } from 'vitest';
import type { AnnouncementDoc, NotificationDoc, WithId } from '@kgc/shared';

import { mergeAnnouncements } from './announcements-merge';

const ts = (ms: number) => ({ toMillis: () => ms }) as unknown as AnnouncementDoc['createdAt'];

const wall = (id: string, ms: number): WithId<AnnouncementDoc> =>
  ({ id, eventId: 'kgc-2027', title: id, body: 'b', authorId: 'x', push: false, createdAt: ts(ms), updatedAt: ts(ms) }) as WithId<AnnouncementDoc>;

const notice = (id: string, ms: number, type: NotificationDoc['type'] = 'announcement'): WithId<NotificationDoc> =>
  ({ id, type, title: `t-${id}`, body: `body-${id}`, read: false, createdAt: ts(ms) }) as WithId<NotificationDoc>;

describe('mergeAnnouncements', () => {
  it('returns the event-wide list unchanged when nothing was targeted', () => {
    const list = [wall('a', 3), wall('b', 1)];
    expect(mergeAnnouncements(list, [])).toEqual(list);
  });

  it('interleaves targeted announcements by time, newest first', () => {
    const out = mergeAnnouncements([wall('a', 30), wall('b', 10)], [notice('ann_x', 20)]);
    expect(out.map((a) => a.id)).toEqual(['a', 'ann_x', 'b']);
    expect(out[1]).toMatchObject({ title: 't-ann_x', body: 'body-ann_x' });
  });

  it('ignores schedule notices', () => {
    const out = mergeAnnouncements([wall('a', 30)], [notice('n1', 40, 'agenda-change')]);
    expect(out.map((a) => a.id)).toEqual(['a']);
  });

  it('puts a notice with a pending timestamp first', () => {
    const pending = { ...notice('ann_p', 0), createdAt: null } as unknown as WithId<NotificationDoc>;
    const out = mergeAnnouncements([wall('a', 30)], [pending]);
    expect(out[0].id).toBe('ann_p');
  });
});
