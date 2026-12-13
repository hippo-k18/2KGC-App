import {
  APP_ACCESS_KEY,
  APP_CONTENT_SECTIONS,
  COLLECTIONS,
  DEMO_CONFERENCE_NAME,
  DEMO_PEOPLE_PHOTO_PATH,
  EVENT_ID,
  SETTINGS_KEYS,
  SUBCOLLECTIONS,
  TIME_ZONE,
  reactionDocId,
  threadIdFor,
  threadPreview,
  topicKey,
  topicsFromPosts,
  type AppContentMode,
  type AppContentSection,
} from '@kgc/shared';

import { GAMIFICATION_SETTINGS_KEY } from '../src/lib/engagement.js';
import { FIXTURE_DAYS, FIXTURE_ROOMS, FIXTURE_SESSIONS, FIXTURE_SPEAKERS, FIXTURE_TRACKS } from '../../app/src/data/demo/agenda.js';
import { FIXTURE_ATTENDEES } from '../../app/src/data/demo/attendees.js';
import {
  FIXTURE_COMMUNITY_POSTS,
  FIXTURE_COMMUNITY_POST_TOPICS,
  FIXTURE_COMMUNITY_REACTIONS,
  FIXTURE_COMMUNITY_REPLIES,
} from '../../app/src/data/demo/community.js';
import { TODAY_INDEX, anchorShiftHours, rollSession, rolledDays, weekdayName } from './dates.js';
import { contentWrites } from './content.js';
import { leftoverFixtureIds, rekey, rekeyAll, toNative, type DemoWrite } from './rekey.js';
import { sponsoredSessions, sponsorWrites } from './sponsors.js';
import { TEAM, authorUid, teamByKey, teamUid, type TeamMember } from './team.js';
import { TEAM_ON_FIXTURE_POSTS, TEAM_POSTS, type TeamReplySpec } from './team-posts.js';
import { buildDemoWatch } from './watch.js';
import { buildDemoChat } from './chat.js';
import { DEMO_GAMIFICATION } from './engagement.js';

/**
 * Everything the Demo Conference seed writes, as a pure list of writes (T522).
 *
 * Built from the app's bundled sample (`app/src/data/demo/*`), re-keyed
 * `demo-` → `dx-` so the app treats it as real, interactive data, plus the
 * team's posts, Q&A, polls, announcements and settings. No Firestore here: the
 * unit tests build the whole plan offline and check it.
 */

export const DEFAULT_PHOTO_ORIGIN = 'https://www.knowledgegraph.tech';
export const DEMO_VENUE = 'Jay Conference Bryant Park';

/**
 * Every app content section reads Firestore only, so the bundled sample never
 * mixes in. Except `venue`: 'real' HIDES the venue map (`useVenueMapAvailable`),
 * and the demo has no real floor plan, so it stays 'auto' and shows the bundled
 * plan. Rooms match the plan by name. Flip to 'real' here if that is wrong.
 */
export const DEMO_APP_CONTENT: Record<AppContentSection, AppContentMode> = Object.fromEntries(
  APP_CONTENT_SECTIONS.map((s) => [s, s === 'venue' ? 'auto' : 'real']),
) as Record<AppContentSection, AppContentMode>;

/**
 * Today's sessions that take Q&A, and the ones with a poll. Kept to a handful:
 * the alive runner queries each one every minute, and Spark allows 50k reads a
 * day.
 */
export const QA_SESSIONS = ['dx-s-202', 'dx-s-203', 'dx-s-204', 'dx-s-206', 'dx-s-209', 'dx-s-212', 'dx-s-213'];
export const POLL_SESSIONS = ['dx-s-202', 'dx-s-209', 'dx-s-212'];

export interface PlanOptions {
  now: Date;
  photoOrigin: string;
  /** Shift today's sessions so the 10:00 block is live now. */
  anchorNow?: boolean;
}

export interface FakePerson {
  uid: string;
  name: string;
  title: string;
  company: string;
  role: 'attendee' | 'speaker';
  interests: string[];
  /** Speakers: their talks, with the rolled weekday. */
  talks: { title: string; weekday: string; room?: string }[];
}

export interface DemoPlan {
  writes: DemoWrite[];
  days: string[];
  shiftHours: number;
  team: { member: TeamMember; uid: string }[];
  people: FakePerson[];
  /** Today's talks given watch links (T539), and their state at `now`. */
  watch: { sessions: string[]; recordings: string[]; live: string[]; scheduled: string[]; ended: string[] };
  /**
   * The session chat (T564): the fixed-id lines still in the future, which a
   * seed or re-anchor deletes in case an earlier clock wrote them. The lines
   * already due are in `writes`.
   */
  chat: { notYet: string[] };
}

const HOUR = 3_600_000;

/**
 * Each team member's My schedule (T529), by `team.ts` key: four of today's
 * sessions. The first is the sponsored two-hour workshop in the 10:00 block,
 * so for two hours after `demo:reset` the Live Activity shows "Now" with its
 * "Sponsored by" chip and an "Up next".
 */
export const TEAM_SCHEDULE: Readonly<Record<string, readonly string[]>> = {
  hartigan: ['dx-s-205', 'dx-s-206', 'dx-s-209', 'dx-s-213'],
  francois: ['dx-s-205', 'dx-s-209', 'dx-s-212', 'dx-s-214'],
  hippolyte: ['dx-s-205', 'dx-s-207', 'dx-s-210', 'dx-s-214'],
  thomas: ['dx-s-205', 'dx-s-208', 'dx-s-211', 'dx-s-213'],
  poyao: ['dx-s-205', 'dx-s-208', 'dx-s-211', 'dx-s-212'],
  chase: ['dx-s-205', 'dx-s-206', 'dx-s-209', 'dx-s-214'],
  min: ['dx-s-205', 'dx-s-207', 'dx-s-212', 'dx-s-213'],
};

const TRACK_INTEREST: Record<string, string> = {
  'dx-track-kg': 'Knowledge Graphs',
  'dx-track-rag': 'GenAI & LLMs',
  'dx-track-onto': 'Ontologies & Taxonomies',
  'dx-track-eng': 'Data Engineering',
  'dx-track-analytics': 'Analytics & BI',
};

const NOTIFY = { announcements: true, messages: true, sessionReminders: true };

export function photoUrl(origin: string, uid: string): string {
  return `${origin}${DEMO_PEOPLE_PHOTO_PATH}/${uid}.jpg`;
}

export function buildDemoPlan(opts: PlanOptions): DemoPlan {
  const { now, photoOrigin } = opts;
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * HOUR);
  const writes: DemoWrite[] = [];
  const put = (path: string, data: Record<string, unknown>, merge = false) =>
    writes.push({ path, data: toNative(data) as Record<string, unknown>, ...(merge ? { merge } : {}) });

  const days = rolledDays(now);
  const shiftHours = opts.anchorNow ? anchorShiftHours(now) : 0;
  const stamp = { eventId: EVENT_ID, createdAt: now, updatedAt: now };

  // --- tracks, rooms -------------------------------------------------------
  for (const t of FIXTURE_TRACKS) {
    put(`${COLLECTIONS.tracks}/${rekey(t.id)}`, { ...stamp, name: t.name, color: t.color });
  }
  for (const r of FIXTURE_ROOMS) {
    put(`${COLLECTIONS.rooms}/${rekey(r.id)}`, {
      ...stamp, name: r.name, floor: r.floor, capacity: r.capacity, building: DEMO_VENUE,
    });
  }

  // --- sessions, rolled to this week --------------------------------------
  const sessionMeta = new Map<string, { title: string; dayIndex: number; room?: string }>();
  const sponsored = sponsoredSessions();
  const rolled = FIXTURE_SESSIONS.map((s) => {
    const dayIndex = FIXTURE_DAYS.indexOf(s.day);
    const times = rollSession(
      dayIndex,
      s.startsAtLocal.slice(11, 16),
      s.endsAtLocal.slice(11, 16),
      days,
      dayIndex === TODAY_INDEX ? shiftHours : 0,
    );
    return { s, id: rekey(s.id), dayIndex, times };
  });
  // Watch links (T539): a stream and a recording on every talk today, with
  // the state at `now` (see watch.ts). The session flags go on the session
  // document below; `alive.ts` moves them along with the clock.
  const watch = buildDemoWatch(
    rolled.map(({ s, id, dayIndex, times }) => ({
      id,
      title: s.title,
      format: s.format,
      startsAt: times.startsAt,
      endsAt: times.endsAt,
      today: dayIndex === TODAY_INDEX,
      past: dayIndex < TODAY_INDEX,
    })),
    now,
  );
  for (const { s, id, dayIndex, times } of rolled) {
    const qaEnabled = QA_SESSIONS.includes(id);
    sessionMeta.set(id, { title: s.title, dayIndex, room: s.roomName });
    put(`${COLLECTIONS.sessions}/${id}`, {
      ...stamp,
      ...times,
      title: s.title,
      description: s.description,
      roomId: s.roomId ? rekey(s.roomId) : undefined,
      roomName: s.roomName,
      trackIds: rekeyAll(s.trackIds),
      primaryTrackName: s.primaryTrackName,
      primaryTrackColor: s.primaryTrackColor,
      format: s.format,
      speakerIds: rekeyAll(s.speakerIds),
      speakerNames: s.speakerNames,
      tags: s.tags,
      status: 'published',
      sequence: 0,
      stableGuid: `${id}@demo-conference.kgc`,
      qaEnabled,
      pollsEnabled: POLL_SESSIONS.includes(id),
      // The "Sponsored by" chip (T523). Not a merge write, so absent clears it.
      sponsorId: sponsored.get(id),
      // Not a merge write either, so a session without a link carries none of
      // the watch flags, which is what `stampSession()` leaves after a removal.
      ...watch.sessionFlags.get(id),
    });
  }
  writes.push(...watch.writes);

  // Session chat (T564): every talk with a stream today or a recording from
  // an earlier day, the lines already due at `now` (chat.ts).
  const todayIds = new Set(watch.sessions);
  const chatSessions = rolled
    .filter(({ id }) => todayIds.has(id) || watch.recordings.includes(id))
    .map(({ id, times }) => ({ id, startsAtMs: times.startsAt.getTime(), endsAtMs: times.endsAt.getTime() }));
  const chatPlan = buildDemoChat(chatSessions, now.getTime());
  writes.push(...chatPlan.writes);
  const chat = { notYet: chatPlan.notYet };

  // --- fake people: speakers and attendees, users + directory --------------
  const people: FakePerson[] = [];
  const addPerson = (p: FakePerson, bio: string | undefined, social: unknown) => {
    people.push(p);
    const photoURL = photoUrl(photoOrigin, p.uid);
    put(`${COLLECTIONS.users}/${p.uid}`, {
      ...stamp,
      email: `${p.uid}@example.invalid`,
      name: p.name,
      title: p.title,
      company: p.company,
      bio,
      interests: p.interests,
      social,
      photoURL,
      onboarded: true,
      visibleInDirectory: true,
      messagingEnabled: true,
      notificationPrefs: NOTIFY,
      roles: p.role === 'speaker' ? ['attendee', 'speaker'] : ['attendee'],
    });
    put(`${COLLECTIONS.directory}/${p.uid}`, {
      eventId: EVENT_ID,
      uid: p.uid,
      name: p.name,
      title: p.title,
      company: p.company,
      interests: p.interests,
      photoURL,
      social,
      updatedAt: now,
    });
  };

  for (const sp of FIXTURE_SPEAKERS) {
    const uid = rekey(sp.id);
    const sessionIds = rekeyAll(sp.sessionIds);
    const tracks = new Set(
      FIXTURE_SESSIONS.filter((s) => sp.sessionIds.includes(s.id)).flatMap((s) => rekeyAll(s.trackIds)),
    );
    const interests = [...new Set([...tracks].map((t) => TRACK_INTEREST[t]).filter(Boolean))];
    put(`${COLLECTIONS.speakers}/${uid}`, {
      ...stamp,
      name: sp.name,
      title: sp.title,
      company: sp.company,
      bio: sp.bio,
      social: sp.social,
      photoURL: photoUrl(photoOrigin, uid),
      sessionIds,
      userId: uid,
      unlisted: false,
    });
    addPerson(
      {
        uid,
        name: sp.name,
        title: sp.title ?? '',
        company: sp.company ?? '',
        role: 'speaker',
        interests,
        talks: sessionIds.map((id) => {
          const m = sessionMeta.get(id)!;
          return { title: m.title, weekday: weekdayName(days[m.dayIndex]), room: m.room };
        }),
      },
      sp.bio,
      sp.social,
    );
  }

  for (const a of FIXTURE_ATTENDEES) {
    addPerson(
      {
        uid: rekey(a.uid),
        name: a.name,
        title: a.title ?? '',
        company: a.company ?? '',
        role: 'attendee',
        interests: a.interests,
        talks: [],
      },
      undefined,
      a.social,
    );
  }

  // --- the team -------------------------------------------------------------
  const team = TEAM.map((member) => ({ member, uid: teamUid(member) }));
  for (const { member, uid } of team) {
    // Merge: a photo or privacy choice made in the app survives a reseed.
    put(
      `${COLLECTIONS.users}/${uid}`,
      {
        eventId: EVENT_ID,
        email: member.email,
        name: member.name,
        title: member.title,
        company: member.company,
        bio: member.bio,
        interests: member.interests,
        onboarded: true,
        visibleInDirectory: true,
        messagingEnabled: true,
        notificationPrefs: NOTIFY,
        roles: member.roles,
        mustChangePassword: false,
        mustSetPassword: false,
        updatedAt: now,
      },
      true,
    );
    put(
      `${COLLECTIONS.directory}/${uid}`,
      {
        eventId: EVENT_ID,
        uid,
        name: member.name,
        title: member.title,
        company: member.company,
        interests: member.interests,
        updatedAt: now,
      },
      true,
    );
  }

  // My schedule for the team (T529): today's sessions, so the Live Activity
  // has something to follow (see TEAM_SCHEDULE).
  for (const { member, uid } of team) {
    for (const sid of TEAM_SCHEDULE[member.key] ?? []) {
      if (!sessionMeta.has(sid)) throw new Error(`Team schedule names no session ${sid}`);
      put(`${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.savedSessions}/${sid}`, {
        sessionId: sid, savedAt: at(20), remind: false,
      });
    }
  }

  // --- community ------------------------------------------------------------
  const reactionWrites = (base: string, list: [string, string][], when: Date) => {
    const seen = new Set<string>();
    for (const [who, emoji] of list) {
      const uid = authorUid(who);
      const id = reactionDocId(uid, emoji);
      if (!id) throw new Error(`Reaction ${emoji} is not a reaction emoji`);
      if (seen.has(id)) continue;
      seen.add(id);
      put(`${base}/${SUBCOLLECTIONS.reactions}/${id}`, { uid, emoji, createdAt: when });
    }
    return seen.size;
  };
  const replyWrites = (postPath: string, idPrefix: string, replies: TeamReplySpec[]) => {
    const id = (i: number) => `${idPrefix}${String(i + 1).padStart(2, '0')}`;
    replies.forEach((r, i) => {
      const createdAt = at(r.hoursAgo);
      put(`${postPath}/${SUBCOLLECTIONS.replies}/${id(i)}`, {
        authorId: authorUid(r.author),
        body: r.body,
        status: 'visible',
        ...(r.parent !== undefined ? { parentId: id(r.parent) } : {}),
        createdAt,
      });
      reactionWrites(`${postPath}/${SUBCOLLECTIONS.replies}/${id(i)}`, r.reactions ?? [], createdAt);
    });
    return replies.length;
  };

  // Topics (T541): no curated list. The sample posts and the team's posts
  // each carry the topic their author typed, and the topics are what those
  // add up to, started by whoever posted there first.
  const typed = (topic: string | undefined) => (topic ? topicKey(topic) : '');
  const topics = topicsFromPosts([
    ...FIXTURE_COMMUNITY_POSTS.map((p) => ({
      id: rekey(p.id),
      topic: FIXTURE_COMMUNITY_POST_TOPICS[p.id],
      authorId: rekey(p.authorId),
      atMs: (toNative(p.createdAt) as Date).getTime(),
    })),
    ...TEAM_POSTS.map((p) => ({ id: p.id, topic: p.topic, authorId: authorUid(p.author), atMs: at(p.hoursAgo).getTime() })),
  ]);
  for (const t of topics) {
    put(`${COLLECTIONS.communityTopics}/${t.id}`, {
      eventId: EVENT_ID,
      title: t.title,
      createdBy: t.createdBy,
      status: 'visible',
      postCount: t.postCount,
      lastPostAt: new Date(t.lastPostAtMs),
      lastPostId: t.lastPostId,
      createdAt: new Date(t.createdAtMs),
    });
  }

  for (const p of FIXTURE_COMMUNITY_POSTS) {
    const id = rekey(p.id);
    const path = `${COLLECTIONS.communityPosts}/${id}`;
    const extra = TEAM_ON_FIXTURE_POSTS.find((x) => x.postId === id);
    const created = toNative(p.createdAt) as Date;
    const replies = FIXTURE_COMMUNITY_REPLIES[p.id] ?? [];
    for (const r of replies) {
      const rid = rekey(r.id);
      put(`${path}/${SUBCOLLECTIONS.replies}/${rid}`, {
        authorId: rekey(r.authorId),
        body: r.body,
        status: 'visible',
        ...(r.parentId ? { parentId: rekey(r.parentId) } : {}),
        createdAt: r.createdAt,
      });
      const rr = FIXTURE_COMMUNITY_REACTIONS[`${p.id}/${r.id}`] ?? [];
      reactionWrites(`${path}/${SUBCOLLECTIONS.replies}/${rid}`, rr.map((x) => [rekey(x.uid), x.emoji]), toNative(r.createdAt) as Date);
    }
    const teamReplies = extra ? replyWrites(path, `${id}-t`, extra.replies) : 0;
    const reactions = [
      ...(FIXTURE_COMMUNITY_REACTIONS[p.id] ?? []).map((x) => [rekey(x.uid), x.emoji] as [string, string]),
      ...(extra?.reactions ?? []),
    ];
    const reactionCount = reactionWrites(path, reactions, created);
    put(path, {
      eventId: EVENT_ID,
      authorId: rekey(p.authorId),
      category: typed(FIXTURE_COMMUNITY_POST_TOPICS[p.id]),
      title: p.title,
      body: p.body,
      status: 'visible',
      replyCount: replies.length + teamReplies,
      reactionCount,
      createdAt: created,
      updatedAt: created,
    });
  }

  for (const p of TEAM_POSTS) {
    if (!p.id.startsWith('dx-')) throw new Error(`Team post id ${p.id} must start with dx-`);
    const path = `${COLLECTIONS.communityPosts}/${p.id}`;
    const created = at(p.hoursAgo);
    const replyCount = replyWrites(path, `${p.id}-r`, p.replies);
    const reactionCount = reactionWrites(path, p.reactions, created);
    put(path, {
      eventId: EVENT_ID,
      authorId: authorUid(p.author),
      category: typed(p.topic),
      title: p.title,
      body: p.body,
      status: 'visible',
      replyCount,
      reactionCount,
      createdAt: created,
      updatedAt: created,
    });
  }

  // --- Q&A and polls on today's sessions -----------------------------------
  const attendeeUids = FIXTURE_ATTENDEES.map((a) => rekey(a.uid));
  const pick = (seed: number, n: number) =>
    Array.from({ length: n }, (_, i) => attendeeUids[(seed * 7 + i * 5) % attendeeUids.length]);

  const QUESTIONS: [string, string, number, 'approved' | 'answered'][] = [
    ['dx-s-202', 'Does the benefit of structure shrink as models get larger?', 9, 'approved'],
    ['dx-s-202', 'How did you build the evaluation set without leaking the graph into it?', 6, 'approved'],
    ['dx-s-202', 'What is the smallest graph where you saw a measurable gain?', 4, 'answered'],
    ['dx-s-202', 'Would you share the benchmark?', 2, 'approved'],
    ['dx-s-203', 'How do you handle clauses that refer to other contracts?', 5, 'approved'],
    ['dx-s-203', 'Which parts of the extraction still need a human?', 3, 'approved'],
    ['dx-s-209', 'How do you explain a graph-based result to someone who only wanted ten blue links?', 7, 'approved'],
    ['dx-s-209', 'Did facets help or hurt?', 2, 'approved'],
    ['dx-s-212', 'Who signs off on a new class in the model?', 6, 'approved'],
    ['dx-s-212', 'Row-level access on a graph: worth it or not?', 5, 'approved'],
    ['dx-s-212', 'How do you audit who saw what?', 1, 'approved'],
  ];
  QUESTIONS.forEach(([sid, body, upvotes, state], i) => {
    const qid = `dx-q-${String(i + 1).padStart(2, '0')}`;
    const qPath = `${COLLECTIONS.sessions}/${sid}/${SUBCOLLECTIONS.questions}/${qid}`;
    const voters = [...new Set(pick(i + 3, upvotes))];
    put(qPath, {
      eventId: EVENT_ID,
      authorId: attendeeUids[(i * 11) % attendeeUids.length],
      body,
      state,
      answered: state === 'answered',
      upvoteCount: voters.length,
      createdAt: at(2 + i * 0.2),
    });
    for (const uid of voters) {
      put(`${qPath}/${SUBCOLLECTIONS.upvotes}/${uid}`, { uid, createdAt: at(1.5) });
    }
  });

  const POLLS: [string, string, string[], boolean, number[]][] = [
    ['dx-s-202', 'Where is your organisation with knowledge graphs?',
      ['Already in production', 'Piloting this year', 'Still evaluating', 'Not on the roadmap'], true, [7, 6, 5, 1]],
    ['dx-s-209', 'What makes search over connected data hard?',
      ['Ranking', 'Explaining results', 'Keeping the graph fresh', 'Performance'], false, [4, 6, 3, 2]],
    ['dx-s-212', 'Who owns the ontology where you work?',
      ['A dedicated team', 'One person, unofficially', 'Whoever touched it last', 'Nobody'], true, [5, 6, 4, 2]],
  ];
  POLLS.forEach(([sid, question, labels, open, counts], pi) => {
    const pid = `dx-poll-${pi + 1}`;
    const pPath = `${COLLECTIONS.sessions}/${sid}/${SUBCOLLECTIONS.polls}/${pid}`;
    const options = labels.map((label, i) => ({ id: `opt-${String.fromCharCode(97 + i)}`, label }));
    const tallies: Record<string, number> = Object.fromEntries(options.map((o) => [o.id, 0]));
    let v = 0;
    counts.forEach((n, oi) => {
      for (let k = 0; k < n; k++) {
        const uid = attendeeUids[(pi * 3 + v++) % attendeeUids.length];
        tallies[options[oi].id] += 1;
        put(`${pPath}/${SUBCOLLECTIONS.votes}/${uid}`, { uid, optionIds: [options[oi].id], createdAt: at(1) });
      }
    });
    if (v > attendeeUids.length) throw new Error('More poll votes than attendees');
    put(pPath, {
      eventId: EVENT_ID,
      question,
      options,
      tallies,
      totalVotes: v,
      talliesUpdatedAt: at(0.5),
      open,
      liveResults: true,
      createdAt: at(3),
    });
  });

  // --- a DM for each team member, from a sample person ---------------------
  const OPENERS: [string, string, string][] = [
    ['hartigan', 'dx-u-05', 'Hi Hartigan, thanks for putting this together. Is there a list of which sponsors run live demos today?'],
    ['francois', 'dx-sp-24', 'Hi François, I would love ten minutes after my keynote to talk about next year\'s program.'],
    ['hippolyte', 'dx-u-20', 'Hi Hippolyte, is the meetup tonight open to people who did not register for it?'],
    ['thomas', 'dx-u-10', 'Hi Thomas, thanks for the breakfast table this morning. Met three people already.'],
    ['poyao', 'dx-sp-02', 'Hi Poyao, can we move the Quillmesh demo to 1 PM? Our engineer lands at noon.'],
    ['chase', 'dx-u-18', 'Hi Chase, I saw your post. Could we talk about a table for Tidewater next year?'],
    ['min', 'dx-u-07', 'Hi Min, I replied on your thread with a talk idea. Happy to send a longer outline.'],
  ];
  OPENERS.forEach(([key, from, body], i) => {
    const to = teamUid(teamByKey(key));
    const threadId = threadIdFor(from, to);
    const sentAt = at(1 + i * 0.5);
    const mid = 'dx-m-1';
    put(`${COLLECTIONS.threads}/${threadId}`, {
      eventId: EVENT_ID,
      participantIds: [from, to].sort(),
      lastMessage: threadPreview(body),
      lastMessageAt: sentAt,
      lastSenderId: from,
      lastMessageId: mid,
      unread: { [from]: 0, [to]: 1 },
    });
    put(`${COLLECTIONS.threads}/${threadId}/${SUBCOLLECTIONS.messages}/${mid}`, { senderId: from, body, sentAt });
  });

  // --- announcements, documents --------------------------------------------
  const organizer = teamUid(teamByKey('hartigan'));
  const ANNOUNCEMENTS: [string, string, number][] = [
    ['Welcome to the Demo Conference',
      'This is a demo event for trying the KGC app. The attendees, speakers and companies are made up, ' +
        'except the KGC team. Post, message and vote as much as you like. The demo is reset from time to time.', 48],
    ['Poster session at lunch',
      'Posters are up in the Expo Hall during lunch today and stay until 3 PM.', 5],
    ['Graph community meetup tonight',
      '6 PM in the Expo Hall. Snacks and drinks provided.', 1],
  ];
  ANNOUNCEMENTS.forEach(([title, body, hoursAgo], i) => {
    const when = at(hoursAgo);
    put(`${COLLECTIONS.announcements}/dx-ann-${i + 1}`, {
      eventId: EVENT_ID, title, body, authorId: organizer, push: false, createdAt: when, updatedAt: when,
    });
  });
  writes.push(...contentWrites(now));

  // --- settings -------------------------------------------------------------
  const settings = (key: string, values: Record<string, unknown>) =>
    put(`${COLLECTIONS.settings}/${key}`, { ...stamp, key, values });
  settings(SETTINGS_KEYS.event, {
    name: DEMO_CONFERENCE_NAME,
    shortName: 'Demo',
    startDate: days[0],
    endDate: days[days.length - 1],
    timeZone: TIME_ZONE,
    venue: DEMO_VENUE,
    eventType: 'in-person',
  });
  settings(SETTINGS_KEYS.appContent, { sources: DEMO_APP_CONTENT });
  // Open, writable, messaging on, no join code: every signed-in account with
  // the `registered` claim (which the demo sign-in gives everyone) gets in.
  settings(APP_ACCESS_KEY, { closesAtMs: 0, readOnlyFromMs: 0, messagingEnabled: true, joinCodeRequired: false });
  // Points and leaderboard on (T555). The scores themselves are not planned
  // here: the seed runs the real recompute (see engagement.ts).
  settings(GAMIFICATION_SETTINGS_KEY, { ...DEMO_GAMIFICATION });

  writes.push(...sponsorWrites(photoOrigin, now, organizer));

  const leftovers = leftoverFixtureIds(writes);
  if (leftovers.length) throw new Error(`demo- ids left after re-keying: ${leftovers.slice(0, 5).join(', ')}`);
  const paths = new Set<string>();
  for (const w of writes) {
    if (w.path.split('/').length % 2) throw new Error(`Not a document path: ${w.path}`);
    if (paths.has(w.path)) throw new Error(`Written twice: ${w.path}`);
    paths.add(w.path);
  }
  return { writes, days, shiftHours, team, people, watch: { sessions: watch.sessions, recordings: watch.recordings, live: watch.live, scheduled: watch.scheduled, ended: watch.ended }, chat };
}

/** Count per top-level collection, and per subcollection name, for logs. */
export function countByCollection(writes: readonly DemoWrite[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const w of writes) {
    const segs = w.path.split('/');
    const key = segs.length === 2 ? segs[0] : `${segs[0]}/*/${segs.slice(2, -1).filter((_, i) => i % 2 === 0).join('/*/')}`;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}
