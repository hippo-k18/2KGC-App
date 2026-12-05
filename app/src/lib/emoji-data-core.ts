import { canonicalReactionEmoji, isReactionEmoji } from '@kgc/shared';

/**
 * The emoji the reaction picker offers (T505), in the shape `rn-emoji-keyboard`
 * takes. Pure, so it is tested without React Native.
 *
 * The library ships its own list, but it stops at Emoji 11 (2018), so 🥹 and
 * 🫶 were missing. The list here comes from `unicode-emoji-json` (Unicode's
 * own data), up to `MAX_EMOJI_VERSION`, with the library's search keywords
 * laid over it where it has them.
 */

/** Newer emoji show as an empty box on phones that predate them. 15.1 is iOS 17.4 and Android 15. */
export const MAX_EMOJI_VERSION = 15.1;

export interface UnicodeEmoji {
  emoji: string;
  name: string;
  slug: string;
  skin_tone_support: boolean;
  emoji_version: string;
}

export interface UnicodeGroup {
  name: string;
  slug: string;
  emojis: UnicodeEmoji[];
}

/** `JsonEmoji` in rn-emoji-keyboard. */
export interface PickerEmoji {
  emoji: string;
  name: string;
  v: string;
  toneEnabled: boolean;
  keywords: string[];
}

export interface PickerCategory {
  title: string;
  data: PickerEmoji[];
}

const strip = (e: string) => e.replace(/️/g, '');

/**
 * Unicode's groups as picker categories. `keywordsFor` gives extra search
 * words for an emoji (matched with and without its variation selector).
 * Anything the reaction rules would refuse is left out, so nothing in the
 * picker can fail to save.
 */
export function pickerCategories(
  groups: UnicodeGroup[],
  extraKeywords: ReadonlyMap<string, readonly string[]>,
  maxVersion = MAX_EMOJI_VERSION,
): PickerCategory[] {
  return groups.map((g) => ({
    title: g.slug,
    data: g.emojis
      .filter((e) => parseFloat(e.emoji_version) <= maxVersion && isReactionEmoji(e.emoji))
      .map((e) => ({
        emoji: e.emoji,
        name: e.name,
        v: e.emoji_version,
        toneEnabled: e.skin_tone_support,
        keywords: [
          ...new Set([
            ...e.slug.split('_'),
            ...(extraKeywords.get(e.emoji) ?? extraKeywords.get(strip(e.emoji)) ?? []),
          ]),
        ],
      })),
  }));
}

/** The library's keywords by emoji, from its own data. */
export function keywordMap(
  categories: ReadonlyArray<{ data: ReadonlyArray<{ emoji: string; keywords?: string[] }> }>,
): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const c of categories) {
    for (const e of c.data) {
      if (!e.keywords?.length) continue;
      m.set(e.emoji, e.keywords);
      m.set(strip(e.emoji), e.keywords);
    }
  }
  return m;
}

/**
 * What the picker hands back, made into a reaction: a skin tone the library
 * put before a variation selector is fixed (`canonicalReactionEmoji`), and
 * anything that still is not one emoji gives undefined.
 */
export function pickedReaction(emoji: string): string | undefined {
  const e = canonicalReactionEmoji(emoji);
  return isReactionEmoji(e) ? e : undefined;
}

/** Recently used emoji, newest first, as kept on the phone. */
export const RECENT_LIMIT = 30;

export function parseRecents(raw: string | null): PickerEmoji[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (e): e is PickerEmoji =>
          !!e && typeof e === 'object' && isReactionEmoji((e as PickerEmoji).emoji),
      )
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}
