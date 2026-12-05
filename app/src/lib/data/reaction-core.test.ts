import { describe, expect, it } from 'vitest';

import {
  chipsWithQuickRow,
  myReactionIdentities,
  normaliseReaction,
  reactionToggle,
  reactionsSentence,
  summariseReactions,
  type RawReaction,
} from './reaction-core';

/** A Firestore Timestamp, as far as the ordering cares. */
const at = (ms: number) => ({ toMillis: () => ms });

describe('normaliseReaction', () => {
  it('reads a build 5 document, whose key spells its emoji', () => {
    expect(normaliseReaction({ id: 'u1__1f984', uid: 'u1', emoji: '🦄' })).toEqual({
      docId: 'u1__1f984',
      uid: 'u1',
      emoji: '🦄',
    });
    expect(normaliseReaction({ id: 'u1__1f469-200d-1f4bb', uid: 'u1', emoji: '👩‍💻' })?.emoji).toBe(
      '👩‍💻',
    );
  });

  it('drops a build 5 document whose key does not spell its emoji, or that is not one emoji', () => {
    expect(normaliseReaction({ id: 'u1__1f984', uid: 'u1', emoji: '👍' })).toBeNull();
    expect(normaliseReaction({ id: 'u1__1f44d', uid: 'u1', emoji: 'hello' })).toBeNull();
    expect(normaliseReaction({ id: 'u1__zzz', uid: 'u1', emoji: '👍' })).toBeNull();
  });

  it('reads a build 4 document as the emoji its name stands for', () => {
    expect(normaliseReaction({ id: 'u1__heart', uid: 'u1', emoji: '❤️' })).toEqual({
      docId: 'u1__heart',
      uid: 'u1',
      emoji: '❤️',
    });
    expect(normaliseReaction({ id: 'u1__heart', uid: 'u1', emoji: '👍' })?.emoji).toBe('❤️');
  });

  it('reads a document from before T498 as a thumbs up', () => {
    expect(normaliseReaction({ id: 'u1', uid: 'u1', emoji: '👍' })?.emoji).toBe('👍');
    expect(normaliseReaction({ id: 'u2' })).toEqual({ docId: 'u2', uid: 'u2', emoji: '👍' });
  });

  it('takes the uid from the id when the field is missing', () => {
    expect(normaliseReaction({ id: 'u3__tada', emoji: '🎉' })?.uid).toBe('u3');
  });
});

describe('summariseReactions', () => {
  const docs: RawReaction[] = [
    { id: 'u1__heart', uid: 'u1', emoji: '❤️', createdAt: at(20) },
    { id: 'u2', uid: 'u2', emoji: '👍' },
    { id: 'u1__thumbsup', uid: 'u1', emoji: '👍', createdAt: at(10) },
    { id: 'u3__1f44d', uid: 'u3', emoji: '👍', createdAt: at(30) },
    // Old and new document for the same person and emoji: counted once.
    { id: 'u3', uid: 'u3', emoji: '👍' },
  ];

  it('counts each person once per emoji, whichever build wrote it', () => {
    const s = summariseReactions(docs, 'u1');
    expect(s.map((x) => [x.emoji, x.count, x.mine])).toEqual([
      ['👍', 3, true],
      ['❤️', 1, true],
    ]);
    expect(s[0].uids).toEqual(['u2', 'u3', 'u1']);
  });

  it('merges a build 4 name, a build 5 key and a missing variation selector into one emoji', () => {
    const s = summariseReactions(
      [
        { id: 'a__heart', uid: 'a', emoji: '❤️', createdAt: at(1) },
        { id: 'a__2764-fe0f', uid: 'a', emoji: '❤️', createdAt: at(2) },
        { id: 'b__2764', uid: 'b', emoji: '❤', createdAt: at(3) },
      ],
      'b',
    );
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ emoji: '❤️', count: 2, mine: true, uids: ['a', 'b'] });
  });

  it('puts the emoji used first, first, and a pending write last', () => {
    const s = summariseReactions(
      [
        { id: 'a__1f984', uid: 'a', emoji: '🦄', createdAt: at(300) },
        { id: 'b__1f680', uid: 'b', emoji: '🚀', createdAt: null },
        { id: 'c__1f525', uid: 'c', emoji: '🔥', createdAt: at(100) },
        { id: 'd__1f984', uid: 'd', emoji: '🦄', createdAt: at(50) },
      ],
      undefined,
    );
    expect(s.map((x) => x.emoji)).toEqual(['🦄', '🔥', '🚀']);
    expect(s[0].uids).toEqual(['d', 'a']);
  });

  it('marks nothing as mine for someone who has not reacted', () => {
    expect(summariseReactions(docs, 'u9').some((s) => s.mine)).toBe(false);
    expect(summariseReactions(docs, undefined).some((s) => s.mine)).toBe(false);
  });

  it('gives my emoji as identities for the picker', () => {
    const mine = myReactionIdentities(summariseReactions([{ id: 'a__2764', uid: 'a', emoji: '❤' }], 'a'));
    expect(mine.has('❤')).toBe(true);
  });

  it('says the counts for a screen reader', () => {
    expect(reactionsSentence(summariseReactions(docs, 'u1'))).toBe('👍 3, ❤️ 1');
    expect(reactionsSentence([])).toBe('');
  });
});

describe('chipsWithQuickRow', () => {
  it('always has the quick six, then anything else in the order first used', () => {
    const chips = chipsWithQuickRow(
      summariseReactions(
        [
          { id: 'a__1f984', uid: 'a', emoji: '🦄', createdAt: at(5) },
          { id: 'a__fire', uid: 'a', emoji: '🔥', createdAt: at(1) },
          { id: 'a__eyes', uid: 'a', emoji: '👀', createdAt: at(2) },
          { id: 'b__2764', uid: 'b', emoji: '❤', createdAt: at(3) },
        ],
        'a',
      ),
    );
    expect(chips.map((c) => `${c.emoji}${c.count}`)).toEqual([
      '👍0', '❤️1', '😂0', '🎉0', '🤔0', '👀1', '🔥1', '🦄1',
    ]);
  });
});

describe('reactionToggle', () => {
  const docs: RawReaction[] = [
    { id: 'u1', uid: 'u1', emoji: '👍' },
    { id: 'u2__heart', uid: 'u2', emoji: '❤️' },
  ];

  it('adds my per-emoji document under the code point key', () => {
    expect(reactionToggle(docs, 'u1', '❤️')).toEqual({
      action: 'add',
      docId: 'u1__2764-fe0f',
      emoji: '❤️',
    });
    expect(reactionToggle(docs, 'u1', '🧑🏾‍🚀')).toEqual({
      action: 'add',
      docId: 'u1__1f9d1-1f3fe-200d-1f680',
      emoji: '🧑🏾‍🚀',
    });
  });

  it('writes the list form of an emoji on the old list', () => {
    expect(reactionToggle([], 'u1', '❤')).toEqual({ action: 'add', docId: 'u1__2764-fe0f', emoji: '❤️' });
  });

  it('takes back an old-shape thumbs up by deleting that document', () => {
    expect(reactionToggle(docs, 'u1', '👍')).toEqual({ action: 'remove', docIds: ['u1'] });
  });

  it('removes every document of mine for that emoji, from any build', () => {
    const all = [
      ...docs,
      { id: 'u1__thumbsup', uid: 'u1', emoji: '👍' },
      { id: 'u1__1f44d', uid: 'u1', emoji: '👍' },
    ];
    expect(reactionToggle(all, 'u1', '👍')).toEqual({
      action: 'remove',
      docIds: ['u1', 'u1__thumbsup', 'u1__1f44d'],
    });
  });

  it('never touches someone else’s reaction', () => {
    expect(reactionToggle(docs, 'u1', '❤️').action).toBe('add');
  });

  it('does nothing for text', () => {
    expect(reactionToggle(docs, 'u1', 'lol')).toEqual({ action: 'none' });
    expect(reactionToggle(docs, 'u1', '👍👍')).toEqual({ action: 'none' });
  });
});
