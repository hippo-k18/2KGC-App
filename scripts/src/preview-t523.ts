/**
 * Preview only (T523): sponsor data for the simulator shots of the merged
 * Sponsors list, the Exhibitor tag, the sponsored-session chip, three parallel
 * live sessions and a sponsor message banner. Emulator only, `demo-` project.
 */
import { APP_CONTENT_DEFAULTS, COLLECTIONS, EVENT_ID, SETTINGS_KEYS, SUBCOLLECTIONS, WATCH_STREAM_DOC } from '@kgc/shared';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from './lib/firestore.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || !String(process.env.GCLOUD_PROJECT).startsWith('demo-')) {
  console.error('emulator only');
  process.exit(1);
}

async function main() {
  const store = db();
  // The programme and sponsor sections on real data, so the shots show what
  // the emulator holds instead of the bundled sample (the app's default).
  await store.collection(COLLECTIONS.settings).doc(SETTINGS_KEYS.appContent).set({
    sources: { ...APP_CONTENT_DEFAULTS, sessions: 'real', tracks: 'real', speakers: 'real', sponsors: 'real', exhibitors: 'real' },
  });
  const sponsors = (await store.collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).get()).docs;
  sponsors.sort((a, b) => String(a.get('name')).localeCompare(String(b.get('name'))));
  // Half the sponsors have a stand, so the list shows both kinds.
  for (const [i, s] of sponsors.entries()) {
    await s.ref.update(i % 2 === 0 ? { exhibitor: true, boothLocation: s.get('boothLocation') || `B${10 + i}` } : { exhibitor: false });
  }
  const sponsor = sponsors[0];
  const sessions = (await store.collection(COLLECTIONS.sessions).where('eventId', '==', EVENT_ID).get()).docs
    .filter((s) => s.get('status') === 'published')
    .sort((a, b) => (a.get('startsAt')?.toMillis?.() ?? 0) - (b.get('startsAt')?.toMillis?.() ?? 0));
  const first = sessions[0];
  await first.ref.update({ sponsorId: sponsor.id });
  // Three parallel tracks streaming at once.
  const day = first.get('day');
  const sameSlot = sessions.filter((s) => s.get('day') === day).slice(0, 3);
  for (const s of sameSlot) await s.ref.update({ streamState: 'live', sponsorId: s.id === first.id ? sponsor.id : s.get('sponsorId') ?? null });
  // Each with its own stream: two YouTube channels' events and a Zoom webinar.
  const streams = [
    { provider: 'youtube', url: 'https://www.youtube.com/watch?v=t523track1', id: 't523track1' },
    { provider: 'youtube', url: 'https://www.youtube.com/watch?v=t523track2', id: 't523track2' },
    { provider: 'zoom', url: 'https://zoom.us/j/5230000003', id: '' },
  ];
  for (const [i, s] of sameSlot.entries()) {
    const st = streams[i];
    await store.doc(`${COLLECTIONS.sessions}/${s.id}/${SUBCOLLECTIONS.watch}/${WATCH_STREAM_DOC}`).set({
      eventId: EVENT_ID, sessionId: s.id, provider: st.provider, source: st.url, watchUrl: st.url,
      ...(st.id ? { embedUrl: `https://www.youtube.com/embed/${st.id}`, videoId: st.id, embeddable: true } : { embeddable: false }),
      state: 'live', allowedTicketTypes: [], updatedAt: Timestamp.now(),
    });
  }
  for (const s of sameSlot) if (!s.get('sponsorId') && s.id !== first.id) await s.ref.update({ sponsorId: sponsors[2].id });
  // Older announcements out of the first-run window, then one sponsor message now.
  const anns = (await store.collection(COLLECTIONS.announcements).get()).docs;
  for (const a of anns) await a.ref.update({ createdAt: Timestamp.fromMillis(Date.now() - 3 * 86_400_000) });
  await store.collection(COLLECTIONS.announcements).doc('t523-sponsor-message').set({
    eventId: EVENT_ID,
    title: 'Live demo at our booth',
    body: 'Graph search in action at 2pm. Come say hello.',
    authorId: 'poyao@example.com',
    push: false,
    sponsorId: sponsor.id,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  console.log(`SPONSORED_SESSION=${first.id}`);
  console.log(`SPONSOR=${sponsor.id}`);
  console.log(`LIVE=${sameSlot.map((s) => s.id).join(',')}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
