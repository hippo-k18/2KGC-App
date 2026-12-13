/**
 * Preview only (T563): contacts and lead retrieval data for the simulator
 * shots, on top of `npm run seed` and `preview-extra.ts`. Emulator only, under
 * a `demo-` project id; it refuses anything else.
 *
 * - The preview attendee staffs the first listed sponsor (`sponsorContacts`),
 *   which has three qualifier questions and suggested tags, and two leads.
 *   The claim itself is NOT written here: the app's call to the website's
 *   `/api/app/staff/refresh` grants it, which is the path being shown.
 * - An active registration with claim code `KGC563`, to type at the scanner
 *   (the simulator has no camera).
 * - Three contacts (one with a private note), one request waiting for the
 *   preview attendee, and one request the preview attendee sent.
 *
 *   FIRESTORE_EMULATOR_HOST=… FIREBASE_AUTH_EMULATOR_HOST=… GCLOUD_PROJECT=demo-… \
 *     npx tsx scripts/src/preview-networking.ts
 */
import { randomBytes } from 'node:crypto';
import {
  COLLECTIONS,
  EVENT_ID,
  LEAD_SETTINGS_DOC,
  SUBCOLLECTIONS,
  connectionId,
  connectionUsers,
  leadConsentWording,
  staffEmailsOf,
} from '@kgc/shared';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';

import { db } from './lib/firestore.js';

if (
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !String(process.env.GCLOUD_PROJECT).startsWith('demo-')
) {
  console.error('emulator only');
  process.exit(1);
}

const ago = (min: number) => Timestamp.fromMillis(Date.now() - min * 60_000);

async function main() {
  const store = db();
  const me = await getAuth().getUserByEmail('preview@kgc.test');
  const uid = me.uid;

  const sponsors = (await store.collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).get()).docs.filter(
    (d) => !d.get('archivedAt') && !d.get('hidden'),
  );
  const stand = sponsors[0];
  if (!stand) throw new Error('no sponsor to staff; run npm run seed first');
  const staff = [
    { name: 'Ada Preview', email: 'preview@kgc.test' },
    { name: 'Sam Booth', email: 'sam.booth@kgc.test' },
  ];
  await store.doc(`${COLLECTIONS.sponsorContacts}/${stand.id}`).set({
    eventId: EVENT_ID,
    sponsorId: stand.id,
    staff,
    staffEmails: staffEmailsOf(staff),
    updatedAt: ago(60),
  });
  await store.doc(`${COLLECTIONS.sponsors}/${stand.id}/${SUBCOLLECTIONS.leadSettings}/${LEAD_SETTINGS_DOC}`).set({
    eventId: EVENT_ID,
    sponsorId: stand.id,
    qualifiers: [
      { id: 'q1', label: 'Budget this year', kind: 'choice', options: ['Under $50k', '$50k to $250k', 'Over $250k'] },
      { id: 'q2', label: 'Buying timeline', kind: 'choice', options: ['This quarter', 'This year', 'Exploring'] },
      { id: 'q3', label: 'Use case', kind: 'text' },
    ],
    tags: ['Knowledge graphs', 'GenAI', 'Healthcare', 'Send pricing'],
    updatedAt: ago(60),
  });
  const wording = leadConsentWording(String(stand.get('name') ?? 'this sponsor'));
  const lead = (id: string, name: string, email: string, company: string, title: string, min: number, extra: Record<string, unknown>) =>
    store.doc(`${COLLECTIONS.sponsors}/${stand.id}/${SUBCOLLECTIONS.leads}/${id}`).set({
      eventId: EVENT_ID,
      sponsorId: stand.id,
      registrationId: id,
      source: 'app-scan',
      name,
      email,
      company,
      title,
      scannedBy: { uid: 'preview-sam', name: 'Sam Booth', email: 'sam.booth@kgc.test' },
      scannedAt: ago(min),
      consent: { grantedAt: ago(min), wording, source: 'badge-scan-app' },
      ...extra,
    });
  await lead('reg_preview_lead_1', 'Priya Raman', 'priya@pharma.test', 'Northwind Pharma', 'Head of Data', 45, {
    rating: 'hot',
    tags: ['Healthcare', 'Send pricing'],
    answers: { q1: '$50k to $250k', q2: 'This quarter', q3: 'Drug interaction graph' },
    note: 'Wants a demo with their architect next week.',
  });
  await lead('reg_preview_lead_2', 'Tomás Ortega', 'tomas@bank.test', 'Harbor Bank', 'Enterprise Architect', 90, {
    rating: 'warm',
    tags: ['Knowledge graphs'],
  });

  // A badge to type at the scanner.
  await store.doc(`${COLLECTIONS.registrations}/reg_preview_grace`).set({
    eventId: EVENT_ID,
    email: 'grace@kgc.test',
    name: 'Grace Hopper',
    company: 'Compiler Labs',
    title: 'Chief Scientist',
    ticketType: 'main-conference',
    status: 'active',
    qrSecret: randomBytes(24).toString('base64url'),
    claimCode: 'KGC563',
    createdAt: ago(600),
    updatedAt: ago(600),
  });

  // Contacts, from seeded people so their directory photos show.
  const people = (await store.collection(COLLECTIONS.directory).where('eventId', '==', EVENT_ID).limit(12).get()).docs.filter(
    (d) => d.id !== uid,
  );
  const myCard = { name: 'Ada Preview', email: 'preview@kgc.test', company: 'Preview Co', title: 'Product Lead' };
  const cardOf = (d: FirebaseFirestore.QueryDocumentSnapshot) => ({
    name: String(d.get('name') ?? 'Attendee'),
    email: `${d.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}@kgc.test`,
    ...(d.get('company') ? { company: String(d.get('company')) } : {}),
    ...(d.get('title') ? { title: String(d.get('title')) } : {}),
  });
  const code = () => randomBytes(24).toString('base64url');
  const connect = async (other: FirebaseFirestore.QueryDocumentSnapshot, status: 'accepted' | 'pending', requestedBy: string, min: number) => {
    const id = connectionId(uid, other.id);
    await store.doc(`${COLLECTIONS.connections}/${id}`).set({
      eventId: EVENT_ID,
      users: connectionUsers(uid, other.id),
      requestedBy,
      viaCode: code(),
      status,
      cards:
        status === 'accepted'
          ? { [uid]: myCard, [other.id]: cardOf(other) }
          : requestedBy === uid
            ? { [uid]: myCard }
            : { [other.id]: cardOf(other) },
      createdAt: ago(min),
      ...(status === 'accepted' ? { acceptedAt: ago(min - 1) } : {}),
    });
    return id;
  };
  const [a, b, c, d, e] = people;
  const first = await connect(a, 'accepted', a.id, 30);
  await connect(b, 'accepted', uid, 120);
  await connect(c, 'accepted', c.id, 240);
  await connect(d, 'pending', d.id, 5);
  await connect(e, 'pending', uid, 15);
  await store.doc(`${COLLECTIONS.connections}/${first}/${SUBCOLLECTIONS.notes}/${uid}`).set({
    note: 'Works on ontology tooling. Send the KGC Learn link.',
    updatedAt: ago(20),
  });

  console.log(`stand ${stand.id} (${stand.get('name')}); contacts with ${a.id}, ${b.id}, ${c.id}; request from ${d.id}; sent to ${e.id}`);
  if (process.env.PREVIEW_IDS_FILE) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.PREVIEW_IDS_FILE, `STAND="${stand.id}"\nCONTACT="${first}"\nLEAD="reg_preview_lead_1"\n`);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
