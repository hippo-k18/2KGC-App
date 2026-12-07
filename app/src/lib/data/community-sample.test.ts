import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { COMMUNITY_REACTIONS } from '@kgc/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Every Firestore write the community, safety and messaging modules can make,
 * replaced by spies, and `getDb` made to throw: a sample id that got as far as
 * the SDK fails these tests twice over.
 */
const writes = vi.hoisted(() => ({
  addDoc: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  commit: vi.fn(),
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    addDoc: writes.addDoc,
    setDoc: writes.setDoc,
    updateDoc: writes.updateDoc,
    deleteDoc: writes.deleteDoc,
    writeBatch: () => ({ set: vi.fn(), update: vi.fn(), commit: writes.commit }),
  };
});

// `counts.ts` imports expo-router, which pulls in React Native's Flow sources.
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }));

/** AsyncStorage, in memory: where sample activity goes instead (T509). */
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => disk.get(k) ?? null,
    setItem: async (k: string, v: string) => void disk.set(k, v),
    removeItem: async (k: string) => void disk.delete(k),
  },
}));

vi.mock('@/lib/firebase/client', () => ({
  getDb: () => {
    throw new Error('getDb reached with a sample id');
  },
  isFirebaseConfigured: () => false,
}));

import { FIXTURE_SPEAKERS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import {
  FIXTURE_COMMUNITY_PEOPLE,
  FIXTURE_COMMUNITY_POSTS,
  FIXTURE_COMMUNITY_TOPICS,
  FIXTURE_COMMUNITY_REACTIONS,
  FIXTURE_COMMUNITY_REPLIES,
} from '@/data/demo/community';
import { isFixtureId } from '@/data/demo/ids';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { addReply, createPost, createTopic, editPost, removeOwnTopic, SAMPLE_REFUSED, toggleReaction } from '@/lib/data/community';
import { sendDirectMessage, sendMessage } from '@/lib/data/messages';
import { readSampleLocal } from '@/lib/data/sample-local';
import {
  LOCAL_POST_PREFIX,
  parseSampleState,
  samplePostDocs,
  sampleTopicRecords,
  sampleMessageDocs,
  sampleReactionDocs,
  sampleReplyDocs,
  storageKeyFor,
} from '@/lib/data/sample-local-core';
import { blockUser, fileReport } from '@/lib/data/safety';

const SAMPLE_POST = FIXTURE_COMMUNITY_POSTS[0].id;
const SAMPLE_REPLY = FIXTURE_COMMUNITY_REPLIES[FIXTURE_COMMUNITY_POSTS.find((p) => FIXTURE_COMMUNITY_REPLIES[p.id].length)!.id][0];

function expectNoWrite() {
  expect(writes.addDoc).not.toHaveBeenCalled();
  expect(writes.setDoc).not.toHaveBeenCalled();
  expect(writes.updateDoc).not.toHaveBeenCalled();
  expect(writes.deleteDoc).not.toHaveBeenCalled();
  expect(writes.commit).not.toHaveBeenCalled();
}

beforeEach(() => {
  for (const fn of Object.values(writes)) fn.mockClear();
});

describe('sample community posts never reach Firestore', () => {
  it('keeps a reply on a sample post on this phone, per account (T509)', async () => {
    const uid = 'reply-user';
    expect((await addReply(SAMPLE_POST, uid, 'hello')).ok).toBe(true);
    expect((await addReply(SAMPLE_POST, uid, 'and you', SAMPLE_REPLY.id)).ok).toBe(true);
    expectNoWrite();
    const mine = sampleReplyDocs(readSampleLocal(uid), SAMPLE_POST, uid);
    expect(mine.map((r) => r.body)).toEqual(['hello', 'and you']);
    expect(mine[1].parentId).toBe(SAMPLE_REPLY.id);
    // Every local id still reads as a sample id, so every other guard holds.
    for (const r of mine) expect(isFixtureId(r.id)).toBe(true);
    // Written through to the phone's storage, and only under this account.
    expect(sampleReplyDocs(parseSampleState(disk.get(storageKeyFor(uid))), SAMPLE_POST, uid)).toHaveLength(2);
    expect(sampleReplyDocs(readSampleLocal('someone-else'), SAMPLE_POST, 'someone-else')).toEqual([]);
  });

  it('refuses an empty reply on a sample post', async () => {
    expect(await addReply(SAMPLE_POST, 'reply-user-2', '   ')).toBe(SAMPLE_REFUSED);
    expectNoWrite();
  });

  it('refuses an edit of a sample post', async () => {
    expect(await editPost(SAMPLE_POST, { title: 't', body: 'b' })).toBe(SAMPLE_REFUSED);
    expectNoWrite();
  });

  it('keeps a reaction on a sample post or reply on this phone, adding and removing (T509)', async () => {
    const uid = 'react-user';
    const post = { postId: SAMPLE_POST };
    const reply = { postId: SAMPLE_POST, replyId: SAMPLE_REPLY.id };
    expect((await toggleReaction(post, uid, '👍', [])).ok).toBe(true);
    expect((await toggleReaction(reply, uid, '🚀', [])).ok).toBe(true);
    expectNoWrite();
    const onPost = sampleReactionDocs(readSampleLocal(uid), SAMPLE_POST, uid);
    expect(onPost.map((r) => r.emoji)).toEqual(['👍']);
    expect(sampleReactionDocs(readSampleLocal(uid), `${SAMPLE_POST}/${SAMPLE_REPLY.id}`, uid).map((r) => r.emoji)).toEqual(['🚀']);
    // Tapping it again, with my reaction on screen, takes it off.
    expect((await toggleReaction(post, uid, '👍', onPost)).ok).toBe(true);
    expect(sampleReactionDocs(readSampleLocal(uid), SAMPLE_POST, uid)).toEqual([]);
    expectNoWrite();
  });

  it('refuses a report of a sample post or reply, and a block of a sample author', async () => {
    const report = await fileReport({
      reporterId: 'me',
      target: { type: 'communityPost', postId: SAMPLE_POST },
      reason: 'spam',
    });
    expect(report.ok).toBe(false);
    const replyReport = await fileReport({
      reporterId: 'me',
      target: { type: 'reply', postId: SAMPLE_POST, replyId: SAMPLE_REPLY.id },
      reason: 'spam',
    });
    expect(replyReport.ok).toBe(false);
    expect((await blockUser('me', FIXTURE_COMMUNITY_POSTS[0].authorId)).ok).toBe(false);
    expectNoWrite();
  });

  it('sendMessage itself still refuses a sample person', async () => {
    const res = await sendMessage('me', 'demo-u-01', 'hi');
    expect(res.ok).toBe(false);
    expectNoWrite();
  });

  it('a message to a sample person stays on this phone (T509)', async () => {
    const res = await sendDirectMessage('dm-user', 'demo-u-01', 'Hi Ana');
    expect(res.ok).toBe(true);
    expectNoWrite();
    expect(sampleMessageDocs(readSampleLocal('dm-user'), 'demo-u-01', 'dm-user').map((m) => m.body)).toEqual([
      'Hi Ana',
    ]);
  });

  it('a message to a real person goes to the real thread', async () => {
    // getDb throws in this file, so reaching it is the proof.
    await expect(sendDirectMessage('dm-user', 'realUid', 'hello')).rejects.toThrow(/getDb reached/);
    expect(sampleMessageDocs(readSampleLocal('dm-user'), 'realUid', 'dm-user')).toEqual([]);
  });

  it('still lets a real post through to the SDK (the guard is not a blanket refusal)', async () => {
    // getDb throws in this file, so reaching it shows up as a failed write
    // rather than as the sample refusal.
    const res = await addReply('realPostId', 'me', 'hello');
    expect(res).not.toBe(SAMPLE_REFUSED);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/getDb reached/);
  });
});

describe('topics in sample mode stay on this phone (T541)', () => {
  const ME = 'me-topics';

  it('creates a topic on the phone, one per name, and never calls Firestore', async () => {
    const r = await createTopic({ uid: ME, title: 'Bouldering', description: 'After the talks', sampleMode: true });
    expect(r.problem).toBeNull();
    const again = await createTopic({ uid: ME, title: '  BOULDERING ', sampleMode: true });
    expect(again.id).toBe(r.id);
    const topics = sampleTopicRecords(readSampleLocal(ME), ME);
    expect(topics).toHaveLength(1);
    expect(topics[0]).toMatchObject({ title: 'Bouldering', description: 'After the talks', createdBy: ME, local: true });
    expectNoWrite();
    expect(disk.get(storageKeyFor(ME))).toContain('Bouldering');
  });

  it('refuses an organizer-sounding or too-short name on the phone too', async () => {
    expect((await createTopic({ uid: ME, title: 'Official news', sampleMode: true })).problem).toMatch(/organizers/);
    expect((await createTopic({ uid: ME, title: 'ab', sampleMode: true })).problem).toMatch(/3 characters/);
  });

  it('files a post typed under a new topic on the phone, with the topic', async () => {
    const { done } = createPost(
      { authorId: ME, title: 'Who climbs?', body: 'Gym near the venue.' },
      { kind: 'new', id: 'climbing', title: 'Climbing' },
      true,
    );
    expect((await done).ok).toBe(true);
    const st = readSampleLocal(ME);
    const posts = samplePostDocs(st, ME, 'kgc-2027');
    const post = posts.find((p) => p.title === 'Who climbs?')!;
    expect(post.id.startsWith(LOCAL_POST_PREFIX)).toBe(true);
    expect(post.authorId).toBe(ME);
    expect(sampleTopicRecords(st, ME).find((t) => t.id === post.category)?.title).toBe('Climbing');
    expectNoWrite();
  });

  it('files a post in a bundled sample topic on the phone', async () => {
    const topic = FIXTURE_COMMUNITY_TOPICS[0];
    const { done } = createPost(
      { authorId: ME, title: 'Me too', body: 'Same here.' },
      { kind: 'existing', topic: { id: topic.id, sample: true } },
    );
    expect((await done).ok).toBe(true);
    expect(samplePostDocs(readSampleLocal(ME), ME, 'kgc-2027').some((p) => p.category === topic.id)).toBe(true);
    expectNoWrite();
  });

  it('deletes my empty on-phone topic and keeps one with a post in it', async () => {
    const st = readSampleLocal(ME);
    const [bouldering, climbing] = ['Bouldering', 'Climbing'].map(
      (t) => sampleTopicRecords(st, ME).find((x) => x.title === t)!,
    );
    expect((await removeOwnTopic(ME, bouldering)).ok).toBe(true);
    await removeOwnTopic(ME, climbing);
    const after = sampleTopicRecords(readSampleLocal(ME), ME).map((t) => t.title);
    expect(after).toEqual(['Climbing']);
    expectNoWrite();
  });

  it('refuses deleting a bundled sample topic', async () => {
    const t = FIXTURE_COMMUNITY_TOPICS[0];
    const r = await removeOwnTopic(ME, {
      id: t.id, title: t.title, status: 'visible', pinned: false, createdAt: 0, lastPostAt: 0, postCount: 0, sample: true,
    });
    expect(r).toBe(SAMPLE_REFUSED);
    expectNoWrite();
  });

  it('reads back what it stored, and drops a forged entry', () => {
    const raw = JSON.stringify({
      topics: [{ id: 'demo-local-t-x', title: 'X topic', at: 1 }, { id: 'real-id', title: 'Forged', at: 1 }],
      posts: [{ id: 'demo-local-p-1', topicId: 'demo-local-t-x', title: 'T', body: 'B', at: 2 }, { id: 'p', topicId: 'x', title: 'T', body: 'B', at: 2 }],
    });
    const st = parseSampleState(raw);
    expect(st.topics?.map((t) => t.id)).toEqual(['demo-local-t-x']);
    expect(st.posts?.map((p) => p.id)).toEqual(['demo-local-p-1']);
  });
});

describe('the sample board', () => {
  const people = new Set(FIXTURE_COMMUNITY_PEOPLE.map((p) => p.uid));

  it('uses only sample ids, unique, for posts, replies and reactions', () => {
    const ids = [
      ...FIXTURE_COMMUNITY_POSTS.map((p) => p.id),
      ...Object.values(FIXTURE_COMMUNITY_REPLIES).flat().map((r) => r.id),
    ];
    for (const id of ids) expect(isFixtureId(id), id).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is written only by the existing sample people', () => {
    expect(FIXTURE_COMMUNITY_PEOPLE.length).toBe(FIXTURE_ATTENDEES.length + FIXTURE_SPEAKERS.length);
    for (const p of FIXTURE_COMMUNITY_POSTS) expect(people.has(p.authorId), p.authorId).toBe(true);
    for (const r of Object.values(FIXTURE_COMMUNITY_REPLIES).flat()) expect(people.has(r.authorId), r.authorId).toBe(true);
    for (const list of Object.values(FIXTURE_COMMUNITY_REACTIONS)) {
      for (const r of list) expect(people.has(r.uid), r.uid).toBe(true);
    }
  });

  it('files posts under the topics the posts made, some under none, with replies, threads and reactions, and one empty thread', () => {
    // T541: no curated list. Six to eight topics, each one a post typed it.
    const topicIds = new Set(FIXTURE_COMMUNITY_TOPICS.map((t) => t.id));
    expect(topicIds.size).toBeGreaterThanOrEqual(6);
    expect(topicIds.size).toBeLessThanOrEqual(8);
    for (const p of FIXTURE_COMMUNITY_POSTS) expect(p.category === '' || topicIds.has(p.category), p.id).toBe(true);
    expect(FIXTURE_COMMUNITY_POSTS.some((p) => p.category === '')).toBe(true);
    for (const t of FIXTURE_COMMUNITY_TOPICS) {
      const filed = FIXTURE_COMMUNITY_POSTS.filter((p) => p.category === t.id);
      expect(t.postCount, t.id).toBe(filed.length);
      expect(t.id.startsWith('demo-topic-'), t.id).toBe(true);
    }
    // "graphrag" and "GraphRAG" were typed by two people; they are one topic.
    expect(FIXTURE_COMMUNITY_TOPICS.filter((t) => t.title.toLowerCase() === 'graphrag')).toHaveLength(1);
    const replies = Object.values(FIXTURE_COMMUNITY_REPLIES);
    expect(replies.some((r) => r.length === 0)).toBe(true);
    expect(replies.flat().some((r) => r.parentId)).toBe(true);
    for (const p of FIXTURE_COMMUNITY_POSTS) {
      expect(p.status).toBe('visible');
      for (const r of FIXTURE_COMMUNITY_REPLIES[p.id]) {
        if (r.parentId) expect(FIXTURE_COMMUNITY_REPLIES[p.id].some((x) => x.id === r.parentId)).toBe(true);
      }
    }
  });

  it('reacts only with the app’s emoji, once per person per emoji', () => {
    const allowed = new Set(COMMUNITY_REACTIONS.map((r) => r.emoji as string));
    for (const [key, list] of Object.entries(FIXTURE_COMMUNITY_REACTIONS)) {
      for (const r of list) expect(allowed.has(r.emoji), `${key} ${r.emoji}`).toBe(true);
      const ids = list.map((r) => r.id);
      expect(new Set(ids).size, key).toBe(ids.length);
    }
  });

  it('is newest first and dated in the past', () => {
    const times = FIXTURE_COMMUNITY_POSTS.map((p) => p.createdAt.toMillis());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    for (const t of times) expect(t).toBeLessThanOrEqual(Date.now());
  });

  it('uses no em or en dashes', () => {
    const text = JSON.stringify([FIXTURE_COMMUNITY_POSTS, FIXTURE_COMMUNITY_REPLIES]);
    expect(text).not.toMatch(/[–—]/);
  });
});

/**
 * The owner asked for the People tab to show sample people "with pfp and
 * images": every sample person has a bundled stock photo and every sample
 * sponsor and exhibitor a bundled logo, so nobody falls back to initials.
 * Read from the source tables and the asset folders, because `require` of an
 * image does not run under Vitest.
 */
describe('sample people and companies have pictures', () => {
  const root = resolve(__dirname, '../../..');
  const photosTable = readFileSync(resolve(root, 'src/lib/avatar/sample-photos.ts'), 'utf8') as string;
  const logosTable = readFileSync(resolve(root, 'src/data/demo/logos.ts'), 'utf8') as string;

  it('every sample attendee and speaker has a stock photo', () => {
    for (const p of FIXTURE_COMMUNITY_PEOPLE) {
      expect(photosTable.includes(`'${p.uid}': require('@/assets/sample-people/${p.uid}.jpg')`), p.uid).toBe(true);
      expect(existsSync(resolve(root, `assets/sample-people/${p.uid}.jpg`)), p.uid).toBe(true);
    }
  });

  it('every sample sponsor and exhibitor has a logo', () => {
    for (const c of [...FIXTURE_SPONSORS, ...FIXTURE_EXHIBITORS]) {
      expect(logosTable.includes(`'${c.id}': require('@/assets/images/demo-logos/${c.id}.png')`), c.id).toBe(true);
      expect(existsSync(resolve(root, `assets/images/demo-logos/${c.id}.png`)), c.id).toBe(true);
    }
  });
});
