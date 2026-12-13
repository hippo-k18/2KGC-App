import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { APP_CONTENT_SECTIONS, COLLECTIONS, DEMO_LOGO_PATH, DEMO_PEOPLE_PHOTO_PATH, isReactionEmoji, topicKey } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { registrationId } from '../src/lib/ids';
import { buildDemoPlan, countByCollection } from './plan';
import { leftoverFixtureIds } from './rekey';
import { TEAM } from './team';
import { TEAM_POSTS } from './team-posts';
import { DEMO_DOCUMENTS, DEMO_PAGES, DEMO_SURVEYS } from './content';
import { sessionClockWrites } from './seed';
import { SETTINGS_KEYS, parseRichText } from '@kgc/shared';

const NOW = new Date('2026-12-06T20:20:00Z'); // Sunday 15:20 in New York
const ORIGIN = 'https://www.knowledgegraph.tech';
const plan = buildDemoPlan({ now: NOW, photoOrigin: ORIGIN });
const docs = (prefix: string) => plan.writes.filter((w) => w.path.startsWith(`${prefix}/`) && w.path.split('/').length === 2);
const get = (path: string) => plan.writes.find((w) => w.path === path)?.data as Record<string, any>;
const WEB_PUBLIC = resolve(__dirname, '../../apps/web/public');

describe('the demo seed plan', () => {
  it('leaves no demo- id anywhere', () => {
    expect(leftoverFixtureIds(plan.writes)).toEqual([]);
    expect(JSON.stringify(plan.writes)).not.toMatch(/"demo-(u|sp|s|room|track|post|spn|exh)-/);
  });

  it('has 45 to 50 sessions over the rolled week, today busy with parallel sessions', () => {
    const sessions = docs(COLLECTIONS.sessions).map((w) => w.data as Record<string, any>);
    expect(sessions.length).toBeGreaterThanOrEqual(45);
    expect(sessions.length).toBeLessThanOrEqual(50);
    expect(plan.days).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
    expect(new Set(sessions.map((s) => s.day))).toEqual(new Set(plan.days));
    const todayAt10 = sessions.filter((s) => s.startsAtLocal === '2026-12-06T10:00');
    expect(todayAt10.length).toBe(3);
    for (const s of sessions) {
      expect(s.startsAt).toBeInstanceOf(Date);
      expect(s.startsAtLocal.slice(0, 10)).toBe(s.day);
    }
    expect(sessions.filter((s) => s.qaEnabled).every((s) => s.day === '2026-12-06')).toBe(true);
  });

  it('--anchor-now makes three sessions live right now', () => {
    const anchored = buildDemoPlan({ now: NOW, photoOrigin: ORIGIN, anchorNow: true });
    const live = anchored.writes
      .filter((w) => w.path.startsWith('sessions/') && w.path.split('/').length === 2)
      .map((w) => w.data as Record<string, any>)
      .filter((s) => s.startsAt <= NOW && s.endsAt > NOW);
    expect(live.length).toBeGreaterThanOrEqual(3);
    // Other days do not move.
    expect(get('sessions/dx-s-102').startsAtLocal).toBe('2026-12-05T09:00');
  });

  it('gives every sample person a users and directory doc with a www photo that exists', () => {
    const people = plan.people;
    expect(people.filter((p) => p.role === 'attendee')).toHaveLength(26);
    expect(people.filter((p) => p.role === 'speaker')).toHaveLength(24);
    for (const p of people) {
      const url = `${ORIGIN}${DEMO_PEOPLE_PHOTO_PATH}/${p.uid}.jpg`;
      expect(get(`users/${p.uid}`).photoURL).toBe(url);
      expect(get(`directory/${p.uid}`).photoURL).toBe(url);
      expect(existsSync(`${WEB_PUBLIC}${DEMO_PEOPLE_PHOTO_PATH}/${p.uid}.jpg`), p.uid).toBe(true);
    }
  });

  it('points every sponsor and exhibitor logo at a file that exists', () => {
    const logos = [...docs('sponsors'), ...docs('exhibitorListings'), ...docs('exhibitors')].map((w) => w.data.logoURL as string);
    expect(logos.length).toBe(11 + 7 + 7);
    for (const url of logos) {
      expect(url.startsWith(`${ORIGIN}${DEMO_LOGO_PATH}/dx-`)).toBe(true);
      expect(existsSync(`${WEB_PUBLIC}${url.slice(ORIGIN.length)}`), url).toBe(true);
    }
  });

  it('seeds the seven team accounts under the uid the real sign-in derives, with no photo', () => {
    expect(plan.team).toHaveLength(7);
    for (const { member, uid } of plan.team) {
      expect(uid).toBe(registrationId(member.email));
      const user = get(`users/${uid}`);
      expect(user).toMatchObject({ onboarded: true, visibleInDirectory: true, mustChangePassword: false, email: member.email });
      expect(user.photoURL).toBeUndefined();
      expect(get(`directory/${uid}`).photoURL).toBeUndefined();
    }
    expect(TEAM.find((m) => m.key === 'hartigan')?.roles).toContain('organizer');
  });

  it('gives each team member at least two posts, and counts match what is written', () => {
    for (const m of TEAM) expect(TEAM_POSTS.filter((p) => p.author === m.key).length).toBeGreaterThanOrEqual(2);
    for (const w of docs(COLLECTIONS.communityPosts)) {
      const replies = plan.writes.filter((x) => x.path.startsWith(`${w.path}/replies/`) && x.path.split('/').length === 4);
      const reactions = plan.writes.filter((x) => x.path.startsWith(`${w.path}/reactions/`));
      expect(w.data.replyCount, w.path).toBe(replies.length);
      expect(w.data.reactionCount, w.path).toBe(reactions.length);
    }
    for (const w of plan.writes.filter((x) => /\/reactions\//.test(x.path))) {
      expect(isReactionEmoji(w.data.emoji as string)).toBe(true);
      expect(w.path.endsWith(`/${w.data.uid}__`) || w.path.split('/').pop()!.startsWith(`${w.data.uid}__`)).toBe(true);
    }
  });

  it('seeds the topics the posts carry, and no curated list (T541)', () => {
    const topics = docs(COLLECTIONS.communityTopics);
    expect(topics.length).toBeGreaterThanOrEqual(6);
    expect(topics.length).toBeLessThanOrEqual(8);
    const posts = docs(COLLECTIONS.communityPosts);
    const ids = new Set(topics.map((t) => t.path.split('/')[1]));
    for (const t of topics) {
      const id = t.path.split('/')[1];
      // One topic per name: the id is the title's key.
      expect(id).toBe(topicKey(t.data.title as string));
      const filed = posts.filter((p) => p.data.category === id);
      expect(t.data.postCount, id).toBe(filed.length);
      expect(filed.some((p) => p.path.endsWith(`/${t.data.lastPostId}`)), id).toBe(true);
      // Started by somebody who posted there: a team member or a sample person.
      expect(filed.map((p) => p.data.authorId)).toContain(t.data.createdBy);
      expect(t.data.status).toBe('visible');
    }
    // Every post is in a seeded topic, or in none.
    for (const p of posts) expect(p.data.category === '' || ids.has(p.data.category as string), p.path).toBe(true);
    expect(posts.some((p) => p.data.category === '')).toBe(true);
    // Team and sample people both start topics.
    const starters = topics.map((t) => t.data.createdBy as string);
    expect(starters.some((u) => u.startsWith('dx-'))).toBe(true);
    expect(starters.some((u) => !u.startsWith('dx-'))).toBe(true);
  });

  it('seeds Q&A with upvotes and polls whose tallies match their votes', () => {
    const counts = countByCollection(plan.writes);
    expect(counts['sessions/*/questions']).toBeGreaterThanOrEqual(6);
    for (const w of plan.writes.filter((x) => /\/questions\/[^/]+$/.test(x.path))) {
      const ups = plan.writes.filter((x) => x.path.startsWith(`${w.path}/upvotes/`));
      expect(w.data.upvoteCount).toBe(ups.length);
      expect(['approved', 'answered']).toContain(w.data.state);
    }
    const polls = plan.writes.filter((x) => /\/polls\/[^/]+$/.test(x.path));
    expect(polls.length).toBeGreaterThanOrEqual(2);
    for (const w of polls) {
      const votes = plan.writes.filter((x) => x.path.startsWith(`${w.path}/votes/`));
      expect(w.data.totalVotes).toBe(votes.length);
      const tallies = w.data.tallies as Record<string, number>;
      expect(Object.values(tallies).reduce((a, b) => a + b, 0)).toBe(votes.length);
      const sid = w.path.split('/')[1];
      expect(get(`sessions/${sid}`).pollsEnabled).toBe(true);
    }
  });

  it('writes the settings the app reads', () => {
    const event = get('settings/event').values;
    expect(event).toMatchObject({ name: 'Demo Conference', shortName: 'Demo', venue: 'Jay Conference Bryant Park' });
    expect([event.startDate, event.endDate]).toEqual(['2026-12-04', '2026-12-08']);
    const sources = get('settings/appContent').values.sources;
    for (const s of APP_CONTENT_SECTIONS) expect(sources[s]).toBe(s === 'venue' ? 'auto' : 'real');
    expect(get('settings/appAccess').values).toMatchObject({ closesAtMs: 0, readOnlyFromMs: 0, joinCodeRequired: false });
  });

  it('has no em dashes in the text written for the demo', () => {
    const text = JSON.stringify(plan.writes.filter((w) => !/^(sessions|speakers|users|directory|sponsors|exhibitor)/.test(w.path)));
    expect(text).not.toMatch(/—/);
  });

  it('is deterministic for the same clock', () => {
    const again = buildDemoPlan({ now: NOW, photoOrigin: ORIGIN });
    expect(JSON.stringify(again.writes)).toBe(JSON.stringify(plan.writes));
  });

  it('streams YouTube, Zoom and a Vimeo recording, with no passcode in a client document (T540, merged with T539\'s clock)', () => {
    const yt = get('sessions/dx-s-203/watch/stream');
    expect(yt).toMatchObject({ provider: 'youtube', embeddable: true, allowedTicketTypes: [] });
    expect(yt.state).toBe(get('sessions/dx-s-203').streamState);
    expect(get('sessions/dx-s-203')).toMatchObject({ streamProvider: 'youtube', qaEnabled: true });
    const zoom = get('sessions/dx-s-204/watch/stream');
    expect(zoom).toMatchObject({ provider: 'zoom', embeddable: false });
    expect(JSON.stringify(zoom)).not.toMatch(/pwd=/i);
    expect(get('sessionZoom/dx-s-204')).toMatchObject({ meetingNumber: null });
    expect(get('sessions/dx-s-204').streamProvider).toBe('zoom');
    expect(get('sessions/dx-s-202/watch/recording')).toMatchObject({ provider: 'vimeo', embedUrl: 'https://player.vimeo.com/video/76979871' });
    // 15:20 unanchored: the keynote is over, so its recording is listed.
    expect(get('sessions/dx-s-202').hasRecording).toBe(true);
    // The social slots carry no stream flags at all.
    expect(get('sessions/dx-s-201').streamState).toBeUndefined();
    expect(get('sessions/dx-s-201').streamProvider).toBeUndefined();
  });
});

describe('the demo content added in T550', () => {
  it('gives every session its own abstract, not the format line', () => {
    const generic = /^(A 45 minute talk|A keynote for the whole conference|Three practitioners compare notes|Hands-on\. Bring a laptop|Food, coffee and time)/;
    for (const w of docs(COLLECTIONS.sessions)) {
      const d = (w.data as Record<string, any>).description as string;
      expect(d, w.path).toBeTruthy();
      expect(d, w.path).not.toMatch(generic);
      expect(d, w.path).not.toMatch(/\u2014/);
    }
  });

  it('fills Documents, Pages, Surveys and the emergency card', () => {
    expect(docs(COLLECTIONS.documents)).toHaveLength(DEMO_DOCUMENTS.length);
    for (const w of docs(COLLECTIONS.documents)) {
      expect(w.data).toMatchObject({ status: 'published', visibleToTicketTypes: [] });
      expect((w.data as any).url).toMatch(/^https:\/\//);
      if ((w.data as any).sessionId) expect(get(`${COLLECTIONS.sessions}/${(w.data as any).sessionId}`)).toBeDefined();
    }
    expect(docs(COLLECTIONS.pages)).toHaveLength(DEMO_PAGES.length);
    for (const w of docs(COLLECTIONS.pages)) {
      expect(w.data).toMatchObject({ published: true });
      expect(parseRichText((w.data as any).body).length).toBeGreaterThan(2);
    }
    expect(docs(COLLECTIONS.surveys)).toHaveLength(DEMO_SURVEYS.length);
    for (const w of docs(COLLECTIONS.surveys)) {
      const s = w.data as any;
      expect(s.status).toBe('published');
      for (const q of s.questions) {
        if (q.kind === 'single' || q.kind === 'multi') expect(q.options.length).toBeGreaterThan(1);
        else expect(q.options).toBeUndefined();
      }
      if (s.sessionId) expect(get(`${COLLECTIONS.sessions}/${s.sessionId}`)).toBeDefined();
    }
    const logistics = get(`${COLLECTIONS.settings}/${SETTINGS_KEYS.logistics}`);
    expect(logistics.values.planReady).toBe(true);
    expect(logistics.values.emergencyNumber).toBe('911');
    expect(logistics.values.onSiteLeadPhone).toMatch(/555-01\d\d/);
  });

  it('titles the Meetups topic in capitals, whoever typed it first', () => {
    const t = get(`${COLLECTIONS.communityTopics}/meetups`);
    expect(t.title).toBe('Meetups');
    for (const w of docs(COLLECTIONS.communityTopics)) {
      const title = (w.data as any).title as string;
      expect(title[0], title).toBe(title[0].toUpperCase());
    }
  });

  it('re-anchors only the clock: sessions, watch links, sample chat, the Zoom join and the event dates', () => {
    const clock = sessionClockWrites(plan.writes);
    const tops = new Set(clock.map((w) => w.path.split('/')[0]));
    expect(tops).toEqual(new Set([COLLECTIONS.sessions, COLLECTIONS.sessionZoom, COLLECTIONS.settings]));
    expect(clock.filter((w) => w.path.startsWith(`${COLLECTIONS.settings}/`)).map((w) => w.path)).toEqual([`${COLLECTIONS.settings}/${SETTINGS_KEYS.event}`]);
    for (const w of clock) {
      const segs = w.path.split('/');
      if (segs[0] === COLLECTIONS.sessions && segs.length > 2) {
        expect(['watch', 'chat']).toContain(segs[2]);
        // Only the sample chat (T564), never a tester's message.
        if (segs[2] === 'chat') expect(segs[3]).toMatch(/^dx-chat-/);
      }
    }
    expect(clock.filter((w) => w.path.split('/').length === 2 && w.path.startsWith(`${COLLECTIONS.sessions}/`))).toHaveLength(docs(COLLECTIONS.sessions).length);
    // About 120 for the clock, plus the chat lines already due (at most 20 a talk).
    const chat = clock.filter((w) => w.path.split('/')[2] === 'chat').length;
    expect(clock.length - chat).toBeLessThan(130);
    expect(chat).toBeLessThanOrEqual(20 * (plan.watch.sessions.length + plan.watch.recordings.length));
  });
});
