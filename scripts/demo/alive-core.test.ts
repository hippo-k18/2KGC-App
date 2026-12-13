import { describe, expect, it } from 'vitest';

import {
  AUTO_REPLY_LABEL,
  MAX_DM_REPLIES,
  articleFor,
  closingLine,
  dmReplyText,
  introSentence,
  REANCHOR_LOOKAHEAD_MS,
  REANCHOR_MIN_GAP_MS,
  isFakeUid,
  needsReanchor,
  planDm,
  planWelcome,
  planPost,
  planUpvotes,
  pruneHandled,
} from './alive-core';
import { buildDemoPlan, type FakePerson } from './plan';

const plan = buildDemoPlan({ now: new Date('2026-12-06T15:00:00Z'), photoOrigin: 'https://www.knowledgegraph.tech' });
const people = new Map<string, FakePerson>(plan.people.map((p) => [p.uid, p]));
const attendees = plan.people.filter((p) => p.role === 'attendee').map((p) => p.uid);
const TESTER = 'reg_aaaaaaaaaaaaaaaaaaaaaaaa';

const thread = (over: Partial<Parameters<typeof planDm>[0]> = {}) => ({
  id: `dx-u-05_${TESTER}`,
  participantIds: ['dx-u-05', TESTER],
  lastSenderId: TESTER,
  lastMessageId: 'm1',
  ...over,
});

describe('DM replies', () => {
  it('answers a tester who wrote last to a sample person, labelled', () => {
    const p = planDm(thread(), 0, {}, people)!;
    expect(p).toMatchObject({ fakeUid: 'dx-u-05', testerUid: TESTER, final: false });
    expect(p.text.endsWith(AUTO_REPLY_LABEL)).toBe(true);
    expect(p.text).toMatch(/Meridian Loop/);
  });

  it('stops after MAX_DM_REPLIES, with one closing line', () => {
    expect(planDm(thread(), MAX_DM_REPLIES - 1, {}, people)!.final).toBe(false);
    const last = planDm(thread(), MAX_DM_REPLIES, {}, people)!;
    expect(last.final).toBe(true);
    expect(last.text).toBe(closingLine());
    expect(planDm(thread(), MAX_DM_REPLIES + 1, {}, people)).toBeNull();
  });

  it('never answers itself, another sample person, or a message already handled', () => {
    expect(planDm(thread({ lastSenderId: 'dx-u-05' }), 0, {}, people)).toBeNull();
    expect(planDm(thread({ participantIds: ['dx-u-05', 'dx-u-06'], lastSenderId: 'dx-u-06' }), 0, {}, people)).toBeNull();
    expect(planDm(thread({ participantIds: [TESTER, 'reg_b'] }), 0, {}, people)).toBeNull();
    const key = planDm(thread(), 0, {}, people)!.key;
    expect(planDm(thread(), 0, { [key]: 1 }, people)).toBeNull();
    expect(planDm(thread({ lastMessageId: 'm2' }), 1, { [key]: 1 }, people)).not.toBeNull();
  });

  it('speakers mention their talk', () => {
    const sp = people.get('dx-sp-24')!;
    expect(dmReplyText(sp, 0, 'x')).toMatch(/"(Measuring when structure helps a model|Panel: do language models need knowledge graphs\?|When the graph helps the model, and when it does not|Closing keynote: what we build next)"/);
  });

  it('every canned line is labelled and has no em dash', () => {
    for (const p of plan.people) {
      for (let n = 0; n < MAX_DM_REPLIES; n++) {
        const t = dmReplyText(p, n, p.uid);
        expect(t.endsWith(AUTO_REPLY_LABEL)).toBe(true);
        expect(t).not.toMatch(/—/);
      }
    }
  });
});

describe('DM intro grammar', () => {
  it('puts a or an before the job title', () => {
    expect(introSentence('Data Scientist', 'Fernway Mutual')).toBe("I'm a Data Scientist at Fernway Mutual");
    expect(introSentence('Ontologist', 'Orchard Semantics')).toBe("I'm an Ontologist at Orchard Semantics");
    expect(introSentence('Enterprise Architect', 'Graphwell')).toBe("I'm an Enterprise Architect at Graphwell");
    expect(articleFor('AI Engineer')).toBe('an');
    expect(articleFor('ML Researcher')).toBe('an');
    expect(articleFor('CIO')).toBe('a');
    expect(articleFor('Head of Data')).toBe('');
    expect(introSentence('Head of Data', 'Pinecrest Media')).toBe("I'm Head of Data at Pinecrest Media");
  });

  it('reads naturally when the title or company is missing', () => {
    expect(introSentence('', 'Quillmesh')).toBe('I work at Quillmesh');
    expect(introSentence('  ', '')).toBe("I'm an attendee");
    expect(introSentence('Founder', '')).toBe("I'm a Founder");
  });

  it('never sends a bare "I\'m <Title> at" or a dangling comma', () => {
    const blank: FakePerson = { uid: 'dx-x', name: 'Sam Lee', title: '', company: '', role: 'attendee', interests: [], talks: [] };
    for (const p of [...plan.people.filter((x) => x.role === 'attendee'), blank]) {
      for (let s = 0; s < 6; s++) {
        const t = dmReplyText(p, 0, `${p.uid}-${s}`);
        expect(t).not.toMatch(/ ,|here, \.| at \.|at ,/);
        if (p.title && !/^head of/i.test(p.title)) expect(t).not.toContain(`I'm ${p.title}`);
      }
    }
    const ds = plan.people.find((x) => x.title === 'Data Scientist')!;
    const firsts = Array.from({ length: 20 }, (_, i) => dmReplyText(ds, 0, `seed${i}`));
    expect(firsts.some((t) => t.includes(`I'm a Data Scientist at ${ds.company}`))).toBe(true);
  });
});

describe('posts and questions', () => {
  it('reacts once or twice to a tester post, replies on about a third, labelled', () => {
    let replies = 0;
    for (let i = 0; i < 300; i++) {
      const p = planPost({ id: `post${i}`, authorId: TESTER, category: 'meetup' }, attendees, {})!;
      expect(p.reactions.length).toBeGreaterThanOrEqual(1);
      expect(p.reactions.length).toBeLessThanOrEqual(2);
      for (const r of p.reactions) expect(isFakeUid(r.uid) && r.id.startsWith(`${r.uid}__`)).toBe(true);
      if (p.reply) {
        replies++;
        expect(p.reply.body.endsWith(AUTO_REPLY_LABEL)).toBe(true);
      }
    }
    expect(replies).toBeGreaterThan(60);
    expect(replies).toBeLessThan(140);
  });

  it('ignores seeded posts, sample authors and handled posts', () => {
    expect(planPost({ id: 'dx-team-min-1', authorId: TESTER, category: 'meetup' }, attendees, {})).toBeNull();
    expect(planPost({ id: 'abc', authorId: 'dx-u-01', category: 'meetup' }, attendees, {})).toBeNull();
    expect(planPost({ id: 'abc', authorId: TESTER, category: 'meetup' }, attendees, { 'post:abc': 1 })).toBeNull();
  });

  it('upvotes a tester question two to four times, once', () => {
    const u = planUpvotes('q1', TESTER, attendees, {})!;
    expect(u.uids.length).toBeGreaterThanOrEqual(2);
    expect(u.uids.length).toBeLessThanOrEqual(4);
    expect(planUpvotes('q1', TESTER, attendees, { [u.key]: 1 })).toBeNull();
    expect(planUpvotes('dx-q-01', TESTER, attendees, {})).toBeNull();
    expect(planUpvotes('q2', 'dx-u-01', attendees, {})).toBeNull();
  });

  it('prunes old markers', () => {
    expect(pruneHandled({ a: 0, b: 1_000_000_000 }, 1_000_000_000 + 1000)).toEqual({ b: 1_000_000_000 });
  });
});

describe('needsReanchor (T550: always something on)', () => {
  const H = 3_600_000;
  const t0 = Date.UTC(2026, 11, 12, 15); // 10:00 in New York
  const talk = (startH: number, endH: number) => ({ startsAtMs: t0 + startH * H, endsAtMs: t0 + endH * H, streamState: 'scheduled' as const, hasRecording: false });
  const day = { a: talk(0, 0.75), b: talk(1, 2), c: talk(3, 3.75), d: talk(6, 6.75) };

  it('leaves a running day alone: during a talk, in a short break and over lunch', () => {
    expect(needsReanchor(day, t0 + 0.5 * H)).toBe(false);
    expect(needsReanchor(day, t0 + 0.8 * H)).toBe(false);
    expect(needsReanchor(day, t0 + 2.1 * H)).toBe(false); // 54 min before the next talk
  });

  it('re-anchors after the last talk, overnight and with nothing on the date at all', () => {
    expect(needsReanchor(day, t0 + 6.75 * H)).toBe(true);
    expect(needsReanchor(day, t0 + 14 * H)).toBe(true);
    expect(needsReanchor(day, t0 - 2 * H)).toBe(true); // before the lookahead of the first talk
    expect(needsReanchor({}, t0)).toBe(true);
    expect(needsReanchor(undefined, t0)).toBe(true);
  });

  it('counts a talk as coming up from the lookahead, and never re-anchors twice in quick succession', () => {
    expect(needsReanchor(day, day.d.startsAtMs - REANCHOR_LOOKAHEAD_MS)).toBe(false);
    expect(needsReanchor(day, day.d.startsAtMs - REANCHOR_LOOKAHEAD_MS - 1)).toBe(true);
    const now = t0 + 14 * H;
    expect(needsReanchor(day, now, now - REANCHOR_MIN_GAP_MS + 1)).toBe(false);
    expect(needsReanchor(day, now, now - REANCHOR_MIN_GAP_MS)).toBe(true);
  });
});

describe('planWelcome (T550)', () => {
  const fake = plan.people.filter((p) => p.role === 'attendee');

  it('sends one labelled first message from a sample attendee, by first name', () => {
    const w = planWelcome(TESTER, 'Ada Lovelace', fake, {})!;
    expect(w.key).toBe(`welcome:${TESTER}`);
    expect(w.testerUid).toBe(TESTER);
    expect(isFakeUid(w.fakeUid)).toBe(true);
    expect(fake.map((p) => p.uid)).toContain(w.fakeUid);
    expect(w.text.startsWith('Hi Ada! ')).toBe(true);
    expect(w.text.endsWith(AUTO_REPLY_LABEL)).toBe(true);
    expect(planWelcome(TESTER, 'Ada Lovelace', fake, {})).toEqual(w);
  });

  it('never twice, never to a sample person, and no address as a name', () => {
    expect(planWelcome(TESTER, 'Ada', fake, { [`welcome:${TESTER}`]: 1 })).toBeNull();
    expect(planWelcome('dx-u-01', 'Sample', fake, {})).toBeNull();
    expect(planWelcome(TESTER, 'ada@example.com', fake, {})!.text.startsWith('Hi! ')).toBe(true);
    expect(planWelcome(TESTER, undefined, fake, {})!.text.startsWith('Hi! ')).toBe(true);
  });
});
