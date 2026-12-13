import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireOrganizer } from '@/lib/auth';
import { ROUTES } from '@/lib/nav';
import {
  listChatSessions,
  listMutes,
  readSessionChat,
  userNames,
  type ChatSessionRow,
} from '@/lib/session-chat';
import { BADGE_LABEL, muteScopeLabel, type ChatRow, type MuteState } from '@/lib/session-chat-core';
import { isDocId } from '@/lib/team-core';
import { clockOf, dayLabel, stampOfInstant } from '@/lib/time';
import { ConfirmButton } from '../../../form';
import { EmptyState, PageHeader, Panel, StatTiles, Table, Tag } from '../../../ui';
import {
  deleteChatMessageAction,
  hideChatMessageAction,
  muteChatUserAction,
} from './actions';
import { ChatSwitch } from './chat-switch';
import { LiveRefresh } from './live-refresh';

export const dynamic = 'force-dynamic';

/**
 * Tools › Moderator Tools › Session Chats (T555).
 *
 * Whova's session chat is the live text channel beside a session and its
 * stream; this is where a moderator watches it. Without a session chosen the
 * page lists every session with its chat state and counts; with one
 * (`?session=`) it shows that chat newest first and asks for the page again
 * every three seconds (`LiveRefresh`), since the dashboard has no Firebase
 * client to listen with.
 *
 * Hide is the fast, reversible action: the message leaves every attendee's
 * chat at once and stays here, greyed. Delete asks first, and the audit entry
 * keeps the text. Muting stops a person posting, in this session or in every
 * session, and the app shows them why. Opened by owners, the Agenda role and
 * the Community moderator (`team-core.ts`).
 */
export default async function ModerateSessionChatsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();
  const sp = await searchParams;
  const chosen = typeof sp.session === 'string' && isDocId(sp.session) ? sp.session : '';

  const [sessions, names, mutes] = await Promise.all([listChatSessions(), userNames(), listMutes()]);
  const titles = new Map(sessions.map((s) => [s.id, s.title]));
  const view = chosen ? await readSessionChat(chosen, names, mutes) : null;

  const header = (
    <PageHeader
      title="Session Chats"
      info={
        <>
          <strong>Live chat beside each session</strong>
          <p>
            Attendees who can watch a session can chat in it. Hidden messages disappear from the app
            straight away. Muted people can read but not post.
          </p>
        </>
      }
      links={[
        <Link key="q" href="/tools/moderator-tools/moderate-session-qanda">
          Session Q&amp;A
        </Link>,
        <Link key="b" href={ROUTES.moderateBoard}>
          Community Board
        </Link>,
        <Link key="s" href={ROUTES.streamingSetup}>
          Streaming Setup
        </Link>,
      ]}
    />
  );

  if (chosen && view) {
    return (
      <>
        {header}
        <SessionPicker sessions={sessions} chosen={chosen} />
        <Panel>
          <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <h2 className="section-header" style={{ margin: 0 }}>
              {view.session.title}
            </h2>
            <Tag color={view.session.chatOn ? 'green' : 'grey'} small>
              {view.session.chatOn ? 'Chat on' : 'Chat off'}
            </Tag>
            <span style={{ flex: 1 }} />
            <LiveRefresh />
            <ChatSwitch sessionId={view.session.id} on={view.session.chatOn} />
          </div>
          <p className="body-2 muted" style={{ marginBottom: 0 }}>
            {[
              view.session.startsAtLocal
                ? `${dayLabel(view.session.startsAtLocal.slice(0, 10))} · ${clockOf(view.session.startsAtLocal)}`
                : '',
              view.session.roomName,
              `${view.rows.length}${view.truncated ? '+' : ''} ${view.rows.length === 1 ? 'message' : 'messages'}`,
              `${view.rows.filter((r) => r.hidden).length} hidden`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {!view.session.chatOn && (
            <p className="body-2" style={{ marginBottom: 0 }}>
              Chat is off for this session. Attendees can read what was said but cannot post.
            </p>
          )}
        </Panel>

        <Panel>
          <div data-live-list>
            {view.rows.length === 0 ? (
              <EmptyState compact>
                <p className="empty-title">No messages yet</p>
                <p className="empty-sub">New messages show up here within a few seconds.</p>
              </EmptyState>
            ) : (
              view.rows.map((r) => (
                <MessageRow key={r.id} row={r} sessionId={view.session.id} timeZone={view.session.timeZone} />
              ))
            )}
            {view.truncated && (
              <p className="body-2 muted" style={{ marginBottom: 0, marginTop: 12 }}>
                Showing the newest {view.rows.length} messages.
              </p>
            )}
          </div>
        </Panel>

        <MutedPanel mutes={mutes} names={names} titles={titles} sessionId={view.session.id} />
      </>
    );
  }

  const chatOn = sessions.filter((s) => s.chatOn).length;
  const messages = sessions.reduce((n, s) => n + s.messages, 0);
  const hidden = sessions.reduce((n, s) => n + s.hidden, 0);

  return (
    <>
      {header}
      {chosen && !view && (
        <Panel>
          <p className="body-2" style={{ margin: 0 }}>
            That session was not found. Pick one below.
          </p>
        </Panel>
      )}
      <StatTiles
        tiles={[
          { label: 'Sessions with chat on', value: chatOn, sub: `of ${sessions.length}` },
          { label: 'Messages', value: messages, sub: `${hidden} hidden` },
          { label: 'Muted people', value: mutes.size },
        ]}
      />
      <Panel>
        <h2 className="section-header">Sessions</h2>
        <Table
          cols={[
            { key: 'session', label: 'Session', className: 'cell-fill' },
            { key: 'when', label: 'Starts', className: 'cell-sm' },
            { key: 'chat', label: 'Chat', className: 'cell-xs' },
            { key: 'messages', label: 'Messages', className: 'cell-xsm' },
            { key: 'last', label: 'Last message', className: 'cell-sm' },
            { key: 'open', label: '', className: 'cell-xsm' },
          ]}
          rows={sessions.map((s) => [
            <Link key="t" href={`${ROUTES.sessionChats}?session=${s.id}`}>
              {s.title}
            </Link>,
            <span key="w" className="muted">
              {s.startsAtLocal ? `${dayLabel(s.startsAtLocal.slice(0, 10))} · ${clockOf(s.startsAtLocal)}` : ''}
            </span>,
            <Tag key="c" color={s.chatOn ? 'green' : 'grey'} small>
              {s.chatOn ? 'On' : 'Off'}
            </Tag>,
            <span key="m">
              {s.messages}
              {s.hidden > 0 ? <span className="muted"> ({s.hidden} hidden)</span> : null}
            </span>,
            <span key="l" className="muted">
              {s.lastAt ? stampOfInstant(s.lastAt) : 'None'}
            </span>,
            <Link key="o" href={`${ROUTES.sessionChats}?session=${s.id}`} className="whova-btn-main small secondary">
              Open
            </Link>,
          ])}
          empty={
            <EmptyState>
              <p className="empty-title">No sessions yet</p>
              <p className="empty-sub">Add sessions in Session Manager and their chats show up here.</p>
            </EmptyState>
          }
        />
      </Panel>
      <MutedPanel mutes={mutes} names={names} titles={titles} />
    </>
  );
}

function SessionPicker({ sessions, chosen }: { sessions: ChatSessionRow[]; chosen: string }) {
  return (
    <Panel>
      <form method="get" action={ROUTES.sessionChats} style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <label htmlFor="chat-session" style={{ fontSize: 13, fontWeight: 600 }}>
          Session
        </label>
        <select id="chat-session" name="session" defaultValue={chosen} className="whova-text-input" style={{ maxWidth: 520, width: 'auto' }}>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.startsAtLocal ? `${dayLabel(s.startsAtLocal.slice(0, 10))} ${clockOf(s.startsAtLocal)} · ` : ''}
              {s.title}
              {s.messages > 0 ? ` (${s.messages})` : ''}
            </option>
          ))}
        </select>
        <button type="submit" className="whova-btn-main small">
          Open
        </button>
        <Link href={ROUTES.sessionChats} className="whova-btn-main small secondary">
          All sessions
        </Link>
      </form>
    </Panel>
  );
}

function RowButton({
  action,
  fields,
  danger,
  children,
}: {
  action: (formData: FormData) => Promise<void>;
  fields: Record<string, string>;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <form action={action}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button
        type="submit"
        className="mod-action"
        style={{
          background: 'none',
          border: 0,
          color: danger ? 'var(--danger)' : 'var(--link)',
          cursor: 'pointer',
          fontSize: 12,
          padding: '2px 4px',
        }}
      >
        {children}
      </button>
    </form>
  );
}

function MessageRow({ row, sessionId, timeZone }: { row: ChatRow; sessionId: string; timeZone: string }) {
  const ids = { sessionId, messageId: row.id };
  return (
    <div
      style={{
        alignItems: 'flex-start',
        background: row.hidden ? 'var(--surface-alt)' : 'transparent',
        borderBottom: '1px solid var(--hairline)',
        display: 'flex',
        gap: 12,
        opacity: row.hidden ? 0.7 : 1,
        padding: '10px 8px',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
          <strong style={{ fontSize: 13 }}>{row.authorName}</strong>
          {row.badge && (
            <Tag color={row.badge === 'organizer' ? 'blue' : 'purple'} small>
              {BADGE_LABEL[row.badge]}
            </Tag>
          )}
          <span className="muted">{row.createdAt ? stampOfInstant(row.createdAt, timeZone) : ''}</span>
          {row.hidden && (
            <Tag color="red" small>
              Hidden
            </Tag>
          )}
          {(row.mutedAll || row.mutedHere) && (
            <Tag color="orange" small>
              {row.mutedAll ? 'Muted everywhere' : 'Muted here'}
            </Tag>
          )}
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.5, marginTop: 2, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {row.body}
        </div>
        {row.hidden && row.hiddenBy && (
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            Hidden by {row.hiddenBy}
            {row.hiddenAt ? ` at ${stampOfInstant(row.hiddenAt, timeZone)}` : ''}
          </div>
        )}
      </div>
      <div style={{ alignItems: 'flex-start', display: 'flex', flexShrink: 0, flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end', maxWidth: 340 }}>
        <RowButton action={hideChatMessageAction} fields={{ ...ids, hidden: row.hidden ? 'false' : 'true' }} danger={!row.hidden}>
          {row.hidden ? 'Unhide' : 'Hide'}
        </RowButton>
        <ConfirmButton
          action={deleteChatMessageAction}
          hidden={ids}
          label={<span style={{ fontSize: 12 }}>Delete</span>}
          confirmLabel="Delete message"
        >
          Deletes this message for good. The text and the author stay in the audit log.
        </ConfirmButton>
        {row.authorId && (
          <>
            <RowButton
              action={muteChatUserAction}
              fields={{ uid: row.authorId, sessionId, scope: 'session', kind: row.mutedHere ? 'unmute' : 'mute' }}
            >
              {row.mutedHere ? 'Unmute here' : 'Mute here'}
            </RowButton>
            <RowButton
              action={muteChatUserAction}
              fields={{ uid: row.authorId, sessionId, scope: 'all', kind: row.mutedAll ? 'unmute' : 'mute' }}
            >
              {row.mutedAll ? 'Unmute everywhere' : 'Mute everywhere'}
            </RowButton>
          </>
        )}
      </div>
    </div>
  );
}

function MutedPanel({
  mutes,
  names,
  titles,
  sessionId,
}: {
  mutes: Map<string, MuteState>;
  names: Map<string, string>;
  titles: Map<string, string>;
  sessionId?: string;
}) {
  const rows = [...mutes.entries()]
    .map(([uid, m]) => ({ uid, m, name: names.get(uid) ?? uid }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Panel>
      <h2 className="section-header">Muted people</h2>
      <Table
        cols={[
          { key: 'name', label: 'Name', className: 'cell-md' },
          { key: 'scope', label: 'Muted in', className: 'cell-fill' },
          { key: 'actions', label: '', className: 'cell-md' },
        ]}
        rows={rows.map(({ uid, m, name }) => [
          <span key="n">{name}</span>,
          <span key="s">{muteScopeLabel(m, titles)}</span>,
          <div key="a" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {sessionId && !m.all && m.sessions.includes(sessionId) && (
              <RowButton action={muteChatUserAction} fields={{ uid, sessionId, scope: 'session', kind: 'unmute' }}>
                Unmute in this session
              </RowButton>
            )}
            <RowButton action={muteChatUserAction} fields={{ uid, scope: 'all', kind: 'unmute' }}>
              Unmute everywhere
            </RowButton>
          </div>,
        ])}
        empty="Nobody is muted."
      />
    </Panel>
  );
}
