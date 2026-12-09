import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { isReactionEmoji } from '@kgc/shared';

import {
  keywordMap,
  MAX_EMOJI_VERSION,
  parseRecents,
  pickedReaction,
  pickerCategories,
  type UnicodeGroup,
} from './emoji-data-core';

const root = new URL('../../../node_modules/', import.meta.url);
const groups = JSON.parse(
  readFileSync(new URL('unicode-emoji-json/data-by-group.json', root), 'utf8'),
) as UnicodeGroup[];
const libData = JSON.parse(
  readFileSync(new URL('rn-emoji-keyboard/src/assets/emojis.json', root), 'utf8'),
) as { data: { emoji: string; keywords?: string[] }[] }[];

const categories = pickerCategories(groups, keywordMap(libData));

/** What rn-emoji-keyboard does to an emoji when a skin tone is chosen. */
function libraryTone(emoji: string, tone: string): string {
  const units = emoji.split('');
  const zwj = units.indexOf('‍');
  const vs = units.indexOf('️');
  if (zwj > 0) return [...units.slice(0, zwj), tone, ...units.slice(zwj)].join('');
  if (vs > 0) return [...units.slice(0, vs), tone, ...units.slice(vs)].join('');
  return emoji + tone;
}

describe('pickerCategories', () => {
  it('has the nine Unicode groups the library has icons for', () => {
    expect(categories.map((c) => c.title)).toEqual([
      'smileys_emotion', 'people_body', 'animals_nature', 'food_drink', 'travel_places',
      'activities', 'objects', 'symbols', 'flags',
    ]);
  });

  it('offers more than the library’s own 2018 list, up to the version phones draw', () => {
    const all = categories.flatMap((c) => c.data);
    expect(all.length).toBeGreaterThan(1800);
    expect(all.some((e) => e.emoji === '🥹')).toBe(true);
    expect(all.every((e) => parseFloat(e.v) <= MAX_EMOJI_VERSION)).toBe(true);
  });

  it('offers only what the rules accept', () => {
    for (const e of categories.flatMap((c) => c.data)) expect(isReactionEmoji(e.emoji), e.emoji).toBe(true);
  });

  it('searches by name words and by the library’s keywords', () => {
    const joy = categories[0].data.find((e) => e.emoji === '😂')!;
    expect(joy.keywords).toEqual(expect.arrayContaining(['face', 'tears', 'joy']));
    expect(joy.keywords.length).toBeGreaterThan(3);
  });

  it('turns every skin tone the library makes into a valid reaction', () => {
    const tones = ['\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'];
    let n = 0;
    for (const e of categories.flatMap((c) => c.data).filter((e) => e.toneEnabled)) {
      for (const t of tones) {
        expect(pickedReaction(libraryTone(e.emoji, t)), `${e.emoji} ${t}`).toBeDefined();
        n++;
      }
    }
    expect(n).toBeGreaterThan(1000);
  });
});

describe('pickedReaction', () => {
  it('fixes a tone before a variation selector and refuses text', () => {
    expect(pickedReaction('☝\u{1F3FB}️')).toBe('☝\u{1F3FB}');
    expect(pickedReaction('hi')).toBeUndefined();
  });
});

describe('parseRecents', () => {
  it('keeps only emoji, and survives junk', () => {
    expect(parseRecents(null)).toEqual([]);
    expect(parseRecents('not json')).toEqual([]);
    expect(parseRecents('{"a":1}')).toEqual([]);
    const ok = { emoji: '🦄', name: 'unicorn', v: '1.0', toneEnabled: false, keywords: [] };
    expect(parseRecents(JSON.stringify([ok, { emoji: 'text' }, null, 3]))).toEqual([ok]);
  });
});
