/**
 * Show on /tickets that the Workshops ticket includes the HCLS Symposium
 * (T583, change request zaRasM6mN1ofOw3Uy0vU, Thomas's decision on Dec 9).
 *
 * ── What it writes ──────────────────────────────────────────────────────────
 *
 * Only `ticketTypes/workshops`, and only what is missing
 * (`workshopsHclsPatch` in `src/lib/hcls-ticket.ts`):
 *
 *   - `badge: "Includes HCLS"`, the pill beside the name on the /tickets card.
 *   - `tagline` and an `includes` line naming HCLS, from the seed, but only if
 *     the document does not already mention HCLS. On 2026-12-15 the live
 *     document already did, so the dry run then proposed the badge alone.
 *
 * The price, name, phases and everything else are left as they are. The same
 * badge can be typed on the dashboard instead: Tickets › 1.1 Create Tickets ›
 * Workshops › Badge.
 *
 * ── It backs up, then prints, then writes ───────────────────────────────────
 *
 * The document is saved as JSON first, to `--backup-dir` (default `./backups`).
 * A dry run is the default; nothing is written without `--apply`, and
 * `--apply` stops if the backup cannot be written.
 *
 *   FIRESTORE_EMULATOR_HOST=localhost:8583 GCLOUD_PROJECT=demo-t583 npx tsx scripts/ops/workshops-hcls.ts
 *   GOOGLE_APPLICATION_CREDENTIALS=… npx tsx scripts/ops/workshops-hcls.ts
 *   GOOGLE_APPLICATION_CREDENTIALS=… npx tsx scripts/ops/workshops-hcls.ts --apply
 *
 * To undo: write the backed-up `badge`, `tagline` and `includes` back.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import admin from 'firebase-admin';
import { COLLECTIONS, EVENT_ID, type TicketTypeDoc } from '@kgc/shared';
import { TICKET_TYPE_SEED } from '../src/lib/ticket-types.js';
import { workshopsHclsPatch } from '../src/lib/hcls-ticket.js';

const apply = process.argv.includes('--apply');
const dirArg = process.argv.find((a) => a.startsWith('--backup-dir='));
const backupDir = resolve(dirArg ? dirArg.slice('--backup-dir='.length) : 'backups');
const PROJECT = process.env.GCLOUD_PROJECT ?? 'kgc-conference-app-and-website';
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const ID = 'workshops';

async function main() {
  if (!emulator && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error(
      'Set GOOGLE_APPLICATION_CREDENTIALS to the service-account file, or ' +
        'FIRESTORE_EMULATOR_HOST to run against the emulator.',
    );
    process.exit(1);
  }
  admin.initializeApp(
    emulator ? { projectId: PROJECT } : { credential: admin.credential.applicationDefault(), projectId: PROJECT },
  );
  const db = admin.firestore();
  const ref = db.collection(COLLECTIONS.ticketTypes).doc(ID);
  const now = new Date();

  console.log(`${apply ? 'APPLYING to' : 'Dry run against'} ${emulator ? `emulator ${emulator}` : PROJECT}\n`);

  const snap = await ref.get();
  if (!snap.exists) {
    console.error(`  ✗ ticketTypes/${ID} does not exist. Stopping; nothing written.`);
    process.exit(1);
  }
  const doc = snap.data() as TicketTypeDoc;
  if (doc.eventId !== EVENT_ID) {
    console.error(`  ✗ ${ID} belongs to ${doc.eventId}, not ${EVENT_ID}. Stopping; nothing written.`);
    process.exit(1);
  }

  const seed = TICKET_TYPE_SEED.find((t) => t.id === ID)!;
  const patch = workshopsHclsPatch(doc, { tagline: seed.tagline ?? '', includes: seed.includes });
  const keys = Object.keys(patch) as (keyof typeof patch)[];

  for (const k of ['badge', 'tagline', 'includes'] as const) {
    const before = JSON.stringify(doc[k] ?? null);
    console.log(k in patch ? `  ${k}: ${before}\n      → ${JSON.stringify(patch[k])}` : `  ${k}: ${before} (kept, already mentions HCLS)`);
  }
  console.log(`  name ${JSON.stringify(doc.name)}, price $${doc.priceCents / 100}: kept`);

  if (keys.length === 0) {
    console.log('\nNothing to change.');
    return;
  }

  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const backupPath = join(backupDir, `ticketTypes-workshops-hcls-${stamp}.json`);
  try {
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(
      backupPath,
      JSON.stringify({ project: emulator ? `emulator ${emulator}` : PROJECT, at: now, before: { [ID]: snap.data() } }, null, 2),
    );
    console.log(`\nBackup: ${backupPath}`);
  } catch (err) {
    console.error(`\n✗ Could not write the backup to ${backupPath}.`, err);
    if (apply) {
      console.error('Nothing written.');
      process.exit(1);
    }
  }

  if (!apply) {
    console.log('Nothing written. Re-run with --apply to write.');
    return;
  }
  await ref.set({ ...patch, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  console.log(`Wrote ${keys.join(', ')} on ticketTypes/${ID}.`);
}

if (process.argv[1] && /workshops-hcls\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
