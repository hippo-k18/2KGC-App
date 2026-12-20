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
 * live. It only reads `documents`, never overwrites a hotel, and writes nothing
 * if any of the three documents cannot be found. Safe to run twice, except that
 * a hotel somebody has since removed would come back.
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
    console.log(`Added ${r.created.length}, already there ${r.skipped.length}.`);
  } else {
    console.log('Dry run. Nothing written. Add --apply to write.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
