import { COLLECTIONS, DEMO_LOGO_PATH, EVENT_ID } from '@kgc/shared';

import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '../../app/src/data/demo/sponsors.js';
import { rekey, type DemoWrite } from './rekey.js';

/**
 * Sponsors and exhibitors for the Demo Conference, in ONE file on purpose.
 *
 * TODO(T523): T523 (branch t523-sponsors) is changing the sponsor and
 * exhibitor model and adds a sponsor manager role. This seeds the CURRENT
 * shape (`SponsorDoc`, `ExhibitorDoc` + its `exhibitorListings` projection).
 * When T523 merges, rewrite this file to its model, keep the `dx-` ids, and
 * link Poyao (`team.ts`, role 'sponsorManager') to the sponsors T523 expects a
 * manager to own.
 *
 * Logos are static files on www (`apps/web/public/demo-event/logos/`), copied
 * from the app's bundled sample logos, because the demo project has no Cloud
 * Storage on the Spark plan.
 */
export function sponsorWrites(photoOrigin: string, now: Date): DemoWrite[] {
  const logo = (id: string) => `${photoOrigin}${DEMO_LOGO_PATH}/${id}.png`;
  const out: DemoWrite[] = [];

  for (const s of FIXTURE_SPONSORS) {
    const id = rekey(s.id);
    const slug = id.replace(/^dx-spn-/, '');
    out.push({
      path: `${COLLECTIONS.sponsors}/${id}`,
      data: {
        eventId: EVENT_ID,
        name: s.name,
        tier: s.tier,
        boothLocation: s.boothLocation,
        description: s.description,
        offers: s.offers ?? [],
        logoURL: logo(id),
        contactName: `${s.name} events team`,
        contactEmail: `events@${slug}.example.invalid`,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  for (const e of FIXTURE_EXHIBITORS) {
    const id = rekey(e.id);
    const slug = id.replace(/^dx-exh-/, '');
    // The server-only record the dashboard reads...
    out.push({
      path: `${COLLECTIONS.exhibitors}/${id}`,
      data: {
        eventId: EVENT_ID,
        name: e.name,
        boothNumber: e.boothNumber,
        description: e.description,
        logoURL: logo(id),
        contactName: `${e.name} team`,
        contactEmail: `booth@${slug}.example.invalid`,
        passesAllocated: 3,
        passesUsed: 1,
        status: 'confirmed',
        createdAt: now,
        updatedAt: now,
      },
    });
    // ...and the attendee-readable projection the app reads. Written here
    // because the mirror trigger cannot run on Spark.
    out.push({
      path: `${COLLECTIONS.exhibitorListings}/${id}`,
      data: {
        eventId: EVENT_ID,
        exhibitorId: id,
        name: e.name,
        boothNumber: e.boothNumber,
        description: e.description,
        logoURL: logo(id),
        createdAt: now,
        updatedAt: now,
      },
    });
  }
  return out;
}
