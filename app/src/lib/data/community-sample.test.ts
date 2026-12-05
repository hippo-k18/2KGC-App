import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { COMMUNITY_CATEGORIES, COMMUNITY_REACTIONS } from '@kgc/shared';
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
  FIXTURE_COMMUNITY_REACTIONS,
  FIXTURE_COMMUNITY_REPLIES,
} from '@/data/demo/community';
import { isFixtureId } from '@/data/demo/ids';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { addReply, editPost, SAMPLE_REFUSED, toggleReaction } from '@/lib/data/community';
import { sendMessage } from '@/lib/data/messages';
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

describe('sample community posts are read-only', () => {
  it('refuses a reply on a sample post without touching Firestore', async () => {
    expect(await addReply(SAMPLE_POST, 'me', 'hello')).toBe(SAMPLE_REFUSED);
    expect(await addReply(SAMPLE_POST, 'me', 'hello', SAMPLE_REPLY.id)).toBe(SAMPLE_REFUSED);
    expectNoWrite();
  });

  it('refuses an edit of a sample post', async () => {
    expect(await editPost(SAMPLE_POST, { title: 't', body: 'b' })).toBe(SAMPLE_REFUSED);
    expectNoWrite();
  });

  it('refuses a reaction on a sample post or one of its replies, adding or removing', async () => {
    expect(await toggleReaction({ postId: SAMPLE_POST }, 'me', '👍', [])).toBe(SAMPLE_REFUSED);
    expect(
      await toggleReaction({ postId: SAMPLE_POST, replyId: SAMPLE_REPLY.id }, 'me', '👍', [
        { id: 'me__thumbsup', uid: 'me', emoji: '👍' },
      ]),
    ).toBe(SAMPLE_REFUSED);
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

  it('refuses a message to a sample person', async () => {
    const res = await sendMessage('me', 'demo-u-01', 'hi');
    expect(res.ok).toBe(false);
    expectNoWrite();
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

  it('covers several categories, with replies, threads and reactions, and one empty thread', () => {
    const cats = new Set(FIXTURE_COMMUNITY_POSTS.map((p) => p.category));
    expect(cats.size).toBeGreaterThanOrEqual(5);
    for (const c of cats) expect(COMMUNITY_CATEGORIES.some((k) => k.id === c)).toBe(true);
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
