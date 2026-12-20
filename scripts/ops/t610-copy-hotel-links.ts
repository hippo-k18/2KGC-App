/**
 * T610: copy the three hotel Link documents into Content > Hotels.
 *
 *   npx tsx scripts/ops/t610-copy-hotel-links.ts            # dry run, prints what it would add
 *   npx tsx scripts/ops/t610-copy-hotel-links.ts --apply    # adds them
 *
 * Without FIRESTORE_EMULATOR_HOST this is the LIVE project, through
 * GOOGLE_APPLICATION_CREDENTIALS. Run from the repo root.
 *
 * The hotels are added showing, so run it once the website and dashboard are
 * live. It only reads `documents`, and writes nothing if any of the three cannot
 * be found or if the hotels list already has a hotel, so a second run, or a run
 * after somebody removed a hotel, changes nothing.
 */
import { copyHotelLinks } from '../src/lib/hotel-links.js';
import { db, targetDescription } from '../src/lib/firestore.js';

const apply = process.argv.includes('--apply');

async function main() {
  console.log(`Target: ${targetDescription()}`);
  const r = await copyHotelLinks(db(), { apply, log: console.log });
  for (const p of r.problems) console.error(`PROBLEM: ${p}`);
  if (r.problems.length > 0) {
    console.error('Nothing written.');
    process.exitCode = 1;
  } else if (apply) {
    console.log(`Added ${r.created.length}.`);
  } else {
    console.log('Dry run. Nothing written. Add --apply to write.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
