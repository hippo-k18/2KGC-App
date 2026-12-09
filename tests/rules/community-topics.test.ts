/**
 * Community topics (T541): people type their own topics.
 *
 * A topic's id is the key of its title, and creating one moves the creator's
 * `communityTopicQuota` in the same batch. The attacks the brief names each
 * have a `describe` below: a forged creator, oversize text, spam past the
 * daily limit, and editing somebody else's topic.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TOPIC_RESERVED_PATTERN, TOPICS_PER_DAY, topicKey, utcDayIndex } from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const DEMO = 'demoU';
const NOCLAIM = 'noClaimU';
const EVENT = 'kgc-2027';

let env: RulesTestEnvironment;

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});
const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const asOrg = () =>
  env.authenticatedContext(ORG, claims(ORG, { roles: ['attendee', 'organizer'] })).firestore();
const asDemo = () => env.authenticatedContext(DEMO, claims(DEMO, { demo: true })).firestore();
const asNoClaim = () => env.authenticatedContext(NOCLAIM, { email: `${NOCLAIM}@kgc.test` }).firestore();

const today = () => utcDayIndex(Date.now());

function topicData(uid: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    eventId: EVENT,
    title,
    description: 'Bouldering after the sessions.',
    createdBy: uid,
    status: 'visible',
    postCount: 0,
    createdAt: serverTimestamp(),
    ...extra,
  };
}

/**
 * Creates a topic the way the app does: the topic and the quota in one batch.
 * `count` is what the quota will say afterwards.
 */
function createTopic(
  db: Firestore,
  uid: string,
  title: string,
  opts: { id?: string; count?: number; extra?: Record<string, unknown>; quota?: Record<string, unknown> | null } = {},
) {
  const id = opts.id ?? topicKey(title);
  const b = writeBatch(db);
  b.set(doc(db, 'communityTopics', id), topicData(uid, title, opts.extra));
  if (opts.quota !== null) {
    b.set(doc(db, 'communityTopicQuota', uid), {
      day: today(),
      count: opts.count ?? 1,
      lastTopicId: id,
      ...(opts.quota ?? {}),
    });
  }
  return b.commit();
}

function post(uid: string, category: string, extra: Record<string, unknown> = {}) {
  return {
    eventId: EVENT,
    authorId: uid,
    category,
    title: 'Hello',
    body: 'Anyone here?',
    status: 'visible',
    replyCount: 0,
    reactionCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

/** A post in an existing topic, with the counter move the rules require. */
function postIn(db: Firestore, uid: string, topicId: string, postId: string) {
  const b = writeBatch(db);
  b.set(doc(db, 'communityPosts', postId), post(uid, topicId));
  b.update(doc(db, 'communityTopics', topicId), {
    postCount: increment(1),
    lastPostAt: serverTimestamp(),
    lastPostId: postId,
  });
  return b.commit();
}

/** A post that creates its topic: post, topic holding it, quota. */
function postWithNewTopic(db: Firestore, uid: string, title: string, postId: string, count = 1) {
  const id = topicKey(title);
  const b = writeBatch(db);
  b.set(doc(db, 'communityPosts', postId), post(uid, id));
  b.set(
    doc(db, 'communityTopics', id),
    topicData(uid, title, { postCount: 1, lastPostAt: serverTimestamp(), lastPostId: postId }),
  );
  b.set(doc(db, 'communityTopicQuota', uid), { day: today(), count, lastTopicId: id });
  return b.commit();
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `kgc-rules-community-topics-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'communityTopics/bees'), {
      eventId: EVENT, title: 'Bees', createdBy: B, status: 'visible', postCount: 0,
    });
    await setDoc(doc(db, 'communityTopics/spam'), {
      eventId: EVENT, title: 'Spam', createdBy: B, status: 'hidden', postCount: 0,
    });
    await setDoc(doc(db, 'communityTopics/jobs'), {
      eventId: EVENT, title: 'Jobs', createdBy: B, status: 'visible', postCount: 3,
    });
  });
});

describe('creating a topic', () => {
  it('lets a registered attendee create a topic, with its quota', async () => {
    await assertSucceeds(createTopic(as(A), A, 'Graph people who climb'));
  });

  it('accepts a topic with no description', async () => {
    const db = as(A);
    const b = writeBatch(db);
    const d = topicData(A, 'GraphRAG');
    delete (d as Record<string, unknown>).description;
    b.set(doc(db, 'communityTopics/graphrag'), d);
    b.set(doc(db, 'communityTopicQuota', A), { day: today(), count: 1, lastTopicId: 'graphrag' });
    await assertSucceeds(b.commit());
  });

  it('lets a post create its own topic in one batch', async () => {
    await assertSucceeds(postWithNewTopic(as(A), A, 'GraphRAG in production', 'p1'));
  });

  it('refuses someone with no ticket claim, the demo login and nobody signed in', async () => {
    await assertFails(createTopic(asNoClaim(), NOCLAIM, 'Climbing'));
    await assertFails(createTopic(asDemo(), DEMO, 'Climbing'));
    await assertFails(createTopic(env.unauthenticatedContext().firestore(), A, 'Climbing'));
  });
});

describe('one topic per name', () => {
  it('refuses a second "GraphRAG" whatever the casing: the id is taken', async () => {
    await assertSucceeds(createTopic(as(A), A, 'GraphRAG'));
    await assertFails(createTopic(as(B), B, 'graphrag'));
    await assertFails(createTopic(as(B), B, ' GRAPHRAG '.trim()));
  });

  it('refuses an id that is not the key of the title', async () => {
    await assertFails(createTopic(as(A), A, 'GraphRAG', { id: 'GraphRAG' }));
    await assertFails(createTopic(as(A), A, 'GraphRAG', { id: 'something-else' }));
  });

  it('refuses a title with fewer than two letters or numbers', async () => {
    await assertFails(createTopic(as(A), A, 'C++', { id: 'c' }));
  });
});

describe('attack: forged creator', () => {
  it('refuses createdBy naming somebody else', async () => {
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { createdBy: B } }));
  });

  it('refuses moving somebody else\'s quota', async () => {
    const db = as(A);
    const b = writeBatch(db);
    b.set(doc(db, 'communityTopics/climbing'), topicData(A, 'Climbing'));
    b.set(doc(db, 'communityTopicQuota', B), { day: today(), count: 1, lastTopicId: 'climbing' });
    await assertFails(b.commit());
  });

  it('refuses a pin, a hidden status, a pre-counted topic or a client-chosen time', async () => {
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { pinned: true } }));
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { status: 'hidden' } }));
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { postCount: 9 } }));
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { createdAt: new Date(2020, 0, 1) } }));
  });

  it('refuses claiming a post that is not new, not yours or not filed here', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'communityPosts/old'), post(A, 'climbing'));
    });
    await assertFails(
      createTopic(as(A), A, 'Climbing', {
        extra: { postCount: 1, lastPostAt: serverTimestamp(), lastPostId: 'old' },
      }),
    );
    await assertFails(
      createTopic(as(A), A, 'Climbing', {
        extra: { postCount: 1, lastPostAt: serverTimestamp(), lastPostId: 'nope' },
      }),
    );
  });
});

describe('attack: impersonating the organizers', () => {
  const reserved = [
    'Official KGC updates',
    'From the Organizers',
    'Organiser help desk',
    'Announcements',
    'KGC team corner',
    'Ask the admins',
    'Staff only',
  ];
  for (const title of reserved) {
    it(`refuses "${title}"`, async () => {
      await assertFails(createTopic(as(A), A, title));
    });
  }

  it('keeps the reserved pattern the same in the rules and in @kgc/shared', () => {
    const rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8');
    expect(rules).toContain(`!t.lower().matches('(?s)${TOPIC_RESERVED_PATTERN}')`);
  });

  it('refuses a reserved word after a line break', async () => {
    await assertFails(createTopic(as(A), A, 'Hello\nOrganizer news', { id: 'hello-organizer-news' }));
  });

  it('refuses control characters and double spaces', async () => {
    await assertFails(createTopic(as(A), A, 'Hello\nthere', { id: 'hello-there' }));
    await assertFails(createTopic(as(A), A, 'Hello\tthere', { id: 'hello-there' }));
    await assertFails(createTopic(as(A), A, 'Hello\u0000there', { id: 'hello-there' }));
    await assertFails(createTopic(as(A), A, 'Hello  there', { id: 'hello-there' }));
    await assertSucceeds(createTopic(as(A), A, 'Hello there', { id: 'hello-there' }));
  });
});

describe('attack: oversize and malformed text', () => {
  it('refuses a title under 3 or over 60 characters', async () => {
    await assertFails(createTopic(as(A), A, 'ab'));
    await assertFails(createTopic(as(A), A, 'x'.repeat(61)));
    await assertSucceeds(createTopic(as(A), A, 'x'.repeat(60)));
  });

  it('refuses untrimmed titles and non-strings', async () => {
    await assertFails(createTopic(as(A), A, '  Climbing  ', { id: 'climbing' }));
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { title: 42 } }));
  });

  it('refuses a description over 140 characters', async () => {
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { description: 'x'.repeat(141) } }));
  });

  it('refuses a blocked word in the title or description', async () => {
    await assertFails(createTopic(as(A), A, 'fuck graphs'));
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { description: 'what the fuck' } }));
  });

  it('refuses extra fields', async () => {
    await assertFails(createTopic(as(A), A, 'Climbing', { extra: { html: '<b>hi</b>' } }));
  });
});

describe('attack: spam past the daily limit', () => {
  it(`allows ${TOPICS_PER_DAY} topics in a day and refuses a sixth`, async () => {
    for (let n = 1; n <= TOPICS_PER_DAY; n++) {
      await assertSucceeds(createTopic(as(A), A, `Topic number ${n}`, { count: n }));
    }
    await assertFails(createTopic(as(A), A, 'Topic number six', { count: TOPICS_PER_DAY + 1 }));
  });

  it('refuses a topic without the quota move', async () => {
    await assertFails(createTopic(as(A), A, 'Climbing', { quota: null }));
  });

  it('refuses resetting the count, skipping it, or naming another day', async () => {
    await assertSucceeds(createTopic(as(A), A, 'First one', { count: 1 }));
    await assertFails(createTopic(as(A), A, 'Second one', { count: 1 }));
    await assertFails(createTopic(as(A), A, 'Second one', { count: 3 }));
    await assertFails(createTopic(as(A), A, 'Second one', { count: 2, quota: { day: today() + 1 } }));
    await assertSucceeds(createTopic(as(A), A, 'Second one', { count: 2 }));
  });

  it('starts again at 1 on a new day', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'communityTopicQuota', A), {
        day: today() - 1, count: 5, lastTopicId: 'old',
      });
    });
    await assertSucceeds(createTopic(as(A), A, 'New day', { count: 1 }));
  });

  it('refuses moving the quota with no topic behind it, or for a topic that already existed', async () => {
    await assertFails(
      setDoc(doc(as(A), 'communityTopicQuota', A), { day: today(), count: 1, lastTopicId: 'ghost' }),
    );
    await assertFails(
      setDoc(doc(as(A), 'communityTopicQuota', A), { day: today(), count: 1, lastTopicId: 'bees' }),
    );
  });

  it('keeps the slot used after deleting an empty topic', async () => {
    for (let n = 1; n <= TOPICS_PER_DAY; n++) {
      await assertSucceeds(createTopic(as(A), A, `Topic number ${n}`, { count: n }));
    }
    await assertSucceeds(deleteDoc(doc(as(A), 'communityTopics/topic-number-1')));
    await assertFails(createTopic(as(A), A, 'Topic number 1', { count: TOPICS_PER_DAY + 1 }));
    await assertFails(createTopic(as(A), A, 'Topic number 1', { count: 1 }));
  });
});

describe('attack: editing somebody else\'s topic', () => {
  it('refuses renaming, hiding, pinning or deleting B\'s topic', async () => {
    const ref = doc(as(A), 'communityTopics/bees');
    await assertFails(updateDoc(ref, { title: 'Mine now' }));
    await assertFails(updateDoc(ref, { status: 'hidden' }));
    await assertFails(updateDoc(ref, { pinned: true }));
    await assertFails(deleteDoc(ref));
  });

  it('refuses the creator renaming or pinning their own topic', async () => {
    const ref = doc(as(B), 'communityTopics/bees');
    await assertFails(updateDoc(ref, { title: 'Wasps' }));
    await assertFails(updateDoc(ref, { pinned: true }));
  });

  it('refuses a client organizer too: the dashboard writes organizer changes', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'communityTopics/bees'), { pinned: true }));
  });

  it('refuses moving the counter without a post', async () => {
    await assertFails(
      updateDoc(doc(as(A), 'communityTopics/bees'), {
        postCount: 1, lastPostAt: serverTimestamp(), lastPostId: 'nope',
      }),
    );
  });

  it('refuses reading another person\'s quota', async () => {
    await assertFails(getDoc(doc(as(A), 'communityTopicQuota', B)));
    await assertSucceeds(getDoc(doc(as(A), 'communityTopicQuota', A)));
  });
});

describe('deleting your own topic', () => {
  it('lets the creator delete an empty topic', async () => {
    await assertSucceeds(deleteDoc(doc(as(B), 'communityTopics/bees')));
  });

  it('refuses once a post has been filed there', async () => {
    await assertSucceeds(postIn(as(A), A, 'bees', 'pA1'));
    await assertFails(deleteDoc(doc(as(B), 'communityTopics/bees')));
  });
});

describe('posting', () => {
  it('files a post with no topic', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/p1'), post(A, '')));
  });

  it('files a post under an old category id, as older builds do', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/p1'), post(A, 'meetup')));
    // Somebody has since made a "Jobs" topic; an older build does not move it.
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/p2'), post(A, 'jobs')));
  });

  it('files a post in a topic with the counter move', async () => {
    await assertSucceeds(postIn(as(A), A, 'bees', 'pA1'));
    let data: Record<string, unknown> | undefined;
    await env.withSecurityRulesDisabled(async (ctx) => {
      data = (await getDoc(doc(ctx.firestore(), 'communityTopics/bees'))).data();
    });
    expect(data?.postCount).toBe(1);
    expect(data?.lastPostId).toBe('pA1');
  });

  it('refuses a post in a topic without the counter move', async () => {
    await assertFails(setDoc(doc(as(A), 'communityPosts/p1'), post(A, 'bees')));
  });

  it('refuses moving the counter twice for one post, or by two', async () => {
    await assertSucceeds(postIn(as(A), A, 'bees', 'pA1'));
    await assertFails(
      updateDoc(doc(as(A), 'communityTopics/bees'), {
        postCount: increment(1), lastPostAt: serverTimestamp(), lastPostId: 'pA1',
      }),
    );
    const db = as(B);
    const b = writeBatch(db);
    b.set(doc(db, 'communityPosts/pB1'), post(B, 'bees'));
    b.update(doc(db, 'communityTopics/bees'), {
      postCount: increment(2), lastPostAt: serverTimestamp(), lastPostId: 'pB1',
    });
    await assertFails(b.commit());
  });

  it('refuses a post in a hidden topic', async () => {
    await assertFails(postIn(as(A), A, 'spam', 'pA2'));
    await assertFails(setDoc(doc(as(A), 'communityPosts/p1'), post(A, 'spam')));
  });

  it('refuses a category that cannot name a topic', async () => {
    await assertFails(setDoc(doc(as(A), 'communityPosts/p1'), post(A, 'a/b')));
    await assertFails(setDoc(doc(as(A), 'communityPosts/p1'), post(A, 'x'.repeat(161))));
  });
});

describe('reading topics', () => {
  it('lists visible topics only', async () => {
    const vis = await assertSucceeds(
      getDocs(query(collection(as(A), 'communityTopics'), where('eventId', '==', EVENT), where('status', '==', 'visible'))),
    );
    expect(vis.docs.map((d) => d.id).sort()).toEqual(['bees', 'jobs']);
  });

  it('refuses an unfiltered list to an attendee, not to an organizer', async () => {
    await assertFails(getDocs(collection(as(A), 'communityTopics')));
    await assertSucceeds(getDocs(collection(asOrg(), 'communityTopics')));
  });

  it('hides a hidden topic from everyone but its creator', async () => {
    await assertFails(getDoc(doc(as(A), 'communityTopics/spam')));
    await assertSucceeds(getDoc(doc(as(B), 'communityTopics/spam')));
    await assertSucceeds(getDoc(doc(as(A), 'communityTopics/not-there')));
  });
});
