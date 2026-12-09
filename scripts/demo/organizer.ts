/**
 * Grants the organizer role in the Demo Conference project only.
 *
 *   npm run demo:organizer -- --project kgc-demo-event someone@example.com
 *
 * The account must exist (the person has signed in to the demo once, or is a
 * seeded team member). Adds 'organizer' to the `roles` claim and to
 * `users/{uid}.roles`, keeps every other claim, and stamps `registered`, since
 * `isOrganizer()` in the rules needs both. The person signs out and in again
 * (or waits for the token refresh, up to an hour) to pick it up.
 */
import { pathToFileURL } from 'node:url';

import { COLLECTIONS, EVENT_ID, assertDemoProjectId } from '@kgc/shared';

import { demoAdminFromProcess, type DemoAdmin } from './guard.js';

export async function grantOrganizer(admin: DemoAdmin, email: string) {
  assertDemoProjectId(admin.app.options.projectId, 'demo organizer');
  const user = await admin.auth.getUserByEmail(email.trim().toLowerCase());
  const claims = (user.customClaims ?? {}) as Record<string, unknown>;
  const had = Array.isArray(claims.roles) ? (claims.roles as string[]) : ['attendee'];
  const roles = [...new Set([...had, 'organizer'])];
  await admin.auth.setCustomUserClaims(user.uid, { ...claims, registered: true, roles, eventId: EVENT_ID });
  await admin.db.collection(COLLECTIONS.users).doc(user.uid).set({ roles, updatedAt: new Date() }, { merge: true });
  return { uid: user.uid, roles };
}

async function main() {
  const argv = process.argv.slice(2);
  const admin = demoAdminFromProcess('demo organizer', true);
  const email = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--project').find((a) => a.includes('@'));
  if (!email) {
    console.error('Usage: npm run demo:organizer -- --project kgc-demo-event <email>');
    process.exit(2);
  }
  const r = await grantOrganizer(admin, email);
  console.log(`${email} (${r.uid}) now has roles ${r.roles.join(', ')} in the demo project.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
