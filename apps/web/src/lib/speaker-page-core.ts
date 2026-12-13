import {
  confirmSpeakers,
  type ConfirmedSpeaker,
  type ProgrammeSession,
  type RosterSpeaker,
} from './confirmed-speakers';
import { assignSpeakerSlugs, type SluggableSpeaker } from './speaker-slugs';

/**
 * What `/speakers/<slug>` says about a speaker to a search engine (T549): its
 * title, its description, its JSON-LD, and who has one at all. Pure, so the tests run without
 * Firestore; the page in `app/speakers/[slug]` fetches and renders.
 */

/** The fields these helpers read. */
export interface SpeakerPageInput {
  slug: string;
  name: string;
  title?: string;
  company?: string;
  bio?: string;
  photoURL?: string;
  linkedin?: string;
  x?: string;
  website?: string;
}

type JsonLd = Record<string, unknown>;

/**
 * The speakers `/speakers` shows, each with the slug of their page. Slugs are
 * assigned over every speaker passed in, shown or not (`speaker-slugs.ts`).
 */
export function shownSpeakersWithSlugs<S extends RosterSpeaker & SluggableSpeaker>(
  speakers: S[],
  sessions: ProgrammeSession[],
  isReserved?: (slug: string) => boolean,
): (ConfirmedSpeaker<S> & { slug: string })[] {
  const slugs = assignSpeakerSlugs(speakers, isReserved);
  return confirmSpeakers(speakers, sessions).map((s) => ({ ...s, slug: slugs.get(s.id)! }));
}

/** The shown speaker at `/speakers/<slug>`, or `null`, which the page turns into a 404. */
export function findShownSpeaker<T extends { slug: string }>(shown: readonly T[], slug: string): T | null {
  return shown.find((s) => s.slug === slug) ?? null;
}

/** "Ada Lovelace, Example Co | KGC 2027 speaker", or without the company when there is none. */
export function speakerPageTitle(s: Pick<SpeakerPageInput, 'name' | 'company'>, edition: string): string {
  const who = s.company?.trim() ? `${s.name}, ${s.company.trim()}` : s.name;
  return `${who} | ${edition} speaker`;
}

/** "Chief Scientist, Example Labs", either half alone, or nothing. */
export const speakerRoleLine = (s: Pick<SpeakerPageInput, 'title' | 'company'>) =>
  [s.title, s.company].filter((v) => v?.trim()).join(', ');

/**
 * The meta description: the bio's first sentences up to about 160 characters,
 * cut on a word. With no bio, one plain line naming the speaker and the event.
 */
export function speakerDescription(s: SpeakerPageInput, edition: string): string {
  const text = (s.bio ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 40) {
    const role = speakerRoleLine(s);
    return role ? `${s.name}, ${role}, speaks at ${edition}.` : `${s.name} speaks at ${edition}.`;
  }
  if (text.length <= 160) return text;
  return `${text.slice(0, 157).replace(/\s+\S*$/, '')}…`;
}

/** An absolute URL for a photo that may be a path on this site. */
function absolute(url: string, origin: string): string {
  return /^https?:\/\//i.test(url) ? url : `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
}

/**
 * `schema.org/Person` for the speaker, joined to the conference's `Event` by
 * `performerIn`, as one `@graph`.
 *
 * `event` is the full node from `eventJsonLd()` when the programme is
 * published. Before then that function returns `null`, because it will not
 * guess a start date, and the Event here is the same `@id` with only what is
 * known for certain: the name, the site and the venue.
 */
export function speakerJsonLd(input: {
  speaker: SpeakerPageInput;
  origin: string;
  edition: string;
  event: JsonLd | null;
  eventName: string;
  venue: string;
}): JsonLd {
  const { speaker: s, origin } = input;
  const url = `${origin}/speakers/${s.slug}`;
  const eventId = `${origin}/#event`;
  const sameAs = [s.linkedin, s.x, s.website].filter((v): v is string => Boolean(v));

  const person: JsonLd = {
    '@type': 'Person',
    '@id': `${url}#person`,
    name: s.name,
    url,
    ...(s.photoURL ? { image: absolute(s.photoURL, origin) } : {}),
    ...(s.title?.trim() ? { jobTitle: s.title.trim() } : {}),
    ...(s.company?.trim() ? { worksFor: { '@type': 'Organization', name: s.company.trim() } } : {}),
    description: speakerDescription(s, input.edition),
    ...(sameAs.length ? { sameAs } : {}),
    performerIn: { '@id': eventId },
  };

  const base: JsonLd = input.event
    ? Object.fromEntries(Object.entries(input.event).filter(([k]) => k !== '@context'))
    : {
        '@type': 'Event',
        '@id': eventId,
        name: input.eventName,
        url: `${origin}/`,
        location: { '@type': 'Place', name: input.venue },
      };
  const event: JsonLd = { ...base, performer: { '@id': `${url}#person` } };

  return { '@context': 'https://schema.org', '@graph': [person, event] };
}

/**
 * The speaker addresses `sitemap.xml` lists: `/speakers` and one page per
 * shown speaker, or nothing at all while Speakers is switched off, when those
 * addresses redirect or 404.
 */
export function speakerSitemapPaths(visible: boolean, speakers: readonly { slug: string }[]): string[] {
  return visible ? ['/speakers', ...speakers.map((s) => `/speakers/${s.slug}`)] : [];
}
