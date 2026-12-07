import { registrationId } from '../src/lib/ids.js';

/**
 * The KGC team's own accounts in the Demo Conference (T522). EDIT HERE.
 *
 * These exist only in the demo project (`kgc-demo-event`). The seed creates
 * each one's Auth user (no password, email verified, `registered` claim) and
 * profile, and sends nothing: no email, no invite. Each person signs in later
 * with their own address and the emailed code, and because the uid below is
 * the same `registrationId(email)` the real sign-in derives
 * (`ensureAppAccount` in `scripts/src/lib/app-sign-in.ts`), they land in the
 * account seeded here.
 *
 * No photo on purpose: the app draws a neutral avatar from the name. Social
 * links stay empty. Titles and bios are generic; nothing private is invented.
 *
 * Re-running the seed rewrites these profile fields (merge), so this file is
 * the source of truth for them. A photo set in the app is kept, because the
 * seed never writes `photoURL` for the team.
 */

export interface TeamMember {
  /** Short key used by `team-posts.ts`. */
  key: string;
  email: string;
  name: string;
  title: string;
  company: string;
  bio: string;
  /** Labels from the profile editor's list (`@kgc/shared` interests.ts). */
  interests: string[];
  /**
   * Roles on the `roles` claim and on `users/{uid}.roles`. 'attendee' always.
   * TODO(T523): 'sponsorManager' is a placeholder name for the sponsor
   * manager role T523 is adding; rename it to T523's role once that merges.
   */
  roles: string[];
}

const KG = 'Knowledge Graphs';
const RAG = 'GenAI & LLMs';
const ONTO = 'Ontologies & Taxonomies';
const ENG = 'Data Engineering';
const GDB = 'Graph Databases';

export const TEAM: readonly TeamMember[] = [
  {
    key: 'hartigan',
    email: 'hartigandeely@gmail.com',
    name: 'Hartigan Deely',
    title: 'Organizer',
    company: 'KGC team',
    bio: 'Organizer of the Knowledge Graph Conference. Message me about anything in the app.',
    interests: [KG, RAG],
    roles: ['attendee', 'organizer'],
  },
  {
    key: 'francois',
    email: 'francois@knowledgegraph.tech',
    name: 'François Scharffe',
    title: 'Program team',
    company: 'KGC team',
    bio: 'Part of the KGC team. Happy to talk about the program and the speakers.',
    interests: [KG, ONTO],
    roles: ['attendee'],
  },
  {
    key: 'hippolyte',
    email: 'hippolyte@knowledgegraph.tech',
    name: 'Hippolyte de Schuytter',
    title: 'Organizing team',
    company: 'KGC team',
    bio: 'Part of the KGC team. Find me at the registration desk.',
    interests: [KG, ENG],
    roles: ['attendee'],
  },
  {
    key: 'thomas',
    email: 'thomas@knowledgegraph.tech',
    name: 'Thomas',
    title: 'Organizing team',
    company: 'KGC team',
    bio: 'Part of the KGC team. Ask me about the venue and the schedule.',
    interests: [KG, GDB],
    roles: ['attendee'],
  },
  {
    key: 'poyao',
    email: 'poya@knowledgegraph.tech',
    name: 'Poyao',
    title: 'Sponsorships',
    company: 'KGC team',
    bio: 'I look after our sponsors and exhibitors. Come by the Expo Hall and say hello.',
    interests: [KG, RAG],
    // TODO(T523): align 'sponsorManager' with T523's sponsor manager role name.
    roles: ['attendee', 'sponsorManager'],
  },
  {
    key: 'chase',
    email: 'chase@trytalkvalue.com',
    name: 'Chase',
    title: 'Partnerships',
    company: 'TalkValue',
    bio: 'Working with the KGC team on partnerships.',
    interests: [KG, RAG],
    roles: ['attendee'],
  },
  {
    key: 'min',
    email: 'min@trytalkvalue.com',
    name: 'Min',
    title: 'Program team',
    company: 'TalkValue',
    bio: 'Working with the KGC team on the program and speakers.',
    interests: [KG, ONTO],
    roles: ['attendee'],
  },
];

/** The uid the real sign-in derives for this address. */
export const teamUid = (m: Pick<TeamMember, 'email'>) => registrationId(m.email);

export function teamByKey(key: string): TeamMember {
  const m = TEAM.find((t) => t.key === key);
  if (!m) throw new Error(`No team member "${key}" in scripts/demo/team.ts`);
  return m;
}

/** A team key ('min') or any uid ('dx-u-01') to a uid. */
export function authorUid(ref: string): string {
  return ref.startsWith('dx-') ? ref : teamUid(teamByKey(ref));
}
