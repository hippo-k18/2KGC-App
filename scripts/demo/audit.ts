/**
 * Read-only audit of the Demo Conference project (T550). Reads, never writes.
 *
 *   DEMO_GOOGLE_APPLICATION_CREDENTIALS=... npm run demo:audit -- --project kgc-demo-event
 *
 * Prints counts and shapes only: no email address, no tester's name.
 */
import { COLLECTIONS, SUBCOLLECTIONS } from '@kgc/shared';
import { demoAdminFromProcess } from './guard.js';
import { TEAM, teamUid } from './team.js';

const ms = (v: any) => (v && typeof v.toMillis === 'function' ? v.toMillis() : undefined);

async function main() {
  const admin = demoAdminFromProcess('demo audit (read-only)', false);
  const { db } = admin;
  const now = Date.now();
  const out: Record<string, unknown> = { now: new Date(now).toISOString() };

  const cols = (await db.listCollections()).map((c) => c.id).sort();
  out.collections = cols;
  const top: Record<string, number> = {};
  for (const c of cols) top[c] = (await db.collection(c).count().get()).data().count;
  out.topCounts = top;

  // settings
  const settings = await db.collection(COLLECTIONS.settings).get();
  out.settings = Object.fromEntries(settings.docs.map((d) => [d.id, d.get('values')]));

  // sessions
  const sessions = await db.collection(COLLECTIONS.sessions).get();
  const byDay: Record<string, any> = {};
  const live: string[] = [];
  const sponsoredS: string[] = [];
  const nonDx: string[] = [];
  for (const d of sessions.docs) {
    const s = d.data();
    if (!d.id.startsWith('dx-')) nonDx.push(d.id);
    const day = s.day ?? '?';
    byDay[day] ??= { n: 0, withSpeakers: 0, withRoom: 0, withTrack: 0, talksNoSpeaker: [] as string[], streams: 0, live: 0, genericDesc: 0 };
    const b = byDay[day];
    b.n++;
    if ((s.speakerIds ?? []).length) b.withSpeakers++;
    else if (s.format !== 'social') b.talksNoSpeaker.push(d.id);
    if (s.roomId || s.roomName) b.withRoom++;
    if ((s.trackIds ?? []).length) b.withTrack++;
    if (s.streamState) b.streams++;
    if (/^A (45 minute|keynote)|^Three practitioners|^Hands-on\. Bring|^Food, coffee/.test(s.description ?? '')) b.genericDesc++;
    const a = ms(s.startsAt), e = ms(s.endsAt);
    if (a !== undefined && e !== undefined && a <= now && now < e) { live.push(`${d.id} ${s.title} [${s.streamState ?? '-'}]`); b.live++; }
    if (s.sponsorId) sponsoredS.push(`${d.id}->${s.sponsorId}`);
  }
  out.sessionsByDay = byDay;
  out.liveNow = live;
  out.sponsoredSessions = sponsoredS;
  out.nonDxSessions = nonDx;
  const times = sessions.docs.map((d) => [ms(d.get('startsAt')), ms(d.get('endsAt'))]).filter(([a]) => a);
  out.sessionSpan = { first: new Date(Math.min(...times.map((t) => t[0]!))).toISOString(), last: new Date(Math.max(...times.map((t) => t[1]!))).toISOString() };

  // watch docs
  const watch: Record<string, string[]> = {};
  for (const d of sessions.docs) {
    const w = await d.ref.collection('watch').get();
    if (w.size) watch[d.id] = w.docs.map((x) => `${x.id}:${x.get('provider') ?? x.get('kind') ?? '?'}:${x.get('state') ?? ''}`);
  }
  out.watch = watch;
  out.watchStates = Object.fromEntries(sessions.docs.filter((d) => d.get('streamState')).map((d) => [d.id, `${d.get('streamState')}${d.get('hasRecording') ? '+rec' : ''} ${d.get('streamProvider') ?? ''}`]));

  // Q&A and polls
  const qa: Record<string, number> = {}, polls: Record<string, number> = {};
  for (const d of sessions.docs) {
    const q = (await d.ref.collection(SUBCOLLECTIONS.questions).count().get()).data().count;
    const p = (await d.ref.collection(SUBCOLLECTIONS.polls).count().get()).data().count;
    if (q) qa[d.id] = q;
    if (p) polls[d.id] = p;
  }
  out.questions = qa; out.polls = polls;
  out.qaEnabled = sessions.docs.filter((d) => d.get('qaEnabled')).map((d) => d.id);

  // speakers
  const speakers = await db.collection(COLLECTIONS.speakers).get();
  const photoUrls = new Set<string>();
  const spk = speakers.docs.map((d) => { const u = d.get('photoURL'); if (u) photoUrls.add(u); return { id: d.id, photo: Boolean(u), sessions: (d.get('sessionIds') ?? []).length }; });
  out.speakers = { n: spk.length, noPhoto: spk.filter((s) => !s.photo).map((s) => s.id), noSessions: spk.filter((s) => !s.sessions).map((s) => s.id) };

  // users / directory: no PII printed
  const users = await db.collection(COLLECTIONS.users).get();
  const teamUids = new Set(TEAM.map(teamUid));
  let fake = 0, team = 0, testers = 0, testerVisible = 0, testerPhotos = 0;
  const testerDomains: Record<string, number> = {};
  for (const d of users.docs) {
    const email = String(d.get('email') ?? '');
    if (d.id.startsWith('dx-')) { fake++; const u = d.get('photoURL'); if (u) photoUrls.add(u); }
    else if (teamUids.has(d.id)) team++;
    else { testers++; if (d.get('visibleInDirectory') !== false) testerVisible++; if (d.get('photoURL')) testerPhotos++; const dom = email.split('@')[1] ?? '(none)'; testerDomains[dom] = (testerDomains[dom] ?? 0) + 1; }
  }
  out.users = { total: users.size, fake, team, testers, testerVisible, testerPhotos, testerDomains };
  const dir = await db.collection(COLLECTIONS.directory).get();
  out.directory = { total: dir.size, nonFakeNonTeam: dir.docs.filter((d) => !d.id.startsWith('dx-') && !teamUids.has(d.id)).length };

  // photos reachable?
  const bad: string[] = [];
  const hosts: Record<string, number> = {};
  for (const u of photoUrls) {
    hosts[new URL(u).host] = (hosts[new URL(u).host] ?? 0) + 1;
    try { const r = await fetch(u, { method: 'HEAD' }); if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/')) bad.push(`${r.status} ${u}`); } catch (e) { bad.push(`ERR ${u}`); }
  }
  out.photos = { checked: photoUrls.size, hosts, bad };

  // community
  const topics = await db.collection(COLLECTIONS.communityTopics).get();
  out.topics = topics.docs.map((d) => `${d.get('title')} (${d.get('postCount')}, ${d.get('status')})`);
  const posts = await db.collection(COLLECTIONS.communityPosts).get();
  const cats: Record<string, number> = {};
  let replies = 0, noTopic = 0;
  for (const d of posts.docs) { const c = d.get('category') ?? ''; cats[c] = (cats[c] ?? 0) + 1; if (!c) noTopic++; replies += (await d.ref.collection(SUBCOLLECTIONS.replies).count().get()).data().count; }
  out.posts = { n: posts.size, replies, noTopic, categories: cats, nonDx: posts.docs.filter((d) => !d.id.startsWith('dx-')).length };

  // threads / messages
  const threads = await db.collection(COLLECTIONS.threads).get();
  let msgs = 0, auto = 0, testerThreads = 0;
  for (const d of threads.docs) {
    const m = await d.ref.collection(SUBCOLLECTIONS.messages).get();
    msgs += m.size; auto += m.docs.filter((x) => String(x.get('body') ?? '').includes('(auto-reply)')).length;
    const ps: string[] = d.get('participantIds') ?? [];
    if (ps.some((p) => !p.startsWith('dx-') && !teamUids.has(p))) testerThreads++;
  }
  out.threads = { n: threads.size, messages: msgs, autoReplies: auto, threadsWithTesters: testerThreads };

  const ann = await db.collection(COLLECTIONS.announcements).get();
  out.announcements = ann.docs.map((d) => `${d.get('title')} @${new Date(ms(d.get('createdAt'))!).toISOString()}`);

  const sponsors = await db.collection(COLLECTIONS.sponsors).get();
  out.sponsors = sponsors.docs.map((d) => `${d.id} ${d.get('name')} tier=${d.get('tier') ?? d.get('level')} exh=${d.get('exhibitor') ?? ''} booth=${d.get('boothLocation') ?? ''} logo=${Boolean(d.get('logoURL') ?? d.get('logoUrl'))}`);
  if (cols.includes('exhibitors')) { const ex = await db.collection('exhibitors').get(); out.exhibitors = ex.docs.map((d) => `${d.id} ${d.get('name')} booth=${d.get('boothNumber') ?? d.get('booth') ?? d.get('boothLocation') ?? ''}`); }
  if (cols.includes('exhibitorListings')) { const ex = await db.collection('exhibitorListings').get(); out.exhibitorListings = ex.docs.map((d) => `${d.id} ${d.get('name')} booth=${d.get('boothNumber') ?? d.get('booth') ?? d.get('boothLocation') ?? ''}`); }
  if (cols.includes('booths')) out.booths = (await db.collection('booths').count().get()).data().count;
  const rooms = await db.collection(COLLECTIONS.rooms).get();
  out.rooms = rooms.docs.map((d) => `${d.id} ${d.get('name')} map=${JSON.stringify(d.get('map') ?? d.get('mapPin') ?? d.get('pin') ?? null)}`);

  const alive = await db.doc('demoAlive/state').get();
  out.alive = { lastRunAt: alive.get('lastRunAt') ? new Date(alive.get('lastRunAt')).toISOString() : null, dmReplies: Object.keys(alive.get('dmReplies') ?? {}).length };

  if (cols.includes('feedback')) out.feedback = (await db.collection('feedback').count().get()).data().count;
  if (cols.includes('registrations')) out.registrations = (await db.collection('registrations').count().get()).data().count;
  if (cols.includes('documents')) out.documents = (await db.collection('documents').get()).docs.map((d) => d.get('title'));
  console.log(JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 300)); process.exit(1); });
