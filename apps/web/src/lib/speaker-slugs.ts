import { oldSiteTarget } from './old-site';

/**
 * The address of each speaker's page, `/speakers/<slug>` (T549).
 *
 * ── Derived, not stored, and stable anyway ──────────────────────────────────
 *
 * A slug is the speaker's name, lower-cased, accents stripped, everything else
 * folded to hyphens: "José Müller-Smith" is `jose-muller-smith`. Nothing writes
 * it to Firestore, so there is no second field to fall out of step with the
 * name. It is stable because collisions are settled in a fixed order: the
 * speaker created first keeps the bare slug and later ones get `-2`, `-3`.
 * A speaker added later can never take an address from somebody already
 * published. Renaming a speaker does move their page; that is the one change
 * that should.
 *
 * Slugs are assigned over every listed speaker, shown or not, so announcing a
 * second "Jane Smith" later does not move the first one's page.
 *
 * ── The old WordPress addresses win ─────────────────────────────────────────
 *
 * The old site had `/speakers/<name>/` pages, and over 300 of those addresses are
 * 301s to `/past-speakers/<name>` (`old-site.ts`), run by the middleware before
 * any page. A returning speaker whose bare slug is one of them would have a
 * page nobody could reach, and taking the address over would break the old
 * links' search standing. So a slug that is an old address counts as taken and
 * the speaker gets the next suffix free: `james-hendler-2`.
 *
 * Pure: no Firestore, so the tests run without it.
 */

/** A name as a URL segment. Never empty. */
export function slugifyName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return slug || 'speaker';
}

/** True when `/speakers/<slug>` is an old WordPress address the middleware redirects. */
export function isOldSpeakerAddress(slug: string): boolean {
  return oldSiteTarget(`/speakers/${slug}`) !== null;
}

export interface SluggableSpeaker {
  id: string;
  name: string;
  /** Creation time in milliseconds. Absent sorts first, as the oldest records do. */
  createdAtMs?: number;
}

/**
 * One slug per speaker id. The earliest-created speaker keeps the bare slug;
 * ties break on the id, so the answer never depends on the order passed in.
 */
export function assignSpeakerSlugs(
  speakers: readonly SluggableSpeaker[],
  isReserved: (slug: string) => boolean = isOldSpeakerAddress,
): Map<string, string> {
  const ordered = [...speakers].sort(
    (a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0) || a.id.localeCompare(b.id),
  );
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const s of ordered) {
    const base = slugifyName(s.name ?? '');
    let slug = base;
    for (let n = 2; taken.has(slug) || isReserved(slug); n += 1) slug = `${base}-${n}`;
    taken.add(slug);
    out.set(s.id, slug);
  }
  return out;
}
