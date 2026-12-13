/**
 * Preview only (T566): sponsor banners, booth codes and passport stamps for
 * the simulator shots, on top of `npm run seed`. Emulator only, under a
 * `demo-` project id; it refuses anything else.
 *
 * - Banners on Home, Agenda, Community and Announcements, and one on the
 *   leaderboard, for the first listed sponsors. The artwork is read from
 *   PNG files in PREVIEW_BANNER_DIR (graph.png, vector.png, lead.png) and
 *   stored as data URLs, so no Storage emulator is needed.
 * - The first sponsor is made an exhibitor with a booth and two documents.
 * - A booth code for every exhibitor, written to PREVIEW_IDS_FILE as
 *   BOOTH_CODE (the first sponsor's) for typing at the scanner.
 * - The preview attendee holds one scanned stamp and one carried over from
 *   the phone.
 * - Every App Content section reads real data, so the shots show the seeded
 *   sponsors and their booths rather than the bundled sample.
 *
 *   FIRESTORE_EMULATOR_HOST=… FIREBASE_AUTH_EMULATOR_HOST=… GCLOUD_PROJECT=demo-… \
 *   PREVIEW_BANNER_DIR=… npx tsx scripts/src/preview-sponsor-roi.ts
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  APP_CONTENT_SECTIONS,
  COLLECTIONS,
  SETTINGS_KEYS,
  EVENT_ID,
  boothCodeFromBytes,
  eventDay,
  mergeSponsorList,
  stampId,
} from '@kgc/shared';
import { getAuth } from 'firebase-admin/auth';

import { db } from './lib/firestore.js';

if (
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !String(process.env.GCLOUD_PROJECT).startsWith('demo-')
) {
  console.error('emulator only');
  process.exit(1);
}

const dir = process.env.PREVIEW_BANNER_DIR ?? '';
const art = (name: string) => `data:image/png;base64,${readFileSync(join(dir, `${name}.png`)).toString('base64')}`;

async function main() {
  const store = db();
  const uid = (await getAuth().getUserByEmail('preview@kgc.test')).uid;
  const sponsorsSnap = await store.collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).get();
  const listed = sponsorsSnap.docs.filter((d) => !d.get('archivedAt') && !d.get('hidden'));
  const [first, second, third] = listed;
  if (!first || !second || !third) throw new Error('need three sponsors; run npm run seed first');

  await first.ref.set(
    {
      exhibitor: true,
      boothLocation: first.get('boothLocation') || '12',
      downloads: [
        { label: 'Product overview (PDF)', url: 'https://www.knowledgegraph.tech/' },
        { label: 'Case study: drug discovery graph', url: 'https://www.knowledgegraph.tech/' },
      ],
    },
    { merge: true },
  );

  const now = new Date();
  await store.doc(`${COLLECTIONS.settings}/${SETTINGS_KEYS.appContent}`).set({
    eventId: EVENT_ID,
    values: { sources: Object.fromEntries(APP_CONTENT_SECTIONS.map((s) => [s, 'real'])) },
    updatedAt: now,
  });
  // Start clean: earlier runs' codes and stamps go.
  for (const col of [COLLECTIONS.boothCodes, COLLECTIONS.passportStamps]) {
    const old = await store.collection(col).get();
    await Promise.all(old.docs.map((d) => d.ref.delete()));
  }
  const banner = (id: string, sponsorId: string, image: string, placements: string[], extra: Record<string, unknown> = {}) =>
    store.doc(`${COLLECTIONS.sponsorBanners}/${id}`).set({
      eventId: EVENT_ID,
      sponsorId,
      imageURL: art(image),
      link: 'sponsor',
      placements,
      active: true,
      createdAt: now,
      updatedAt: now,
      ...extra,
    });
  await banner('preview-banner-graph', first.id, 'graph', ['home', 'agenda', 'community', 'announcements'], {
    alt: 'Graph workshop at our booth, 2pm daily',
  });
  await banner('preview-banner-vector', second.id, 'vector', ['home', 'community'], { alt: 'Live demo at the booth' });
  await banner('preview-banner-lead', third.id, 'lead', ['leaderboard'], { alt: 'Leaderboard prizes' });

  const listings = await store.collection(COLLECTIONS.exhibitorListings).get();
  const sponsorsAfter = await store.collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).get();
  const booths = mergeSponsorList(
    sponsorsAfter.docs.map((d) => ({ id: d.id, ...d.data() }) as never),
    listings.docs.map((d) => ({ id: d.id, ...d.data() }) as never),
  ).filter((e) => e.exhibitor);

  let firstCode = '';
  for (const b of booths) {
    const code = boothCodeFromBytes(randomBytes(8));
    await store.doc(`${COLLECTIONS.boothCodes}/${code}`).set({
      boothId: b.id,
      boothName: b.name,
      kind: b.kind,
      createdAt: now,
    });
    if (b.id === first.id) firstCode = code;
  }

  // One booth already scanned, one carried over from the phone.
  const others = booths.filter((b) => b.id !== first.id);
  const day = eventDay(now);
  if (others[0]) {
    await store.doc(`${COLLECTIONS.passportStamps}/${stampId(uid, others[0].id)}`).set({
      eventId: EVENT_ID, uid, boothId: others[0].id, boothName: others[0].name, source: 'scan', day, createdAt: now,
    });
  }
  if (others[1]) {
    await store.doc(`${COLLECTIONS.passportStamps}/${stampId(uid, others[1].id)}`).set({
      eventId: EVENT_ID, uid, boothId: others[1].id, boothName: others[1].name, source: 'device', day, createdAt: now,
    });
  }

  if (process.env.PREVIEW_IDS_FILE) {
    appendFileSync(
      process.env.PREVIEW_IDS_FILE,
      `BOOTH_SPONSOR=${first.id}\nBOOTH_CODE=${firstCode}\nCARRIED_BOOTH=${others[1]?.id ?? ''}\nCARRIED_KIND=${others[1]?.kind ?? ''}\n`,
    );
  }
  console.log(`sponsor-roi preview: 3 banners, ${booths.length} booth codes, booth ${first.id} code ${firstCode}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
