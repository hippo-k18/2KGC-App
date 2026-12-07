/**
 * Prints the document count per collection and subcollection in the demo
 * project, for checking a seed or reset.
 *
 *   npm run demo:counts -- --project kgc-demo-event
 *
 * Walks every document, so it is for the emulator and occasional checks, not a
 * cron (each document is a billed read on the real project).
 */
import { pathToFileURL } from 'node:url';

import type { CollectionReference } from 'firebase-admin/firestore';

import { demoAdminFromProcess, type DemoAdmin } from './guard.js';

export async function countAll(admin: DemoAdmin): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const walk = async (col: CollectionReference, key: string) => {
    const docs = await col.listDocuments();
    if (docs.length) out[key] = (out[key] ?? 0) + (await col.count().get()).data().count;
    for (const d of docs) {
      for (const sub of await d.listCollections()) await walk(sub, `${key}/*/${sub.id}`);
    }
  };
  for (const c of await admin.db.listCollections()) await walk(c, c.id);
  return out;
}

async function main() {
  const admin = demoAdminFromProcess('demo counts', false);
  const counts = await countAll(admin);
  console.table(counts);
  // Auth only where it matches Firestore: the Auth emulator, or the real key.
  const authOk = admin.target.emulator ? Boolean(admin.target.emulator.auth) : true;
  const users = authOk ? await admin.auth.listUsers(1000).catch(() => null) : null;
  if (users) console.log(`Auth users: ${users.users.length}${users.pageToken ? '+' : ''}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
