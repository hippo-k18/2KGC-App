import Link from 'next/link';
import { COMMUNITY_CATEGORY_LABEL as CATEGORY_LABEL, TOPIC_DESCRIPTION_MAX, TOPIC_TITLE_MAX } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import {
  contentStatusLabel,
  listBoardForModeration,
  listTopicsForModeration,
  type ModeratedPost,
  type ModeratedTopic,
} from '@/lib/moderation';
import { ROUTES } from '@/lib/nav';
import { dayOfInstant } from '@/lib/time';
import { ConfirmButton } from '../../../form';
import { Banner, EmptyState, GapPanel, PageHeader, Panel, StatTiles, Tabs, Tag } from '../../../ui';
import {
  deletePostAction,
  deleteReplyAction,
  deleteTopicAction,
  moderatePostAction,
  moderateReplyAction,
  moderateTopicAction,
  pinTopicAction,
  renameTopicAction,
} from './actions';

export const dynamic = 'force-dynamic';

/**
 * Tools › Moderator Tools › Community Board.
 *
 * `gaps.ts` said this "would matter the first time it matters", which is the
 * right way to think about a moderation queue: it is worth nothing for months
 * and then it is the only screen anybody cares about, usually within an hour of
 * doors opening.
 *
 * ── Rendered as content, not as a table ─────────────────────────────────────
 *
 * Every other list screen here is a `whova-table`. This one shows posts in full
 * with their replies nested underneath, because moderation is a *reading* task
 * — the decision needs the whole post and the thread around it, and a truncated
 * cell is exactly how the wrong thing gets hidden.
 *
 * ── Hide is reversible and says so ──────────────────────────────────────────
 *
 * Nothing here deletes. A hidden post keeps its replies, keeps the counters
 * that derive from it, and — when it was hidden for being abusive — remains the
 * evidence a code-of-conduct process needs.
 *
 * ── Topics (T541) ───────────────────────────────────────────────────────────
 *
 * Attendees make the topics, by typing one when they post or with New topic.
 * The Topics tab is where organizers rename, pin, hide and delete them. A
 * post's tag is its topic's name as the app shows it; a post from before
 * topics shows its old category name, and a post with neither says so.
 */

/** The tag a post carries here: its topic, its old category, or "No topic". */
function topicTag(category: string, topics: ReadonlyMap<string, ModeratedTopic>): string {
  if (!category) return 'No topic';
  return topics.get(category)?.title ?? CATEGORY_LABEL[category as keyof typeof CATEGORY_LABEL] ?? category;
}

function PostCard({ post, topics }: { post: ModeratedPost; topics: ReadonlyMap<string, ModeratedTopic> }) {
  const hidden = post.status !== 'visible';
  const removed = post.status === 'removed';

  return (
    <div
      style={{
        border: '1px solid var(--hairline)',
        borderRadius: 4,
        marginBottom: 14,
        opacity: hidden ? 0.65 : 1,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          alignItems: 'center',
          background: hidden ? 'var(--surface-alt)' : 'transparent',
          borderBottom: '1px solid var(--hairline)',
          display: 'flex',
          gap: 10,
          padding: '10px 14px',
        }}
      >
        <Tag color="blue" small>
          {topicTag(post.category, topics)}
        </Tag>
        <strong style={{ fontSize: 14 }}>{post.title}</strong>
        {hidden && (
          <Tag color="red" fill="outline" small>
            {contentStatusLabel(post.status)}
            {post.removedAt ? ` ${dayOfInstant(post.removedAt)}` : ''}
          </Tag>
        )}
        <span style={{ flex: 1 }} />
        <span className="muted" style={{ fontSize: 11 }}>
          {post.authorName} · {dayOfInstant(post.createdAt)}
        </span>

        {/* Its author deleted it, so there is nothing to hide or put back (T611). */}
        {!removed && (
        <form action={moderatePostAction}>
          <input type="hidden" name="id" value={post.id} />
          <input type="hidden" name="status" value={hidden ? 'visible' : 'hidden'} />
          <button
            type="submit"
            className="mod-action"
            style={{
              background: 'none',
              border: 0,
              color: hidden ? 'var(--link)' : 'var(--danger, #b3352c)',
              cursor: 'pointer',
              fontSize: 12,
              margin: '-10px -6px',
              padding: '10px 6px',
            }}
          >
            {hidden ? 'Restore' : 'Hide'}
          </button>
        </form>
        )}

        {/*
          Delete is offered only on an already-hidden post. Hiding first is one
          click and it takes the post out of the app immediately, so the
          irreversible action never has to be the fast one — and by the time
          somebody reaches for it they have already looked at the thread twice.
        */}
        {hidden && (
          <ConfirmButton
            action={deletePostAction}
            hidden={{ id: post.id }}
            label="Delete"
            confirmLabel="Delete permanently"
            confirmPhrase="delete"
          >
            Deletes this post and its {post.replies.length}{' '}
            {post.replies.length === 1 ? 'reply' : 'replies'}. This cannot be undone. The text and
            the author are kept in the audit log.
          </ConfirmButton>
        )}
      </div>

      <div style={{ fontSize: 13, lineHeight: 1.6, padding: '12px 14px', whiteSpace: 'pre-wrap' }}>
        {post.body}
      </div>

      {post.replies.length > 0 && (
        <div style={{ borderTop: '1px solid var(--hairline)', padding: '4px 14px 10px 28px' }}>
          {post.replies.map((r) => {
            const rHidden = r.status !== 'visible';
            return (
              <div
                key={r.id}
                style={{
                  alignItems: 'flex-start',
                  borderBottom: '1px solid var(--hairline)',
                  display: 'flex',
                  gap: 10,
                  opacity: rHidden ? 0.6 : 1,
                  padding: '8px 0',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="muted" style={{ fontSize: 11 }}>
                    {r.authorName} · {dayOfInstant(r.createdAt)}
                    {rHidden && (
                      <>
                        {' '}
                        <Tag color="red" fill="outline" small>
                          {contentStatusLabel(r.status)}
                        </Tag>
                      </>
                    )}
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {r.body}
                  </div>
                </div>
                {/*
                  Replies are moderated on their own. The common case is a fine
                  post with one abusive reply under it, and hiding the whole
                  thread to deal with that punishes everyone else on it.
                */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {r.status !== 'removed' && (
                  <form action={moderateReplyAction}>
                    <input type="hidden" name="postId" value={r.postId} />
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="status" value={rHidden ? 'visible' : 'hidden'} />
                    <button
                      type="submit"
                      className="mod-action"
                      style={{
                        background: 'none',
                        border: 0,
                        color: rHidden ? 'var(--link)' : 'var(--danger, #b3352c)',
                        cursor: 'pointer',
                        fontSize: 11,
                        margin: '-10px -6px',
                        padding: '10px 6px',
                      }}
                    >
                      {rHidden ? 'Restore' : 'Hide'}
                    </button>
                  </form>
                  )}
                  {rHidden && (
                    <ConfirmButton
                      action={deleteReplyAction}
                      hidden={{ postId: r.postId, id: r.id }}
                      label="Delete"
                      confirmLabel="Delete permanently"
                      confirmPhrase="delete"
                      width={280}
                    >
                      Deletes this reply. This cannot be undone. The text and the author stay in
                      the audit log.
                    </ConfirmButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default async function ModerateCommunityBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  await requireOrganizer();
  const { view } = await searchParams;
  const posts = await listBoardForModeration();
  const topics = await listTopicsForModeration(posts);
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const hiddenTopics = topics.filter((t) => t.status !== 'visible');

  const hiddenPosts = posts.filter((p) => p.status === 'hidden');
  const hiddenReplies = posts.flatMap((p) => p.replies.filter((r) => r.status === 'hidden'));
  // Taken down by the people who wrote them (T611), kept here to be read.
  const removedPosts = posts.filter((p) => p.status === 'removed');
  const removedReplies = posts.flatMap((p) => p.replies.filter((r) => r.status === 'removed'));
  const shown = view === 'hidden' ? hiddenPosts : view === 'deleted' ? removedPosts : posts;


  return (
    <>
      <PageHeader
        title="Community Board"
        tags={
          hiddenPosts.length + hiddenReplies.length > 0 ? (
            <Tag color="orange" fill="outline">
              {hiddenPosts.length + hiddenReplies.length} hidden
            </Tag>
          ) : (
            <Tag color="green" fill="outline">
              nothing hidden
            </Tag>
          )
        }
        links={[
          <Link key="a" href={ROUTES.announcements}>
            Announcements
          </Link>,
          <Link key="q" href={ROUTES.qaManager}>
            Session Q&amp;A Manager
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          { label: 'Posts', value: posts.length, sub: `${hiddenPosts.length} hidden, ${removedPosts.length} deleted by author` },
          {
            label: 'Replies',
            value: posts.reduce((n, p) => n + p.replies.length, 0),
            sub: `${hiddenReplies.length} hidden, ${removedReplies.length} deleted by author`,
          },
          {
            label: 'Topics',
            value: topics.length,
            sub: `${topics.filter((t) => t.pinned).length} pinned, ${hiddenTopics.length} hidden`,
          },
        ]}
      />

      {/*
        This one stays a Banner. It is not a caveat about the software — it
        tells a moderator what the button in front of them is about to do, at
        the moment they are deciding whether to press it, and the difference
        between hide and delete is the whole decision.
      */}
      <Banner kind="info">
        <strong>Hide takes a post, a reply or a topic out of the app immediately and keeps it.</strong>{' '}
        Restore is one click and the replies survive. <strong>Delete</strong> appears once a post
        is hidden and is irreversible. The text stays only in the audit log. A hidden or deleted
        topic&apos;s posts stay on the board with no topic. A post or reply its author deleted is out of
        the app for good and stays here for you to read.
      </Banner>

      <Tabs
        tabs={[
          { label: `All posts (${posts.length})`, href: '?', active: view !== 'hidden' && view !== 'deleted' && view !== 'topics' },
          { label: `Hidden (${hiddenPosts.length})`, href: '?view=hidden', active: view === 'hidden' },
          { label: `Deleted by author (${removedPosts.length})`, href: '?view=deleted', active: view === 'deleted' },
          { label: `Topics (${topics.length})`, href: '?view=topics', active: view === 'topics' },
        ]}
      />

      {view === 'topics' ? (
        <TopicsPanel topics={topics} />
      ) : (
      <Panel>
        {shown.length === 0 ? (
          <EmptyState>
            <p className="empty-title">{view === 'hidden' ? 'No hidden posts' : view === 'deleted' ? 'No posts deleted by their author' : 'No posts yet'}</p>
          </EmptyState>
        ) : (
          shown.map((p) => <PostCard key={p.id} post={p} topics={topicById} />)
        )}
      </Panel>
      )}

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>Banning an author.</strong> Hiding content does not stop the person posting
            again. Attendees can block someone for themselves, and reports arrive on{' '}
            <Link href={ROUTES.communityReports}>Engagement › Community › Reports</Link>, but there is
            no event-wide ban.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}

const linkButton = (color: string) =>
  ({
    background: 'none',
    border: 0,
    color,
    cursor: 'pointer',
    fontSize: 12,
    padding: '4px 6px',
  }) as const;

/**
 * Every topic people have made (T541), pinned first and then by activity,
 * as the app lists them, with the four things an organizer can do to one.
 */
function TopicsPanel({ topics }: { topics: ModeratedTopic[] }) {
  return (
    <Panel>
      {topics.length === 0 ? (
        <EmptyState>
          <p className="empty-title">No topics yet</p>
          <p className="muted">Attendees create topics when they post. They appear here.</p>
        </EmptyState>
      ) : (
        <table className="whova-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th style={{ minWidth: 420 }}>Topic</th>
              <th style={{ width: 70 }}>Posts</th>
              <th style={{ width: 120 }}>Started by</th>
              <th style={{ width: 90 }}>Active</th>
              <th style={{ width: 190 }} />
            </tr>
          </thead>
          <tbody>
            {topics.map((t) => {
              const hidden = t.status !== 'visible';
              return (
                <tr key={t.id} style={{ opacity: hidden ? 0.6 : 1 }}>
                  <td>
                    <form action={renameTopicAction} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <input type="hidden" name="id" value={t.id} />
                      <div style={{ alignItems: 'center', display: 'flex', gap: 6 }}>
                        {t.pinned && (
                          <Tag color="blue" small>
                            pinned
                          </Tag>
                        )}
                        {hidden && (
                          <Tag color="red" fill="outline" small>
                            {t.status}
                          </Tag>
                        )}
                        <input
                          name="title"
                          defaultValue={t.title}
                          maxLength={TOPIC_TITLE_MAX}
                          aria-label={`Name of ${t.title}`}
                          style={{ flex: 1, fontSize: 13, fontWeight: 600 }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          name="description"
                          defaultValue={t.description}
                          maxLength={TOPIC_DESCRIPTION_MAX}
                          placeholder="Description (optional)"
                          aria-label={`Description of ${t.title}`}
                          style={{ flex: 1, fontSize: 12 }}
                        />
                        <button type="submit" className="whova-btn-main" style={{ fontSize: 12, padding: '2px 10px' }}>
                          Rename
                        </button>
                      </div>
                    </form>
                  </td>
                  <td>{t.posts}</td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {t.creatorName}
                  </td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {dayOfInstant(t.activeAt)}
                  </td>
                  <td>
                    <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                      <form action={pinTopicAction}>
                        <input type="hidden" name="id" value={t.id} />
                        <input type="hidden" name="pinned" value={t.pinned ? 'false' : 'true'} />
                        <button type="submit" className="mod-action" style={linkButton('var(--link)')}>
                          {t.pinned ? 'Unpin' : 'Pin'}
                        </button>
                      </form>
                      <form action={moderateTopicAction}>
                        <input type="hidden" name="id" value={t.id} />
                        <input type="hidden" name="status" value={hidden ? 'visible' : 'hidden'} />
                        <button
                          type="submit"
                          className="mod-action"
                          style={linkButton(hidden ? 'var(--link)' : 'var(--danger, #b3352c)')}
                        >
                          {hidden ? 'Restore' : 'Hide'}
                        </button>
                      </form>
                      <ConfirmButton
                        action={deleteTopicAction}
                        hidden={{ id: t.id }}
                        label="Delete"
                        confirmLabel="Delete topic"
                        confirmPhrase="delete"
                        width={280}
                      >
                        Deletes the topic &ldquo;{t.title}&rdquo;. Its {t.posts}{' '}
                        {t.posts === 1 ? 'post stays' : 'posts stay'} on the board with no topic. The
                        name is free to be used again.
                      </ConfirmButton>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
