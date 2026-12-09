/**
 * The interests an attendee can pick on their profile (T498).
 *
 * They used to be the event's track names, which made sense to the programme
 * committee and not to attendees: "EU Projects" or "Open Knowledge Networks"
 * is a slot in the agenda, not something you would say you are into. The
 * owner asked for a plain list people recognise, in two groups: the industry
 * you work in and the topics you care about.
 *
 * The labels are what is stored on `users.interests` and `directory.interests`
 * and what the People filter shows, so renaming one is a migration: add the
 * old label to `LEGACY_INTERESTS` pointing at the new one.
 */

export type InterestGroup = 'industry' | 'topic';

export interface Interest {
  label: string;
  group: InterestGroup;
}

export const INDUSTRY_INTERESTS = [
  'Healthcare & Life Sciences',
  'Finance & Banking',
  'Insurance',
  'Retail & E-commerce',
  'Manufacturing',
  'Media & Publishing',
  'Government & Public Sector',
  'Energy & Utilities',
  'Telecom',
  'Technology & Software',
  'Consulting & Services',
  'Education & Research',
  'Libraries & Cultural Heritage',
  'Legal',
  'Supply Chain & Logistics',
] as const;

export const TOPIC_INTERESTS = [
  'Knowledge Graphs',
  'GenAI & LLMs',
  'GraphRAG & AI Agents',
  'Data Engineering',
  'Ontologies & Taxonomies',
  'Graph Databases',
  'Semantic Web & Linked Data',
  'Data Governance',
  'Metadata Management',
  'Analytics & BI',
  'Graph Data Science',
  'Natural Language Processing',
  'Search & Discovery',
  'Data Architecture',
  'Sustainability & ESG',
  'Business Strategy',
  'Startups & Investing',
  'Careers',
] as const;

export const INTERESTS: readonly Interest[] = [
  ...INDUSTRY_INTERESTS.map((label) => ({ label, group: 'industry' as const })),
  ...TOPIC_INTERESTS.map((label) => ({ label, group: 'topic' as const })),
];

export const INTEREST_GROUP_LABELS: Record<InterestGroup, string> = {
  industry: 'Industry',
  topic: 'Topics',
};

/** The most a profile may list; `firestore.rules` bounds the list at 20. */
export const MAX_INTERESTS = 20;

/**
 * Old labels and the new ones they become. Keys are compared folded (lower
 * case, `&` read as `and`, punctuation ignored), so "Health Care",
 * "health-care" and "HEALTH CARE" all land on the same row. A value of `null`
 * means the old label has no attendee meaning and is dropped.
 *
 * Covers the sample track names (`scripts/src/lib/fixtures.ts`), KGC's real
 * eleven tracks (`programme-2026.ts`) and the labels the app's own sample
 * attendees used before this list existed.
 */
export const LEGACY_INTERESTS: Record<string, string[] | null> = {
  // Sample tracks.
  'Data Architecture': ['Data Architecture'],
  'Natural Language Processing': ['Natural Language Processing'],
  'Graph Data Science': ['Graph Data Science'],
  'Business Use Cases': ['Business Strategy'],
  'Ontologies & Taxonomies': ['Ontologies & Taxonomies'],
  'Content Knowledge Graphs': ['Knowledge Graphs', 'Media & Publishing'],
  SEO: ['Search & Discovery'],
  'Health Care': ['Healthcare & Life Sciences'],
  Healthcare: ['Healthcare & Life Sciences'],
  Libraries: ['Libraries & Cultural Heritage'],
  'Open Knowledge Networks': ['Semantic Web & Linked Data'],
  'EU Projects': ['Government & Public Sector'],
  // KGC's real tracks.
  'Deep Learning for and with Knowledge Graphs': ['GenAI & LLMs', 'Knowledge Graphs'],
  'Environmental, Social and Governance': ['Sustainability & ESG'],
  Metadata: ['Metadata Management'],
  'Natural Language Processing (NLP)': ['Natural Language Processing'],
  'Ontologies, Taxonomies, Data Modeling': ['Ontologies & Taxonomies'],
  'Semantic Layer': ['Semantic Web & Linked Data'],
  'Systems and Scale': ['Graph Databases'],
  'General Track': null,
  // The app's earlier sample labels.
  'GenAI and RAG': ['GenAI & LLMs', 'GraphRAG & AI Agents'],
  'Ontologies and Semantics': ['Ontologies & Taxonomies'],
  'Graph Analytics': ['Analytics & BI'],
  'Industry Stories': ['Business Strategy'],
  RAG: ['GraphRAG & AI Agents'],
  LLMs: ['GenAI & LLMs'],
  Ontologies: ['Ontologies & Taxonomies'],
};

/** Case, `&`/`and` and punctuation folded away, for matching only. */
export function foldInterest(label: string): string {
  return label
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const CURRENT = new Map(INTERESTS.map((i) => [foldInterest(i.label), i.label]));
const LEGACY = new Map(
  Object.entries(LEGACY_INTERESTS).map(([from, to]) => [foldInterest(from), to]),
);

/**
 * What one stored label is today: itself when it is on the list (in its
 * canonical spelling), its replacements when it is an old one, and nothing
 * when it is unknown or retired.
 */
export function migrateInterest(label: string): string[] {
  if (typeof label !== 'string') return [];
  const key = foldInterest(label);
  if (!key) return [];
  const current = CURRENT.get(key);
  if (current) return [current];
  const legacy = LEGACY.get(key);
  return legacy ? [...legacy] : [];
}

/**
 * A stored interest list in today's labels: old ones translated, duplicates
 * and unknown ones dropped, the attendee's order kept, at most
 * `MAX_INTERESTS`. Safe to run on a list that is already current.
 */
export function migrateInterests(labels: readonly string[] | undefined | null): string[] {
  const out: string[] = [];
  for (const label of labels ?? []) {
    for (const next of migrateInterest(label)) {
      if (!out.includes(next)) out.push(next);
    }
  }
  return out.slice(0, MAX_INTERESTS);
}

/** Whether a list needs rewriting to be current. */
export function interestsNeedMigration(labels: readonly string[] | undefined | null): boolean {
  const list = labels ?? [];
  const next = migrateInterests(list);
  return next.length !== list.length || next.some((l, i) => l !== list[i]);
}
