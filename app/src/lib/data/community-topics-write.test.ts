import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * What `createPost` and `createTopic` hand to Firestore (T541), with the SDK
 * replaced by a recorder. The rules suite proves the server accepts exactly
 * these shapes; this proves the app sends them.
 */
const rec = vi.hoisted(() => ({
  ops: [] as { op: string; path: string; data?: Record<string, unknown> }[],
  quota: null as Record<string, unknown> | null,
  commit: vi.fn(async () => {}),
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  const ref = (path: string) => ({ path, id: path.split('/').pop()! });
  return {
    ...real,
    collection: (_db: unknown, ...p: string[]) => ({ path: p.join('/') }),
    doc: (a: { path?: string }, ...p: string[]) =>
      p.length ? ref(p.join('/')) : ref(`${a.path}/newPostId`),
    getDoc: async () => ({ data: () => rec.quota ?? undefined }),
    serverTimestamp: () => 'SERVER_TIME',
    increment: (n: number) => `INCREMENT_${n}`,
    writeBatch: () => ({
      set: (r: { path: string }, data: Record<string, unknown>) => rec.ops.push({ op: 'set', path: r.path, data }),
      update: (r: { path: string }, data: Record<string, unknown>) => rec.ops.push({ op: 'update', path: r.path, data }),
      commit: rec.commit,
    }),
  };
});
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock('@/lib/firebase/client', () => ({ getDb: () => ({}), isFirebaseConfigured: () => true }));

import { TOPICS_PER_DAY, utcDayIndex } from '@kgc/shared';

import { createPost, createTopic, topicWriteProblem } from '@/lib/data/community';

beforeEach(() => {
  rec.ops = [];
  rec.quota = null;
  rec.commit.mockClear();
});

const today = () => utcDayIndex(Date.now());

describe('createPost (T541)', () => {
  it('files a post with no topic, alone', async () => {
    const { done } = createPost({ authorId: 'u1', title: 'T', body: 'B' }, { kind: 'none' });
    expect((await done).ok).toBe(true);
    expect(rec.ops).toEqual([
      expect.objectContaining({ op: 'set', path: 'communityPosts/newPostId', data: expect.objectContaining({ category: '', authorId: 'u1', status: 'visible', replyCount: 0, reactionCount: 0 }) }),
    ]);
  });

  it('moves an existing topic in the same batch as the post', async () => {
    const { done } = createPost({ authorId: 'u1', title: 'T', body: 'B' }, { kind: 'existing', topic: { id: 'graphrag' } });
    expect((await done).ok).toBe(true);
    expect(rec.ops).toEqual([
      { op: 'update', path: 'communityTopics/graphrag', data: { postCount: 'INCREMENT_1', lastPostAt: 'SERVER_TIME', lastPostId: 'newPostId' } },
      expect.objectContaining({ op: 'set', path: 'communityPosts/newPostId', data: expect.objectContaining({ category: 'graphrag' }) }),
    ]);
    expect(rec.commit).toHaveBeenCalledTimes(1);
  });

  it('creates a typed topic holding the post, with the quota, in one batch', async () => {
    rec.quota = { day: today(), count: 2, lastTopicId: 'x' };
    const { done } = createPost(
      { authorId: 'u1', title: 'T', body: 'B' },
      { kind: 'new', id: 'climbing-gyms', title: 'Climbing gyms' },
    );
    expect((await done).ok).toBe(true);
    expect(rec.ops).toEqual([
      { op: 'set', path: 'communityTopicQuota/u1', data: { day: today(), count: 3, lastTopicId: 'climbing-gyms' } },
      {
        op: 'set',
        path: 'communityTopics/climbing-gyms',
        data: expect.objectContaining({ title: 'Climbing gyms', createdBy: 'u1', status: 'visible', postCount: 1, lastPostId: 'newPostId' }),
      },
      expect.objectContaining({ op: 'set', path: 'communityPosts/newPostId', data: expect.objectContaining({ category: 'climbing-gyms' }) }),
    ]);
  });

  it('refuses a new topic past the daily limit, before writing anything', async () => {
    rec.quota = { day: today(), count: TOPICS_PER_DAY, lastTopicId: 'x' };
    const { done } = createPost({ authorId: 'u1', title: 'T', body: 'B' }, { kind: 'new', id: 'one-more', title: 'One more' });
    const r = await done;
    expect(r.ok).toBe(false);
    expect(topicWriteProblem(r)).toMatch(/5 topics a day/);
    expect(rec.commit).not.toHaveBeenCalled();
  });
});

describe('createTopic (T541)', () => {
  it('writes an empty topic under its key, with the quota', async () => {
    const r = await createTopic({ uid: 'u1', title: '  GraphRAG   evals ', description: ' How ', sampleMode: false });
    expect(r).toEqual({ id: 'graphrag-evals', problem: null });
    expect(rec.ops).toEqual([
      { op: 'set', path: 'communityTopicQuota/u1', data: { day: today(), count: 1, lastTopicId: 'graphrag-evals' } },
      {
        op: 'set',
        path: 'communityTopics/graphrag-evals',
        data: expect.objectContaining({ title: 'GraphRAG evals', description: 'How', createdBy: 'u1', postCount: 0 }),
      },
    ]);
  });

  it('refuses an organizer-sounding name without writing', async () => {
    const r = await createTopic({ uid: 'u1', title: 'Official news', sampleMode: false });
    expect(r.problem).toMatch(/organizers/);
    expect(rec.ops).toEqual([]);
  });
});
