import Link from 'next/link';
import { requireOrganizer } from '@/lib/auth';
import { listTopicsForModeration } from '@/lib/moderation';
import { ROUTES } from '@/lib/nav';
import { dayOfInstant } from '@/lib/time';
import { EmptyState, PageHeader, Panel, StatTiles, Tag } from '../../../ui';

export const dynamic = 'force-dynamic';

/**
 * Engagement › Community › Discussion Topics.
 *
 * Since T541 the topics are the attendees' own: they type one when they post,
 * or start one with New topic, and there is no built-in list. This screen
 * lists them as the app does, pinned first and then by activity. Renaming,
 * pinning, hiding and deleting are on Moderator Tools › Community Board, the
 * one place that changes the board.
 */
export default async function DiscussionTopicsPage() {
  await requireOrganizer();
  const topics = await listTopicsForModeration();
  const visible = topics.filter((t) => t.status === 'visible');
  const posts = topics.reduce((n, t) => n + t.posts, 0);

  return (
    <>
      <PageHeader
        title="Discussion Topics"
        info={
          <>
            <strong>Attendee-made</strong>
            <p>
              Attendees create topics as they post. Pin, rename, hide or delete them on the
              Community Board moderation page.
            </p>
          </>
        }
        tags={<Tag color="blue">{visible.length} live</Tag>}
        links={[
          <Link key="m" href={`${ROUTES.moderateBoard}?view=topics`}>
            Manage topics
          </Link>,
          <Link key="a" href={ROUTES.announcements}>
            Announcements
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          { label: 'Topics', value: topics.length, sub: `${topics.length - visible.length} hidden` },
          { label: 'Pinned', value: topics.filter((t) => t.pinned).length },
          { label: 'Posts in topics', value: posts },
          { label: 'People who started one', value: new Set(topics.map((t) => t.createdBy)).size },
        ]}
      />

      <Panel>
        {topics.length === 0 ? (
          <EmptyState>
            <p className="empty-title">No topics yet</p>
          </EmptyState>
        ) : (
          <table className="whova-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Topic</th>
                <th style={{ width: 70 }}>Posts</th>
                <th style={{ width: 160 }}>Started by</th>
                <th style={{ width: 100 }}>Active</th>
              </tr>
            </thead>
            <tbody>
              {topics.map((t) => (
                <tr key={t.id} style={{ opacity: t.status === 'visible' ? 1 : 0.6 }}>
                  <td>
                    {t.pinned && (
                      <Tag color="blue" small>
                        pinned
                      </Tag>
                    )}{' '}
                    {t.status !== 'visible' && (
                      <Tag color="red" fill="outline" small>
                        {t.status}
                      </Tag>
                    )}{' '}
                    <strong>{t.title}</strong>
                    {t.description && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {t.description}
                      </div>
                    )}
                  </td>
                  <td>{t.posts}</td>
                  <td>{t.creatorName}</td>
                  <td>{dayOfInstant(t.activeAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </>
  );
}
