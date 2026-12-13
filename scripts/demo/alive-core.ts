import { DEMO_ID_PREFIX, correspondentIn, reactionDocId } from '@kgc/shared';

import type { FakePerson } from './plan.js';
import type { WatchClockEntry } from './watch.js';

/**
 * What the sample people in the Demo Conference do when a tester talks to
 * them (T522, "making fake people feel alive"), as pure decisions. `alive.ts`
 * runs them against Firestore once a minute from a cron; this file decides
 * who answers, with what, and when to stop, and is unit-tested offline.
 *
 * Every text a sample person sends this way ends in "(auto-reply)" (owner
 * default, 2026-12-06), so nobody thinks a real person is answering or
 * ignoring them. Choices are deterministic (hashed from ids), so a retried run
 * makes the same choice.
 */

export const AUTO_REPLY_LABEL = '(auto-reply)';
/** The runner's bookkeeping: server-only (no rules match block), deleted by a hard reset. */
export const ALIVE_STATE_PATH = 'demoAlive/state';
/** Canned replies per DM thread before the closing line. */
export const MAX_DM_REPLIES = 3;
/** How long a handled marker is kept. Longer than any lookback. */
export const HANDLED_TTL_MS = 2 * 24 * 3_600_000;

export const isFakeUid = (uid: string | undefined): boolean => typeof uid === 'string' && uid.startsWith(DEMO_ID_PREFIX);

export const labelled = (text: string) => `${text} ${AUTO_REPLY_LABEL}`;

/** FNV-1a, 32 bit. Stable across runs and machines. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const choose = <T>(list: readonly T[], seed: string): T => list[hash(seed) % list.length];

const TOPIC: Record<string, string> = {
  'Knowledge Graphs': 'the knowledge graph talks',
  'GenAI & LLMs': 'the GenAI and RAG track',
  'Ontologies & Taxonomies': 'the ontology sessions',
  'Data Engineering': 'the data engineering talks',
  'Analytics & BI': 'the graph analytics track',
  'Graph Databases': 'anything about graph databases',
  'Data Governance': 'the governance panel',
};

function topicOf(p: FakePerson, seed: string): string {
  const known = p.interests.filter((i) => TOPIC[i]);
  return known.length ? TOPIC[choose(known, seed)] : 'the main stage talks';
}

export function closingLine(): string {
  return labelled(
    "Thanks for chatting! I'm a sample attendee in the Demo Conference, so this is my last automatic reply. Enjoy trying the app.",
  );
}

/** Letters whose spoken name starts with a vowel sound, for acronyms like "ML". */
const VOWEL_SOUND_LETTERS = 'AEFHILMNORSX';

/**
 * "a" or "an" for a job title, or "" when it takes no article ("Head of
 * Data"). A first word in capitals is read letter by letter ("an ML
 * Researcher", "a CIO"); otherwise a vowel start gives "an".
 */
export function articleFor(title: string): '' | 'a' | 'an' {
  const t = title.trim();
  if (!t || /^head of\b/i.test(t)) return '';
  const word = t.split(/\s+/)[0];
  if (word.length > 1 && word === word.toUpperCase() && /^[A-Z]/.test(word)) {
    return VOWEL_SOUND_LETTERS.includes(word[0]) ? 'an' : 'a';
  }
  return /^[aeiou]/i.test(t) ? 'an' : 'a';
}

/** "I'm a Data Scientist at Fernway", with whatever parts the profile has. */
export function introSentence(title: string, company: string): string {
  const t = title.trim();
  const c = company.trim();
  if (!t) return c ? `I work at ${c}` : "I'm an attendee";
  const article = articleFor(t);
  const role = article ? `${article} ${t}` : t;
  return c ? `I'm ${role} at ${c}` : `I'm ${role}`;
}

/** ", Data Scientist at Fernway" after a name, or less when parts are missing. */
function nameTag(title: string, company: string): string {
  const t = title.trim();
  const c = company.trim();
  if (t && c) return `, ${t} at ${c}`;
  if (t) return `, ${t}`;
  return c ? ` from ${c}` : '';
}

/** The n-th (0-based) canned DM reply from a sample person. */
export function dmReplyText(p: FakePerson, n: number, seed: string): string {
  const first = p.name.split(' ')[0];
  if (p.role === 'speaker' && p.talks.length) {
    const talk = choose(p.talks, seed);
    const where = talk.room ? ` in the ${talk.room}` : '';
    const lines = [
      `Thanks for the message! My session "${talk.title}" is on ${talk.weekday}${where}. Come and say hi afterwards.`,
      'Good question. I will cover some of that in the Q&A, so please ask it there too and upvote it.',
      'Happy to keep talking at the next coffee break. Look for me near the Expo Hall.',
    ];
    return labelled(lines[Math.min(n, lines.length - 1)]);
  }
  const topic = topicOf(p, seed);
  const lines = [
    choose(
      [
        `Hi! Nice to meet you. ${introSentence(p.title, p.company)}, mostly here for ${topic}. Which sessions are you going to?`,
        `Hello! ${first} here${nameTag(p.title, p.company)}. I'm spending most of the week in ${topic}. What brings you to the conference?`,
      ],
      seed,
    ),
    `Sounds good. I'll be around ${topic} this afternoon if you want to find me.`,
    "Let's meet in the Expo Hall at the next break. I'll be near the coffee.",
  ];
  return labelled(lines[Math.min(n, lines.length - 1)]);
}

export interface ThreadView {
  id: string;
  participantIds: string[];
  lastSenderId?: string;
  lastMessageId?: string;
  lastMessageAtMs?: number;
}

export interface DmPlan {
  key: string;
  fakeUid: string;
  testerUid: string;
  text: string;
  /** The closing line: this thread gets nothing more. */
  final: boolean;
}

/**
 * Whether a sample person answers the latest message in a thread. Only when a
 * real account wrote last to exactly one sample person, the message is new to
 * us, and the thread has not used up its replies.
 */
export function planDm(
  t: ThreadView,
  repliesSoFar: number,
  handled: Record<string, number>,
  people: ReadonlyMap<string, FakePerson>,
): DmPlan | null {
  const sender = t.lastSenderId;
  if (!sender || isFakeUid(sender)) return null;
  const fakeUid = correspondentIn(t.participantIds, sender);
  if (!fakeUid || !isFakeUid(fakeUid)) return null;
  const person = people.get(fakeUid);
  if (!person) return null;
  const key = `dm:${t.id}:${t.lastMessageId ?? t.lastMessageAtMs ?? ''}`;
  if (handled[key]) return null;
  if (repliesSoFar > MAX_DM_REPLIES) return null;
  const final = repliesSoFar === MAX_DM_REPLIES;
  return {
    key,
    fakeUid,
    testerUid: sender,
    text: final ? closingLine() : dmReplyText(person, repliesSoFar, t.id),
    final,
  };
}

const POST_EMOJI = ['👍', '❤️', '🎉', '👏', '🙌', '🔥', '💯'] as const;

/**
 * Keyed by topic id: the old category ids, and since T541 the keys of the
 * topics the seed's posts carry. Anything else gets a generic reply.
 */
const POST_REPLIES: Record<string, readonly string[]> = {
  meetup: ['Count me in.', 'Sounds good, I will try to make it.'],
  meetups: ['Count me in.', 'Sounds good, I will try to make it.'],
  introductions: ['Welcome! Nice to meet you.', 'Hello! See you at the coffee break.'],
  'travel-and-rides': ['I might be on the same schedule. Will message you.'],
  questions: ['Good question. I would ask it in the session Q&A too.', 'Following this one, I was wondering the same.'],
  jobs: ['Shared with a friend who is looking.'],
  'ride-share': ['I might be on the same schedule. Will message you.'],
  'lost-and-found': ['Hope it turns up. The registration desk keeps found items.'],
  'ice-breakers': ['Welcome! Nice to meet you.', 'Hello! See you at the coffee break.'],
};
const GENERIC_REPLIES = ['Thanks for posting this.', 'Great point.'];

export interface PostView {
  id: string;
  authorId: string;
  category: string;
}

export interface PostPlan {
  key: string;
  reactions: { uid: string; emoji: string; id: string }[];
  reply?: { uid: string; body: string };
}

/**
 * One or two sample people react to a tester's new post, and on about a third
 * of posts one of them replies.
 */
export function planPost(p: PostView, attendees: readonly string[], handled: Record<string, number>): PostPlan | null {
  if (isFakeUid(p.authorId) || p.id.startsWith(DEMO_ID_PREFIX) || !attendees.length) return null;
  const key = `post:${p.id}`;
  if (handled[key]) return null;
  const h = hash(p.id);
  const count = 1 + (h % 2);
  const reactors = [...new Set(Array.from({ length: count }, (_, i) => attendees[(h + i * 7) % attendees.length]))];
  const reactions = reactors.map((uid, i) => {
    const emoji = POST_EMOJI[((h >>> 3) + i * 3) % POST_EMOJI.length];
    return { uid, emoji, id: reactionDocId(uid, emoji)! };
  });
  const plan: PostPlan = { key, reactions };
  if (h % 3 === 0) {
    const uid = attendees[(h >>> 5) % attendees.length];
    plan.reply = { uid, body: labelled(choose(POST_REPLIES[p.category] ?? GENERIC_REPLIES, p.id)) };
  }
  return plan;
}

/** Two to four sample upvotes on a tester's new Q&A question. */
export function planUpvotes(
  questionId: string,
  authorId: string,
  attendees: readonly string[],
  handled: Record<string, number>,
): { key: string; uids: string[] } | null {
  if (isFakeUid(authorId) || questionId.startsWith(DEMO_ID_PREFIX) || !attendees.length) return null;
  const key = `q:${questionId}`;
  if (handled[key]) return null;
  const h = hash(questionId);
  const n = 2 + (h % 3);
  const uids = [...new Set(Array.from({ length: n }, (_, i) => attendees[(h + i * 5) % attendees.length]))];
  return { key, uids };
}

/** Drops markers older than the TTL so the state document stays small. */
export function pruneHandled(handled: Record<string, number>, nowMs: number, ttlMs = HANDLED_TTL_MS) {
  return Object.fromEntries(Object.entries(handled).filter(([, at]) => nowMs - at < ttlMs));
}

/** A talk due within this long counts as "coming up": no re-anchor yet. */
export const REANCHOR_LOOKAHEAD_MS = 75 * 60_000;
/** Never re-anchor twice within this long, whatever the clock says. */
export const REANCHOR_MIN_GAP_MS = 30 * 60_000;

/**
 * Whether the programme should be re-anchored to now (T550): true when none of
 * today's streamed talks is live and none starts within the lookahead. That is
 * the evening after the last talk, the night, and the morning before the first
 * one, and after the date has changed. Lunch is not (the next talk is within
 * the hour), so a day that is running is never moved under anybody.
 */
export function needsReanchor(
  talks: Readonly<Record<string, WatchClockEntry>> | undefined,
  nowMs: number,
  lastAnchorAtMs?: number,
): boolean {
  if (lastAnchorAtMs !== undefined && nowMs - lastAnchorAtMs < REANCHOR_MIN_GAP_MS) return false;
  return !Object.values(talks ?? {}).some(
    (t) => t.startsAtMs - REANCHOR_LOOKAHEAD_MS <= nowMs && nowMs < t.endsAtMs,
  );
}

export interface WelcomePlan {
  key: string;
  fakeUid: string;
  testerUid: string;
  text: string;
}

/**
 * A first message for a tester's new demo account (T550), so Messages is not
 * empty and there is somebody to reply to. From a sample attendee chosen by
 * the uid; their auto-replies then follow as for any DM.
 */
export function planWelcome(
  testerUid: string,
  testerName: string | undefined,
  attendees: readonly FakePerson[],
  handled: Record<string, number>,
): WelcomePlan | null {
  if (!testerUid || isFakeUid(testerUid) || !attendees.length) return null;
  const key = `welcome:${testerUid}`;
  if (handled[key]) return null;
  const p = attendees[hash(testerUid) % attendees.length];
  const first = (testerName ?? '').trim().split(/\s+/)[0];
  // A name that is really an address (an account made before setup) is not used.
  const hello = first && !first.includes('@') ? `Hi ${first}!` : 'Hi!';
  const text = labelled(
    `${hello} ${p.name.split(' ')[0]} here${nameTag(p.title, p.company)}. I saw you just joined. ` +
      `Which sessions are you going to today? Reply here and I'll answer.`,
  );
  return { key, fakeUid: p.uid, testerUid, text };
}
