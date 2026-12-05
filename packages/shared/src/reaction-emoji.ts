/**
 * Any emoji as a community reaction (T505).
 *
 * Build 4 allowed 24 emoji, each stored under a short ASCII name
 * (`COMMUNITY_REACTIONS` in community.ts). From build 5 a reaction can be any
 * single emoji, and its key in the document id `{uid}__{key}` is the emoji's
 * code points in lowercase hex joined with `-`: 👍 is `1f44d`, 👩‍💻 is
 * `1f469-200d-1f4bb`. The old names still read, mapped to their emoji, so one
 * emoji counts once per person whichever build wrote it.
 *
 * What counts as "an emoji" is one emoji sequence by the shape Unicode gives
 * them (UTS #51): a keycap, a flag, a tag flag, or up to ten pictographs
 * joined by ZWJ, each with an optional variation selector and skin tone. That
 * is what makes text impossible: a letter or a digit can only appear as the
 * base of a keycap. `firestore.rules` holds the same pattern
 * (`reactionEmojiRulesPattern()`, pinned by test). The rules cannot also prove
 * that the key spells the emoji, so the app and the `reactionCount` trigger
 * check that (`reactionDocMatches`).
 */

/** Code point ranges a pictograph may come from. Letters and digits are not in them. */
const PICTOGRAPH_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00a9, 0x00a9], // ©
  [0x00ae, 0x00ae], // ®
  [0x203c, 0x203c], // ‼
  [0x2049, 0x2049], // ⁉
  [0x2122, 0x2122], // ™
  [0x2139, 0x2139], // ℹ
  [0x2194, 0x21aa], // arrows
  [0x231a, 0x23ff], // ⌚ to ⏺
  [0x24c2, 0x24c2], // Ⓜ
  [0x25aa, 0x2775], // geometric shapes, misc symbols, dingbats
  [0x2794, 0x27bf], // dingbats after the circled digits
  [0x2934, 0x2935], // ⤴ ⤵
  [0x2b05, 0x2b55], // ⬅ to ⭕
  [0x3030, 0x3030], // 〰
  [0x303d, 0x303d], // 〽
  [0x3297, 0x3297], // ㊗
  [0x3299, 0x3299], // ㊙
  [0x1f000, 0x1f0ff], // mahjong, dominoes, cards
  [0x1f170, 0x1f171], // 🅰 🅱
  [0x1f17e, 0x1f17f], // 🅾 🅿
  [0x1f18e, 0x1f18e], // 🆎
  [0x1f191, 0x1f19a], // 🆑 to 🆚
  [0x1f200, 0x1faff], // everything from 🈁 to the newest blocks, skin tones included
];

const ZWJ = 0x200d;
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const KEYCAP = 0x20e3;
const TONE_FIRST = 0x1f3fb;
const TONE_LAST = 0x1f3ff;
const RI_FIRST = 0x1f1e6;
const RI_LAST = 0x1f1ff;
const BLACK_FLAG = 0x1f3f4;
const TAG_FIRST = 0xe0020;
const TAG_LAST = 0xe007e;
const CANCEL_TAG = 0xe007f;

/** The most code points a key may name, and the most UTF-16 units an emoji may be. */
export const REACTION_MAX_CODE_POINTS = 10;
export const REACTION_MAX_LENGTH = 32;

/** What the rules require of the key part of a new-shape reaction id. */
export const REACTION_KEY_PATTERN = /^[0-9a-f]{1,6}(-[0-9a-f]{1,6}){0,9}$/;

type Dialect = "js" | "re2";

const cp = (n: number, d: Dialect) => {
  const h = n.toString(16).toUpperCase();
  return d === 'js' ? `\\u{${h}}` : `\\x{${h}}`;
};
const range = ([a, b]: readonly [number, number], d: Dialect) =>
  a === b ? cp(a, d) : `${cp(a, d)}-${cp(b, d)}`;

/** One emoji sequence, written once for JS (`u` flag) and once for the rules' RE2. */
function emojiPatternSource(d: Dialect): string {
  const pict = `[${PICTOGRAPH_RANGES.map((r) => range(r, d)).join('')}]`;
  const vs = `[${cp(VS15, d)}${cp(VS16, d)}]`;
  const tone = `[${range([TONE_FIRST, TONE_LAST], d)}]`;
  const element = `${pict}${vs}?${tone}?`;
  const keycap = `[0-9#*]${cp(VS16, d)}?${cp(KEYCAP, d)}`;
  const flag = `[${range([RI_FIRST, RI_LAST], d)}]{2}`;
  const tagFlag = `${cp(BLACK_FLAG, d)}[${range([TAG_FIRST, TAG_LAST], d)}]{1,8}${cp(CANCEL_TAG, d)}`;
  const zwjSeq = `${element}(?:${cp(ZWJ, d)}${element}){0,${REACTION_MAX_CODE_POINTS - 1}}`;
  return `^(?:${keycap}|${flag}|${tagFlag}|${zwjSeq})$`;
}

const EMOJI_PATTERN = new RegExp(emojiPatternSource('js'), 'u');

/**
 * The regular expression `firestore.rules` checks `emoji` with, as it is
 * written there (inside single quotes, backslashes doubled).
 */
export function reactionEmojiRulesPattern(): string {
  return emojiPatternSource('re2').replace(/\\/g, '\\\\');
}

function codePoints(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) out.push(ch.codePointAt(0)!);
  return out;
}

/** `👩‍💻` → `1f469-200d-1f4bb`. */
export function emojiKey(emoji: string): string {
  return codePoints(emoji)
    .map((n) => n.toString(16))
    .join('-');
}

/** The emoji a key spells, or undefined if it is not a key at all. */
export function emojiFromKey(key: string): string | undefined {
  if (!REACTION_KEY_PATTERN.test(key)) return undefined;
  const points = key.split('-').map((h) => parseInt(h, 16));
  if (points.some((n) => n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff))) return undefined;
  return String.fromCodePoint(...points);
}

/** One emoji, within the limits the rules hold. */
export function isReactionEmoji(emoji: unknown): emoji is string {
  return (
    typeof emoji === 'string' &&
    emoji.length >= 1 &&
    emoji.length <= REACTION_MAX_LENGTH &&
    codePoints(emoji).length <= REACTION_MAX_CODE_POINTS &&
    EMOJI_PATTERN.test(emoji)
  );
}

/**
 * The form a reaction is written in. A picker can put a variation selector
 * after a skin tone (`☝🏻️`), which is not a valid sequence: the tone already
 * makes it an emoji, so the selector goes.
 */
export function canonicalReactionEmoji(emoji: string): string {
  let out = '';
  let prevTone = false;
  for (const ch of emoji) {
    const n = ch.codePointAt(0)!;
    if (prevTone && n === VS16) continue;
    out += ch;
    prevTone = n >= TONE_FIRST && n <= TONE_LAST;
  }
  return out;
}

/**
 * What makes two reactions the same emoji: the emoji without variation
 * selectors, so `❤` and `❤️` count once.
 */
export function reactionIdentity(emoji: string): string {
  return emoji.replace(/[︎️]/g, '');
}
