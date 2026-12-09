/**
 * Any emoji as a reaction (T505).
 *
 * The id is `{uid}__{key}` with the key the emoji's code points in hex. The
 * rules accept one emoji sequence and nothing else, so text cannot be stored
 * as a reaction, and they still accept what build 4 writes (`{uid}__thumbsup`).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

import { COMMUNITY_REACTIONS, emojiKey, reactionDocId } from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const DEMO = 'demoU';

let env: RulesTestEnvironment;

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});
const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const asDemo = () => env.authenticatedContext(DEMO, claims(DEMO, { demo: true })).firestore();

const POST = 'communityPosts/p1';
const R1 = `${POST}/replies/r1/reactions`;
const reaction = (uid: string, emoji: unknown) => ({ uid, emoji, createdAt: serverTimestamp() });
const hexId = (uid: string, emoji: string) => `${uid}__${emojiKey(emoji)}`;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `kgc-rules-any-emoji-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, POST), {
      eventId: 'kgc-2027', authorId: B, category: 'questions', title: 'Hello', body: 'Hi all',
      status: 'visible', replyCount: 0, reactionCount: 0,
    });
    await setDoc(doc(db, `${POST}/replies/r1`), { authorId: B, body: 'First', status: 'visible' });
  });
});

/** Every shape of emoji sequence Unicode has. */
const ACCEPTED = [
  '👍', // one pictograph
  '😀',
  '🫠', // a newer one (Emoji 14)
  '🫎', // Emoji 15
  '🙂‍↕️', // Emoji 15.1 ZWJ with a variation selector
  '❤️', // variation selector
  '❤', // without one
  '☕',
  '👍🏽', // skin tone
  '👩‍💻', // ZWJ
  '👩🏿‍💻', // ZWJ with a tone
  '👨‍👩‍👧‍👦', // family, seven code points
  '🧑🏻‍🤝‍🧑🏼', // two tones
  '👩🏻‍❤️‍💋‍👨🏼', // ten code points, the longest
  '🏳️‍🌈', // ZWJ flag
  '🏳️‍⚧️',
  '🇺🇸', // regional indicator flag
  '🇯🇵',
  '🏴󠁧󠁢󠁳󠁣󠁴󠁿', // tag sequence flag (Scotland)
  '1️⃣', // keycaps
  '#️⃣',
  '*️⃣',
  '©️',
  'ℹ️',
  '🅰️',
];

/** Text, and text dressed as emoji. */
const REFUSED = [
  'a',
  'hello',
  '1',
  '42',
  '#',
  ' ',
  '',
  '👍 ', // trailing space
  ' 👍',
  '👍👍', // two emoji
  '🇺🇸🇬🇧',
  'ok👍',
  '👍ok',
  '🄰', // squared Latin letter
  '🇦', // a lone regional indicator
  '❶', // dingbat digit
  '‍', // a joiner on its own
  '👍‍', // a joiner with nothing after it
  '\u{1F3F4}\u{E0067}', // an unterminated tag sequence
  '1⃣⃣',
  '<script>',
  'Ａ', // fullwidth letter
];

describe('any emoji', () => {
  it('accepts every shape of emoji sequence, with the hex key', async () => {
    for (const emoji of ACCEPTED) {
      await assertSucceeds(setDoc(doc(as(A), `${POST}/reactions/${hexId(A, emoji)}`), reaction(A, emoji)));
    }
  });

  it('builds the same id in the app as the rules accept', async () => {
    for (const emoji of ['🚀', '👩‍💻', '🇫🇷', '🦄']) {
      await assertSucceeds(
        setDoc(doc(as(A), `${POST}/reactions/${reactionDocId(A, emoji)}`), reaction(A, emoji)),
      );
    }
  });

  it('refuses text and anything that is not exactly one emoji', async () => {
    for (const emoji of REFUSED) {
      // Whatever key the writer picks, hex or not.
      await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__1f44d`), reaction(A, emoji)));
      if (emoji) {
        await assertFails(
          setDoc(doc(as(A), `${POST}/reactions/${hexId(A, emoji)}`), reaction(A, emoji)),
        );
      }
    }
  });

  it('refuses an emoji field that is not a string, or too long', async () => {
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__1f44d`), reaction(A, 1)));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__1f44d`), reaction(A, null)));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__1f44d`), reaction(A, ['👍'])));
    // Eleven pictographs joined: past both the length and the ten code points.
    const long = Array(11).fill('😀').join('‍');
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__1f600`), reaction(A, long)));
  });

  it('refuses a key that is not lowercase hex code points', async () => {
    const bad = [
      '1F44D', // uppercase
      '1f44d-', // trailing dash
      '-1f44d',
      '1f44d--200d',
      '1234567', // seven digits
      'g1f44d',
      '1f44d 1f44e',
      '1-2-3-4-5-6-7-8-9-a-b', // eleven parts
      '',
    ];
    for (const key of bad) {
      await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__${key}`), reaction(A, '👍')));
    }
  });

  it('refuses writing as someone else, by path or by field', async () => {
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${hexId(A, '🦄')}`), reaction(A, '🦄')));
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${hexId(A, '🦄')}`), reaction(B, '🦄')));
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${hexId(B, '🦄')}`), reaction(A, '🦄')));
    // A uid that only starts like mine.
    await assertFails(
      setDoc(doc(as(A), `${POST}/reactions/${A}x__${emojiKey('🦄')}`), reaction(A, '🦄')),
    );
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}_1f984`), reaction(A, '🦄')));
  });

  it('refuses extra keys, the demo login and a missing reply', async () => {
    await assertFails(
      setDoc(doc(as(A), `${POST}/reactions/${hexId(A, '🦄')}`), { ...reaction(A, '🦄'), n: 1 }),
    );
    await assertFails(
      setDoc(doc(asDemo(), `${POST}/reactions/${hexId(DEMO, '🦄')}`), reaction(DEMO, '🦄')),
    );
    await assertFails(
      setDoc(doc(as(A), `${POST}/replies/ghost/reactions/${hexId(A, '🦄')}`), reaction(A, '🦄')),
    );
  });

  it('works the same on a reply, and the owner can take it back', async () => {
    await assertSucceeds(setDoc(doc(as(A), `${R1}/${hexId(A, '🧑🏾‍🚀')}`), reaction(A, '🧑🏾‍🚀')));
    await assertFails(setDoc(doc(as(A), `${R1}/${A}__1f44d`), reaction(A, 'nice')));
    await assertFails(deleteDoc(doc(as(B), `${R1}/${hexId(A, '🧑🏾‍🚀')}`)));
    await assertSucceeds(deleteDoc(doc(as(A), `${R1}/${hexId(A, '🧑🏾‍🚀')}`)));
  });
});

describe('build 4 clients', () => {
  it('still write every short name on the old list, on posts and replies', async () => {
    for (const r of COMMUNITY_REACTIONS) {
      await assertSucceeds(setDoc(doc(as(A), `${POST}/reactions/${A}__${r.key}`), reaction(A, r.emoji)));
      await assertSucceeds(setDoc(doc(as(A), `${R1}/${A}__${r.key}`), reaction(A, r.emoji)));
    }
  });

  it('can take back an old-name reaction and a new one', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${POST}/reactions/${A}__heart`), { uid: A, emoji: '❤️' });
      await setDoc(doc(ctx.firestore(), `${POST}/reactions/${hexId(A, '❤️')}`), { uid: A, emoji: '❤️' });
    });
    await assertSucceeds(deleteDoc(doc(as(A), `${POST}/reactions/${A}__heart`)));
    await assertSucceeds(deleteDoc(doc(as(A), `${POST}/reactions/${hexId(A, '❤️')}`)));
  });

  it('still cannot dress one emoji as another name', async () => {
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__heart`), reaction(A, '👍')));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__poop`), reaction(A, '💩')));
  });
});
