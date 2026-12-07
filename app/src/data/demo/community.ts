import { Timestamp } from 'firebase/firestore';

import {
  COMMUNITY_REACTIONS,
  EVENT_ID,
  topicKey,
  topicsFromPosts,
  type CommunityPostDoc,
  type CommunityTopicDoc,
  type CommunityReplyDoc,
  type DirectoryDoc,
  type WithId,
} from '@kgc/shared';

import { FIXTURE_SPEAKERS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEES } from '@/data/demo/attendees';

/**
 * A sample Community board (T503): topics, replies and reactions, shown while
 * the community section is on `sample` (or under the real posts on `auto`).
 *
 * Every author is one of the existing sample people (`demo-u-*` attendees and
 * `demo-sp-*` speakers), so each byline has the same stock portrait as on the
 * People tab, and every company mentioned is one of the invented ones.
 * `sample-orgs.test.ts` reads this file's free text for real organisations.
 *
 * Read-only. Every id starts with `demo-`, the post screen resolves these from
 * the bundle rather than Firestore, and every community write path refuses a
 * `demo-` post id before it reaches the SDK (`community.ts`).
 *
 * Times are relative to when the app started, so the board always reads as a
 * board people are using this week rather than one that went quiet in 2026.
 */

const STARTED = Date.now();
const HOUR = 3_600_000;
const ago = (hours: number) => Timestamp.fromMillis(STARTED - hours * HOUR);

type Emoji = (typeof COMMUNITY_REACTIONS)[number]['emoji'];

interface ReplySpec {
  author: string;
  body: string;
  hoursAgo: number;
  /** Index of the earlier reply in the same post this one answers. */
  parent?: number;
  reactions?: [string, Emoji][];
}

interface PostSpec {
  id: string;
  author: string;
  /**
   * The topic as its author typed it, or none (T541). The sample's topics are
   * whatever these add up to (`topicsFromPosts`); "graphrag" and "GraphRAG"
   * are one topic, as they are on the real board.
   */
  topic?: string;
  title: string;
  body: string;
  hoursAgo: number;
  reactions: [string, Emoji][];
  replies: ReplySpec[];
}

const POSTS: PostSpec[] = [
  {
    id: 'demo-post-01',
    author: 'demo-u-05',
    topic: 'Introductions',
    title: 'First time at KGC. Say hello!',
    body:
      'Product manager at Meridian Loop, mostly working on search over product data. ' +
      'Tell us who you are, what you work on and the one session you will not miss.',
    hoursAgo: 30,
    reactions: [
      ['demo-u-01', '👋'], ['demo-u-04', '👋'], ['demo-u-10', '❤️'], ['demo-u-13', '👋'],
      ['demo-u-19', '🎉'], ['demo-sp-19', '👋'], ['demo-u-22', '❤️'],
    ],
    replies: [
      {
        author: 'demo-u-10',
        body: 'Graduate student at Hollowell, writing a thesis on ontology alignment. Not missing the SHACL tutorial.',
        hoursAgo: 29,
        reactions: [['demo-sp-14', '👏'], ['demo-u-07', '🙌']],
      },
      {
        author: 'demo-u-13',
        body: 'Clinical informatician at Copperleaf Health. Here for the healthcare track and anyone who has mapped lab codes to a graph.',
        hoursAgo: 27,
      },
      {
        author: 'demo-u-24',
        body: 'Also Copperleaf! We should find each other at the opening reception.',
        hoursAgo: 26,
        parent: 1,
        reactions: [['demo-u-13', '😂']],
      },
      {
        author: 'demo-u-04',
        body: 'Software engineer at Quillmesh. The GraphRAG in production talk, because I suspect I am in the "what broke" half.',
        hoursAgo: 20,
        reactions: [['demo-sp-02', '😂'], ['demo-u-25', '💯']],
      },
    ],
  },
  {
    id: 'demo-post-02',
    author: 'demo-u-07',
    topic: 'Meetups',
    title: 'SHACL lunch on Tuesday',
    body:
      'Grabbing lunch in the park at 12:15 on Tuesday if anyone wants to compare validation war stories. ' +
      'Meet by the Expo Hall doors and we will walk over together.',
    hoursAgo: 22,
    reactions: [
      ['demo-sp-20', '🎉'], ['demo-u-02', '👍'], ['demo-u-15', '👍'], ['demo-u-24', '🙌'], ['demo-u-10', '👍'],
    ],
    replies: [
      {
        author: 'demo-sp-20',
        body: 'Count me in. Bringing a horror story about recursive shapes.',
        hoursAgo: 21,
        reactions: [['demo-u-07', '😂'], ['demo-u-02', '😂']],
      },
      { author: 'demo-u-15', body: 'Is this still on if it rains?', hoursAgo: 19 },
      {
        author: 'demo-u-07',
        body: 'If it rains we will take a table in the Expo Hall cafe instead.',
        hoursAgo: 18,
        parent: 1,
        reactions: [['demo-u-15', '👍']],
      },
      { author: 'demo-u-02', body: 'Joining late, will find you around 12:40.', hoursAgo: 12 },
    ],
  },
  {
    id: 'demo-post-03',
    author: 'demo-u-14',
    topic: 'GraphRAG',
    title: 'Do I need a laptop for the GraphRAG workshop?',
    body: 'Travelling light this year. Can I follow along on a tablet, or should I bring a real machine?',
    hoursAgo: 16,
    reactions: [['demo-u-08', '🤔'], ['demo-u-19', '👀']],
    replies: [
      {
        author: 'demo-sp-13',
        body:
          'Speaker here. The second half is hands-on, so a laptop helps. If you do not have one, pair with ' +
          'someone; we will have notebooks you can open in a browser.',
        hoursAgo: 15,
        reactions: [['demo-u-14', '🙏'], ['demo-u-08', '👍']],
      },
      { author: 'demo-u-14', body: 'Perfect, thank you. Laptop it is.', hoursAgo: 14, parent: 0 },
    ],
  },
  {
    id: 'demo-post-04',
    author: 'demo-u-11',
    topic: 'Travel and rides',
    title: 'Sharing a cab from the airport on Monday evening?',
    body: 'Landing around 6 PM on Monday. Happy to split a ride into Midtown with anyone arriving around the same time.',
    hoursAgo: 11,
    reactions: [['demo-u-23', '👍']],
    replies: [
      { author: 'demo-u-23', body: 'Same flight window. I will message you.', hoursAgo: 10 },
      { author: 'demo-u-26', body: 'Landing at 7. If you are still waiting I will take the third seat.', hoursAgo: 8 },
    ],
  },
  {
    id: 'demo-post-05',
    author: 'demo-sp-07',
    topic: 'Jobs',
    title: 'Hiring: two knowledge engineers in New York',
    body:
      'Vellumcraft AI is hiring two knowledge engineers to model contracts as graphs. ' +
      'Find me after my session on Wednesday or stop by booth 10.',
    hoursAgo: 9,
    reactions: [['demo-u-10', '👀'], ['demo-u-09', '🔥'], ['demo-u-21', '👍']],
    replies: [
      { author: 'demo-u-10', body: 'Is there a junior version of this role?', hoursAgo: 8 },
      {
        author: 'demo-sp-07',
        body: 'Yes, one of the two is for someone early in their career. Come and say hello.',
        hoursAgo: 7,
        parent: 0,
        reactions: [['demo-u-10', '🙏']],
      },
    ],
  },
  {
    id: 'demo-post-06',
    author: 'demo-u-18',
    topic: 'meetups',
    title: 'Morning run around the park, Wednesday 7 AM',
    body: 'An easy 5 km before the keynotes. All paces welcome, we wait for everyone.',
    hoursAgo: 6,
    reactions: [['demo-u-06', '🔥'], ['demo-u-20', '👍'], ['demo-sp-21', '🔥']],
    replies: [
      { author: 'demo-u-20', body: 'In. Where do we meet?', hoursAgo: 5 },
      { author: 'demo-u-18', body: 'Main entrance of the venue, 6:55.', hoursAgo: 5, parent: 0 },
    ],
  },
  {
    id: 'demo-post-07',
    author: 'demo-u-03',
    title: 'Will the talks be recorded?',
    body: 'Two sessions I want are at the same time on Thursday. Will there be recordings afterwards?',
    hoursAgo: 4,
    reactions: [['demo-u-12', '👍'], ['demo-u-16', '👍']],
    replies: [
      {
        author: 'demo-u-12',
        body: 'Last year the main stage talks went up a few weeks later. Not sure about the smaller rooms.',
        hoursAgo: 3,
      },
    ],
  },
  // Left with no replies, so a sample thread still shows the empty state.
  {
    id: 'demo-post-08',
    author: 'demo-u-21',
    title: 'Found: grey umbrella in the Library Room',
    body: 'Left after the morning session. I handed it to the registration desk.',
    hoursAgo: 2,
    reactions: [],
    replies: [],
  },
  {
    id: 'demo-post-09',
    author: 'demo-u-09',
    topic: 'Graphs in production',
    title: 'How big is your graph, and what runs it?',
    body:
      'We are at about 900 million edges at Graphwell Systems and the nightly load is the part that hurts. ' +
      'Curious what others run in production and where it started to creak.',
    hoursAgo: 26,
    reactions: [['demo-u-12', '👀'], ['demo-u-16', '💯'], ['demo-u-20', '👍']],
    replies: [
      {
        author: 'demo-u-12',
        body: 'Around 2 billion at Lattice & Lark. Incremental loads saved us; full reloads stopped scaling at about half that.',
        hoursAgo: 25,
        reactions: [['demo-u-09', '🙏']],
      },
      {
        author: 'demo-u-20',
        body: 'Smaller here, but we moved entity resolution out of the load path and that halved it.',
        hoursAgo: 18,
      },
    ],
  },
  {
    id: 'demo-post-10',
    author: 'demo-u-19',
    topic: 'graphrag',
    title: 'Evaluating GraphRAG answers without a gold set',
    body:
      'We have no labelled questions for our product graph yet. What are people using to judge whether ' +
      'graph retrieval beats plain vector search?',
    hoursAgo: 13,
    reactions: [['demo-u-08', '🤔'], ['demo-u-04', '👀'], ['demo-sp-13', '💡']],
    replies: [
      {
        author: 'demo-u-08',
        body: 'We sampled real user questions and had two people grade answers blind. Slow, but it settled the argument.',
        hoursAgo: 12,
        reactions: [['demo-u-19', '👍']],
      },
    ],
  },
  {
    id: 'demo-post-11',
    author: 'demo-u-07',
    topic: 'Ontologies',
    title: 'SHACL or OWL for validating partner data?',
    body:
      'Partners send us RDF every week and about a third of it is wrong in small ways. ' +
      'Has anyone moved validation from OWL reasoning to SHACL shapes and regretted it?',
    hoursAgo: 20,
    reactions: [['demo-u-02', '👍'], ['demo-u-15', '🤔'], ['demo-sp-20', '💯']],
    replies: [
      {
        author: 'demo-sp-20',
        body: 'No regrets. SHACL tells you which record failed and why, which is what the partner needs to hear.',
        hoursAgo: 19,
        reactions: [['demo-u-07', '🙌']],
      },
      { author: 'demo-u-15', body: 'Same at Northbank. We kept OWL for inference and SHACL for the gate.', hoursAgo: 17 },
    ],
  },
  {
    id: 'demo-post-12',
    author: 'demo-u-26',
    topic: 'Graphs in production',
    title: 'Favourite tool for exploring a graph visually?',
    body: 'Looking for something analysts can use without writing queries. What do you hand to people who do not code?',
    hoursAgo: 8,
    reactions: [['demo-u-06', '👀'], ['demo-u-11', '👍']],
    replies: [
      {
        author: 'demo-u-16',
        body: 'Whatever you pick, give them saved starting views. A blank canvas scares people off.',
        hoursAgo: 7,
      },
    ],
  },
  {
    id: 'demo-post-13',
    author: 'demo-u-22',
    title: 'Which booth demos are worth the queue?',
    body: 'Only have the lunch break on Wednesday for the Expo Hall. Which demos should I not miss?',
    hoursAgo: 5,
    reactions: [['demo-u-03', '👍']],
    replies: [
      {
        author: 'demo-u-01',
        body: 'The query debugger at booth 10 was the best ten minutes of my morning.',
        hoursAgo: 4,
      },
    ],
  },
  {
    id: 'demo-post-14',
    author: 'demo-u-10',
    topic: 'Travel and rides',
    title: 'Anyone want to share a room for Thursday night?',
    body: 'Booked a twin near the venue and my colleague dropped out. Happy to split it.',
    hoursAgo: 3,
    reactions: [['demo-u-20', '👀']],
    replies: [],
  },
  {
    id: 'demo-post-15',
    author: 'demo-u-02',
    topic: 'Ontologies',
    title: 'Mapping lab codes to a graph',
    body:
      'We are linking lab results to a clinical ontology at Halcyon Bio and the many-to-many mappings are hard. ' +
      'Anyone doing the same? Happy to compare notes over coffee.',
    hoursAgo: 15,
    reactions: [['demo-u-13', '🙌'], ['demo-u-24', '👍']],
    replies: [
      { author: 'demo-u-13', body: 'Yes, at Copperleaf. Find me at the healthcare track.', hoursAgo: 14 },
    ],
  },
];

const KEY_BY_EMOJI = new Map<string, string>(COMMUNITY_REACTIONS.map((r) => [r.emoji, r.key]));

function reactionDocs(list: [string, Emoji][] | undefined) {
  return (list ?? []).map(([uid, emoji]) => ({ id: `${uid}__${KEY_BY_EMOJI.get(emoji)}`, uid, emoji }));
}

/** A sample topic's id: the sample prefix, then the topic's key. */
const sampleTopicId = (title: string) => `demo-topic-${topicKey(title)}`;

/**
 * The sample board's topics (T541), as `communityTopics` documents: one per
 * topic the sample posts were typed under, started by whoever posted there
 * first. Nobody curated this list; the posts made it.
 */
export const FIXTURE_COMMUNITY_TOPICS: WithId<CommunityTopicDoc>[] = topicsFromPosts(
  POSTS.map((p) => ({ id: p.id, topic: p.topic, authorId: p.author, atMs: STARTED - p.hoursAgo * HOUR })),
).map((t) => ({
  id: `demo-topic-${t.id}`,
  eventId: EVENT_ID,
  title: t.title,
  createdBy: t.createdBy,
  status: 'visible' as const,
  postCount: t.postCount,
  lastPostAt: Timestamp.fromMillis(t.lastPostAtMs),
  lastPostId: t.lastPostId,
  createdAt: Timestamp.fromMillis(t.createdAtMs),
}));

/** The topic text each sample post was typed under, for the Demo Conference seed. */
export const FIXTURE_COMMUNITY_POST_TOPICS: Record<string, string | undefined> = Object.fromEntries(
  POSTS.map((p) => [p.id, p.topic]),
);

/** The sample posts, newest first, like the real board's query. */
export const FIXTURE_COMMUNITY_POSTS: WithId<CommunityPostDoc>[] = POSTS.map((p) => ({
  id: p.id,
  eventId: EVENT_ID,
  authorId: p.author,
  category: p.topic ? sampleTopicId(p.topic) : '',
  title: p.title,
  body: p.body,
  status: 'visible' as const,
  replyCount: p.replies.length,
  reactionCount: p.reactions.length,
  createdAt: ago(p.hoursAgo),
  updatedAt: ago(p.hoursAgo),
})).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());

const replyId = (postId: string, i: number) => `${postId}-r${String(i + 1).padStart(2, '0')}`;

/** Replies by post id, oldest first, like `useReplies`. */
export const FIXTURE_COMMUNITY_REPLIES: Record<string, WithId<CommunityReplyDoc>[]> = Object.fromEntries(
  POSTS.map((p) => [
    p.id,
    p.replies.map((r, i) => ({
      id: replyId(p.id, i),
      authorId: r.author,
      body: r.body,
      status: 'visible' as const,
      ...(r.parent !== undefined ? { parentId: replyId(p.id, r.parent) } : {}),
      createdAt: ago(r.hoursAgo),
    })),
  ]),
);

/** Reactions keyed by `postId` or `postId/replyId`, shaped like the documents `useReactions` reads. */
export const FIXTURE_COMMUNITY_REACTIONS: Record<string, { id: string; uid: string; emoji: string }[]> =
  Object.fromEntries(
    POSTS.flatMap((p) => [
      [p.id, reactionDocs(p.reactions)] as const,
      ...p.replies.map((r, i) => [`${p.id}/${replyId(p.id, i)}`, reactionDocs(r.reactions)] as const),
    ]),
  );

/**
 * Everyone who can appear on the sample board, as directory rows: the sample
 * attendees and the sample speakers. The board looks bylines up here for
 * `demo-` ids, so a sample author keeps a name and photo even when the People
 * directory shows real people.
 */
export const FIXTURE_COMMUNITY_PEOPLE: WithId<DirectoryDoc>[] = [
  ...FIXTURE_ATTENDEES,
  ...FIXTURE_SPEAKERS.map((s) => ({
    id: s.id,
    uid: s.id,
    eventId: EVENT_ID,
    name: s.name,
    title: s.title,
    company: s.company,
    interests: [],
    updatedAt: s.updatedAt,
  })),
];
