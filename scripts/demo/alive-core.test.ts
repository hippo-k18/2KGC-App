import { describe, expect, it } from 'vitest';

import {
  AUTO_REPLY_LABEL,
  MAX_DM_REPLIES,
  closingLine,
  dmReplyText,
  isFakeUid,
  planDm,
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
