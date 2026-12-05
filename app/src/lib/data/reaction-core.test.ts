import { describe, expect, it } from 'vitest';

import {
  chipsWithQuickRow,
  normaliseReaction,
  reactionToggle,
  reactionsSentence,
  summariseReactions,
} from './reaction-core';

describe('normaliseReaction', () => {
  it('reads the new per-emoji document', () => {
    expect(normaliseReaction({ id: 'u1__heart', uid: 'u1', emoji: '❤️' })).toEqual({
      docId: 'u1__heart',
      uid: 'u1',
      emoji: '❤️',
    });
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
  const docs = [
    { id: 'u1__heart', uid: 'u1', emoji: '❤️' },
    { id: 'u2', uid: 'u2', emoji: '👍' },
    { id: 'u1__thumbsup', uid: 'u1', emoji: '👍' },
    { id: 'u3__thumbsup', uid: 'u3', emoji: '👍' },
    // Old and new document for the same person and emoji: counted once.
    { id: 'u3', uid: 'u3', emoji: '👍' },
  ];

  it('counts each person once per emoji, in reaction-list order', () => {
    const s = summariseReactions(docs, 'u1');
    expect(s.map((x) => [x.emoji, x.count, x.mine])).toEqual([
      ['👍', 3, true],
      ['❤️', 1, true],
    ]);
    expect(s[0].uids).toEqual(['u2', 'u1', 'u3']);
  });

  it('marks nothing as mine for someone who has not reacted', () => {
    expect(summariseReactions(docs, 'u9').some((s) => s.mine)).toBe(false);
    expect(summariseReactions(docs, undefined).some((s) => s.mine)).toBe(false);
  });

  it('puts an emoji that is not on the list last', () => {
    const s = summariseReactions([{ id: 'x', uid: 'x', emoji: '🦄' }, ...docs], 'u1');
    expect(s.map((x) => x.emoji)).toEqual(['👍', '❤️', '🦄']);
  });

  it('says the counts for a screen reader', () => {
    expect(reactionsSentence(summariseReactions(docs, 'u1'))).toBe('👍 3, ❤️ 1');
    expect(reactionsSentence([])).toBe('');
  });
});

describe('chipsWithQuickRow', () => {
  it('always has the quick six, then anything else used', () => {
    const chips = chipsWithQuickRow(
      summariseReactions(
        [
          { id: 'a__fire', uid: 'a', emoji: '🔥' },
          { id: 'a__eyes', uid: 'a', emoji: '👀' },
        ],
        'a',
      ),
    );
    expect(chips.map((c) => `${c.emoji}${c.count}`)).toEqual([
      '👍0', '❤️0', '😂0', '🎉0', '🤔0', '👀1', '🔥1',
    ]);
  });
});

describe('reactionToggle', () => {
  const docs = [
    { id: 'u1', uid: 'u1', emoji: '👍' },
    { id: 'u2__heart', uid: 'u2', emoji: '❤️' },
  ];

  it('adds my per-emoji document', () => {
    expect(reactionToggle(docs, 'u1', '❤️')).toEqual({ action: 'add', docId: 'u1__heart' });
  });

  it('takes back an old-shape thumbs up by deleting that document', () => {
    expect(reactionToggle(docs, 'u1', '👍')).toEqual({ action: 'remove', docIds: ['u1'] });
  });

  it('removes both documents if old and new both exist', () => {
    const both = [...docs, { id: 'u1__thumbsup', uid: 'u1', emoji: '👍' }];
    expect(reactionToggle(both, 'u1', '👍')).toEqual({
      action: 'remove',
      docIds: ['u1', 'u1__thumbsup'],
    });
  });

  it('never touches someone else’s reaction', () => {
    expect(reactionToggle(docs, 'u1', '❤️').action).toBe('add');
  });

  it('does nothing for an emoji the rules would refuse', () => {
    expect(reactionToggle(docs, 'u1', '🦄')).toEqual({ action: 'none' });
  });
});
