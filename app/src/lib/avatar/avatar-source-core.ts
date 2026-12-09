/**
 * What an avatar shows, decided once for every screen (T496).
 *
 * The owner's rule: an avatar is there to help you recognise someone across a
 * room, not to decorate a row. So a picture of the person always wins, then
 * the next most recognisable thing we hold about them, and only then the
 * generated graph:
 *
 *   1. their own photo (`photoURL` on the profile, or on a speaker record);
 *   2. for a sample (`demo-`) person or speaker only, the bundled stock
 *      portrait (`sample-photos.ts`);
 *   3. a speaker headshot, when this attendee is also a speaker
 *      (`speakers.userId`), because the programme often has a portrait of
 *      someone who never uploaded one to the app;
 *   4. their company's logo, when a sponsor or exhibitor of that name has one,
 *      drawn as a small tile inside the person's colour ring so two people from
 *      one company are still told apart;
 *   5. the graph avatar (T491), in the concept they chose.
 *
 * Never initials. The Monogram concept stays as something a person may pick.
 *
 * Real and sample never mix, in either direction: a stock portrait is only for
 * a `demo-` id, and a sample sponsor's bundled logo is only for a sample
 * person, so a real attendee at a company that happens to share a name with an
 * invented one is never shown the invented logo.
 *
 * Pure, so `avatar-source-core.test.ts` pins the order without React.
 */

import { servableLogoURL } from '@kgc/shared';

export type AvatarSource =
  | { kind: 'photo'; uri: string }
  | { kind: 'sample'; id: string }
  | { kind: 'headshot'; uri: string }
  | { kind: 'logo'; logo: LogoRef }
  | { kind: 'graph' };

/** A company logo: a URL for a real sponsor or exhibitor, a bundled one for a sample. */
export type LogoRef = { uri: string; sample?: false } | { sampleId: string; sample: true };

export interface AvatarLookup {
  /** Speaker headshot URL, keyed by the attendee uid it belongs to (`speakers.userId`). */
  headshots: ReadonlyMap<string, string>;
  /** Company logos, keyed by `companyKey(name)`. */
  logos: ReadonlyMap<string, LogoRef>;
}

export const EMPTY_LOOKUP: AvatarLookup = {
  headshots: new Map(),
  logos: new Map(),
};

export interface AvatarSubject {
  /** The uid, or the speaker id for a speaker. */
  id?: string;
  photoURL?: string;
  company?: string;
}

const SAMPLE_PREFIX = 'demo-';

export function isSampleId(id: string | undefined): boolean {
  return typeof id === 'string' && id.startsWith(SAMPLE_PREFIX);
}

/**
 * A URL an `<Image>` can show. Storage download URLs, other https, a local
 * `file:` picked a moment ago; never `javascript:` or an empty string.
 */
export function isShowableUri(uri: unknown): uri is string {
  return typeof uri === 'string' && /^(https?|file):\/\/\S+$/i.test(uri.trim());
}

const SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'company',
  'gmbh',
  'plc',
  'sa',
  'ag',
  'bv',
  'nv',
  'srl',
  'pty',
  'lp',
  'llp',
]);

/**
 * The key two spellings of one company share: case, accents, punctuation,
 * `&`/`and` and a trailing legal suffix do not matter. "Lattice & Lark, Inc."
 * and "lattice and lark" are one company. Empty for nothing usable.
 */
export function companyKey(name: string | undefined | null): string {
  if (!name) return '';
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}

/** Builds the logo table from sponsors and exhibitors. First logo for a name wins. */
export function logoTable(
  orgs: readonly { id: string; name: string; logoURL?: string }[],
  sampleLogo: (id: string) => boolean,
): Map<string, LogoRef> {
  const out = new Map<string, LogoRef>();
  for (const o of orgs) {
    const key = companyKey(o.name);
    if (!key || out.has(key)) continue;
    if (isSampleId(o.id)) {
      if (sampleLogo(o.id)) out.set(key, { sampleId: o.id, sample: true });
    } else {
      // The same filter the sponsor rows use: a logo still on Whova's CDN is dropped.
      const uri = servableLogoURL(o.logoURL);
      if (isShowableUri(uri)) out.set(key, { uri });
    }
  }
  return out;
}

/** Headshots by attendee uid, from speakers that are linked to an account. */
export function headshotTable(
  speakers: readonly { id: string; userId?: string; photoURL?: string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of speakers) {
    if (!s.userId || isSampleId(s.id) || !isShowableUri(s.photoURL)) continue;
    if (!out.has(s.userId)) out.set(s.userId, s.photoURL);
  }
  return out;
}

export function resolveAvatar(
  subject: AvatarSubject,
  lookup: AvatarLookup,
  hasSamplePhoto: (id: string) => boolean,
): AvatarSource {
  const { id, photoURL, company } = subject;
  if (isShowableUri(photoURL)) return { kind: 'photo', uri: photoURL.trim() };

  const sample = isSampleId(id);
  if (sample && id && hasSamplePhoto(id)) return { kind: 'sample', id };

  if (!sample && id) {
    const headshot = lookup.headshots.get(id);
    if (headshot) return { kind: 'headshot', uri: headshot };
  }

  const key = companyKey(company);
  const logo = key ? lookup.logos.get(key) : undefined;
  if (logo && Boolean(logo.sample) === sample) return { kind: 'logo', logo };

  return { kind: 'graph' };
}
