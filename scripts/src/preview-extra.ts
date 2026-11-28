/**
 * Preview only: made-up data for the preview attendee, so every screen the
 * simulator shots visit has something on it (app/scripts/preview/emulator.sh
 * runs it after `npm run seed`). Emulator only, under a `demo-` project id;
 * it refuses anything else.
 *
 * It also writes the ids the detail shots need (a session with Q&A, one with
 * an open poll, a message thread) as shell assignments to the file named by
 * PREVIEW_IDS_FILE, which app/scripts/preview/routes.sh sources.
 *
 * PREVIEW_WRITABLE=1 takes the `demo` claim off the preview account, so a tour
 * can exercise votes, questions, messages, posts and replies: the rules refuse
 * every public write from a `demo` login (`isDemo()`). It only ever runs here,
 * on the private emulator; create-demo-account.ts and the rules are unchanged,
 * and the shared demo login on the live project keeps its claim.
 */
import { writeFileSync } from 'node:fs';
import { COLLECTIONS, EVENT_ID, SETTINGS_KEYS, SUBCOLLECTIONS, WATCH_STREAM_DOC, WATCH_RECORDING_DOC } from '@kgc/shared';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from './lib/firestore.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST || !String(process.env.GCLOUD_PROJECT).startsWith('demo-')) {
  console.error('emulator only'); process.exit(1);
}
const ago = (min: number) => Timestamp.fromMillis(Date.now() - min * 60_000);

async function main() {
  const store = db();
  const me = await getAuth().getUserByEmail('preview@kgc.test');
  const uid = me.uid;
  if (process.env.PREVIEW_WRITABLE === '1') {
    const { demo: _demo, ...claims } = me.customClaims ?? {};
    await getAuth().setCustomUserClaims(uid, claims);
    console.log('preview account is writable (demo claim removed, emulator only)');
  }
  const sessions = (await store.collection(COLLECTIONS.sessions).where('eventId', '==', EVENT_ID).get()).docs
    .sort((a, b) => (a.get('startsAt')?.toMillis?.() ?? 0) - (b.get('startsAt')?.toMillis?.() ?? 0));
  console.log('sessions', sessions.length);
  const pick = sessions.filter((s) => s.get('type') !== 'break');
  // My schedule: five saved sessions.
  for (const s of pick.slice(2, 7)) {
    await store.doc(`${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.savedSessions}/${s.id}`).set({ sessionId: s.id, savedAt: ago(300), remind: true });
  }
  // Watch: one live stream, one scheduled, one recording.
  const [live, sched, rec] = [pick[0], pick[3], pick[8] ?? pick[1]];
  const stream = (s: FirebaseFirestore.QueryDocumentSnapshot, state: string) => ({
    eventId: EVENT_ID, sessionId: s.id, provider: 'youtube', source: 'https://www.youtube.com/watch?v=preview0001',
    watchUrl: 'https://www.youtube.com/watch?v=preview0001', embedUrl: 'https://www.youtube.com/embed/preview0001', videoId: 'preview0001',
    embeddable: true, state, allowedTicketTypes: [], updatedAt: ago(5),
  });
  await store.doc(`${COLLECTIONS.sessions}/${live.id}/${SUBCOLLECTIONS.watch}/${WATCH_STREAM_DOC}`).set(stream(live, 'live'));
  await live.ref.set({ streamState: 'live' }, { merge: true });
  await store.doc(`${COLLECTIONS.sessions}/${sched.id}/${SUBCOLLECTIONS.watch}/${WATCH_STREAM_DOC}`).set(stream(sched, 'scheduled'));
  await sched.ref.set({ streamState: 'scheduled' }, { merge: true });
  await store.doc(`${COLLECTIONS.sessions}/${rec.id}/${SUBCOLLECTIONS.watch}/${WATCH_RECORDING_DOC}`).set({ ...stream(rec, 'ended'), title: rec.get('title') ?? 'Recording' });
  await rec.ref.set({ hasRecording: true }, { merge: true });
  // Notifications.
  const notes = [
    { type: 'announcement', title: 'Doors open at 8:00 on Wednesday', body: 'Badge pickup is on the ground floor, by the main entrance.', href: '/community/announcements', read: false, createdAt: ago(20) },
    { type: 'message', title: 'New message from Priya Raman', body: 'Are you going to the graph RAG workshop?', href: '/messages', read: false, createdAt: ago(45) },
    { type: 'session-reminder', title: `Starts in 15 minutes: ${pick[2].get('title')}`, body: pick[2].get('roomName') ?? '', href: `/agenda/${pick[2].id}`, read: true, createdAt: ago(180) },
    { type: 'agenda-change', title: 'Room change', body: `${pick[4].get('title')} moved to the Bryant Room.`, href: `/agenda/${pick[4].id}`, read: true, createdAt: ago(600) },
  ];
  for (const [i, n] of notes.entries()) await store.doc(`${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.notifications}/preview-${i}`).set(n);
  // Messages: two threads with made-up attendees from the directory.
  const dir = (await store.collection(COLLECTIONS.directory).limit(6).get()).docs.filter((d) => d.id !== uid);
  const threadIds: string[] = [];
  const convo = [
    ['Hi! Saw your profile. Are you going to the graph RAG workshop?', 'Yes, Tuesday morning. Want to sit together?', 'Perfect, see you at the registration desk at 8:45.'],
    ['Thanks for the great question in the keynote Q&A.', 'Thank you! Happy to continue the conversation over coffee.'],
  ];
  for (const [t, lines] of convo.entries()) {
    const other = dir[t].id; const threadId = [uid, other].sort().join('_');
    threadIds.push(threadId);
    for (const m of (await store.collection(`${COLLECTIONS.threads}/${threadId}/${SUBCOLLECTIONS.messages}`).get()).docs) await m.ref.delete();
    let at = 200 - t * 100;
    for (const [i, body] of lines.entries()) {
      const sender = i % 2 === 0 ? other : uid;
      await store.doc(`${COLLECTIONS.threads}/${threadId}/${SUBCOLLECTIONS.messages}/preview-${i}`).set({ senderId: sender, body, sentAt: ago(at -= 7) });
    }
    await store.doc(`${COLLECTIONS.threads}/${threadId}`).set({ eventId: EVENT_ID, participantIds: [uid, other].sort(), lastMessage: lines.at(-1), lastMessageAt: ago(at), lastSenderId: lines.length % 2 ? other : uid, unread: { [uid]: t === 0 ? 1 : 0, [other]: 0 } });
    console.log('thread', threadId, dir[t].get('displayName') ?? dir[t].get('name'));
  }
  // Saved contact.
  await store.doc(`${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.savedContacts}/${dir[0].id}`).set({ contactUid: dir[0].id, note: 'Graph RAG workshop, Tuesday', savedAt: ago(100) });
  // Logistics card (made up).
  await store.doc(`${COLLECTIONS.settings}/${SETTINGS_KEYS.logistics}`).set({ eventId: EVENT_ID, values: {
    emergencyNumber: '911', venueSecurity: 'Front desk, ground floor, (212) 555-0142', medicalPoint: 'First aid room next to the coat check, level 2',
    assemblyPoint: 'Bryant Park, by the fountain on 6th Avenue', onSiteLead: 'Sam Rivera', onSiteLeadPhone: '(917) 555-0187',
    incidentProcedure: 'Tell any staff member in a KGC shirt, or call the on-site lead. In an evacuation, follow venue staff to the assembly point.', planReady: true,
  } });
  // Sessions with Q&A / polls flags, for the home "Session Q&A" and "Polls" lists.
  console.log('qa sessions', sessions.filter((s) => s.get('qaEnabled')).length, 'poll sessions', sessions.filter((s) => s.get('pollsEnabled')).length);
  console.log('saved', pick.slice(2, 7).map((s) => s.id).join(','), 'live', live.id, 'rec', rec.id);

  // Ids for the detail shots: the session with the most questions (so a scroll
  // shows more of them and an answered one), the session whose poll is open,
  // and the first thread.
  let qaSession = '';
  let qaCount = -1;
  let pollSession = '';
  for (const s of sessions) {
    const n = (await s.ref.collection(SUBCOLLECTIONS.questions).count().get()).data().count;
    if (n > qaCount) [qaSession, qaCount] = [s.id, n];
    if (!pollSession && !(await s.ref.collection(SUBCOLLECTIONS.polls).where('open', '==', true).limit(1).get()).empty) {
      pollSession = s.id;
    }
  }
  const ids = { QA_SESSION: qaSession, POLL_SESSION: pollSession, THREAD: threadIds[0] ?? '' };
  console.log('ids', ids);
  if (process.env.PREVIEW_IDS_FILE) {
    writeFileSync(process.env.PREVIEW_IDS_FILE, Object.entries(ids).map(([k, v]) => `${k}='${v}'\n`).join(''));
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
