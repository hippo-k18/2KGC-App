/**
 * The organizers of the HCLS symposium, as listed on `/hcls` (T381), in the
 * order Thomas gave them (Google Chat, 2026-11-08).
 *
 * Every link was checked by hand, or supplied by the owner, before it went in.
 * A card with no confirmed link shows a name only rather than a guessed
 * profile: a wrong LinkedIn page under somebody's name is worse than none. Each
 * link is one constant or field below, and the card picks it up.
 *
 * `affiliation` is left out where we do not know the current one. Tom
 * Plasterer's past-speaker entry says AstraZeneca, which is out of date.
 */

/** Supplied by the owner (T399, 2026-11-10). */
export const HELENA_DEUS_LINK: string | null = 'https://www.linkedin.com/in/helenadeus/';
/** Supplied by the owner (T399, 2026-11-10). No checked affiliation yet. */
export const ANALEE_ETHEREDGE_LINK: string | null = 'https://www.linkedin.com/in/aetheredge/';
export const ANALEE_ETHEREDGE_AFFILIATION: string | null = null;

export interface HclsOrganizer {
  name: string;
  affiliation: string | null;
  link: string | null;
  /** A photo under `public/`, or null for the initials avatar. */
  photo: string | null;
}

export const HCLS_ORGANIZERS: readonly HclsOrganizer[] = [
  {
    name: 'Helena Deus',
    affiliation: 'Bristol Myers Squibb',
    link: HELENA_DEUS_LINK,
    photo: '/kgc/speakers/helena-deus.jpg',
  },
  {
    name: 'Tom Plasterer',
    affiliation: null,
    link: 'https://www.linkedin.com/in/tplasterer',
    photo: '/kgc/past-speakers/tom-plasterer.webp',
  },
  {
    name: 'Deborah McGuinness',
    affiliation: 'Rensselaer Polytechnic Institute',
    link: 'https://en.wikipedia.org/wiki/Deborah_McGuinness',
    photo: '/kgc/past-speakers/deborah-mcguinness.webp',
  },
  {
    name: 'Jamie McCusker',
    /** Her current photo and employer, sent by her (T607, 2026-12-17). */
    affiliation: 'Genpact',
    link: 'https://www.linkedin.com/in/jpmccu',
    photo: '/kgc/organizers/jamie-mccusker.webp',
  },
  {
    name: 'Ted Slater',
    affiliation: 'EPAM Systems',
    link: 'https://www.linkedin.com/in/tedslater',
    photo: '/kgc/organizers/ted-slater.webp',
  },
  {
    name: 'Analee Etheredge',
    affiliation: ANALEE_ETHEREDGE_AFFILIATION,
    link: ANALEE_ETHEREDGE_LINK,
    /** Supplied by the owner (T414, 2026-11-16). */
    photo: '/kgc/organizers/analee-etheredge.webp',
  },
  {
    /** Company and link from the dashboard request (T621, 2026-12-22). */
    name: 'Eric Little',
    affiliation: 'Knowledge3',
    link: 'https://www.linkedin.com/in/eric-little-71b2a0b/',
    photo: '/kgc/past-speakers/eric-little-phd.webp',
  },
];

/** What the link says: the site it goes to, so nobody clicks blind. */
export function linkLabel(href: string): string {
  const host = new URL(href).hostname.replace(/^www\./, '');
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'LinkedIn';
  if (host.endsWith('wikipedia.org')) return 'Wikipedia';
  return 'Profile';
}

/**
 * The avatar letters, as the speaker cards make them. Not imported from
 * `components/speaker-grid.tsx`, which is a client module: a server page
 * calling a function from one gets a client reference, not the function.
 */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}
