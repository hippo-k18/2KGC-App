import { Timestamp } from 'firebase/firestore';

import { EVENT_BASICS_FALLBACK, EVENT_ID, TIME_ZONE, type SessionDoc, type SessionFormat, type SpeakerDoc, type TrackDoc, type WithId } from '@kgc/shared';

import { sampleSocial } from './social';

/**
 * The sample KGC 2027 programme: five days, six tracks, six rooms.
 *
 * Shown only when the real `sessions` collection is empty (see
 * `lib/data/fixture-fallback-core.ts`). Every person, company and talk here is
 * invented. Room ids match places on the sample floor plan in `venue.ts`, so
 * "Find room on map" works for every fixture session.
 */

const STAMP = Timestamp.fromMillis(Date.UTC(2026, 11, 1));

/** New York is on EDT (UTC-4) for the whole of May. */
const EDT_OFFSET_HOURS = 4;

function instant(local: string): Timestamp {
  const [date, time] = local.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return Timestamp.fromMillis(Date.UTC(y, m - 1, d, h + EDT_OFFSET_HOURS, min));
}

/** Every day from `start` to `end`, both `YYYY-MM-DD`, inclusive. */
function daysBetween(start: string, end: string): string[] {
  const [y, m, d] = start.split('-').map(Number);
  const out: string[] = [];
  for (let t = Date.UTC(y, m - 1, d); out.length < 31; t += 86_400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    out.push(key);
    if (key >= end) break;
  }
  return out;
}

/**
 * Monday 3 to Friday 7 May 2027, KGC 2027's real dates: workshops open the
 * week (Monday and Tuesday) and the main conference closes it.
 *
 * Read from `EVENT_BASICS_FALLBACK`, the same dates the login screen and Home
 * print, so the sample programme and the event's dates cannot drift apart.
 */
export const FIXTURE_DAYS: readonly string[] = daysBetween(
  EVENT_BASICS_FALLBACK.startDate,
  EVENT_BASICS_FALLBACK.endDate,
);

export interface FixtureRoom {
  id: string;
  name: string;
  floor: string;
  capacity: number;
}

export const FIXTURE_ROOMS: FixtureRoom[] = [
  { id: 'demo-room-main', name: 'Main Stage', floor: 'Level 1', capacity: 600 },
  { id: 'demo-room-bryant', name: 'Bryant Room', floor: 'Level 1', capacity: 180 },
  { id: 'demo-room-sixth', name: 'Sixth Avenue Room', floor: 'Level 1', capacity: 140 },
  { id: 'demo-room-library', name: 'Library Room', floor: 'Level 1', capacity: 90 },
  { id: 'demo-room-studio', name: 'Workshop Studio', floor: 'Level 1', capacity: 60 },
  { id: 'demo-room-expo', name: 'Expo Hall', floor: 'Level 1', capacity: 800 },
];

const ROOM = Object.fromEntries(FIXTURE_ROOMS.map((r) => [r.id, r])) as Record<string, FixtureRoom>;

export const FIXTURE_TRACKS: WithId<TrackDoc>[] = [
  ['demo-track-kg', 'Knowledge Graphs', '#2453C9'],
  ['demo-track-rag', 'GenAI and RAG', '#7C3AED'],
  ['demo-track-onto', 'Ontologies and Semantics', '#0F7B3F'],
  ['demo-track-eng', 'Data Engineering', '#C2410C'],
  ['demo-track-analytics', 'Graph Analytics', '#0E7490'],
  ['demo-track-industry', 'Industry Stories', '#B91C1C'],
].map(([id, name, color]) => ({
  id,
  name,
  color,
  eventId: EVENT_ID,
  createdAt: STAMP,
  updatedAt: STAMP,
}));

const TRACK = Object.fromEntries(FIXTURE_TRACKS.map((t) => [t.id, t])) as Record<string, WithId<TrackDoc>>;

/** [id, name, title, company, bio] */
const SPEAKER_ROWS: [string, string, string, string, string][] = [
  ['demo-sp-01', 'Imogen Valdés', 'Chief Data Officer', 'Fernway Mutual', 'Runs a graph of every policy, claim and customer at a mid-sized insurer.'],
  ['demo-sp-02', 'Tobias Okonkwo', 'Principal Engineer', 'Quillmesh', 'Builds retrieval pipelines that put a knowledge graph behind every answer.'],
  ['demo-sp-03', 'Priya Ramaswamy', 'Ontologist', 'Orchard Semantics', 'Has modelled supply chains, clinical trials and one very large library.'],
  ['demo-sp-04', 'Mateo Lindqvist', 'Staff Data Engineer', 'Kestrelworks', 'Keeps a 4 billion edge graph fed from 300 source systems.'],
  ['demo-sp-05', 'Hana Moriyama', 'Research Scientist', 'Tessellate Labs', 'Works on graph neural networks for fraud and entity resolution.'],
  ['demo-sp-06', 'Delphine Achterberg', 'VP Platform', 'Copperleaf Health', 'Led the move from a data lake to a clinical knowledge graph.'],
  ['demo-sp-07', 'Kwame Asante-Boateng', 'Founder', 'Vellumcraft AI', 'Started a company that turns contracts into queryable graphs.'],
  ['demo-sp-08', 'Rosalind Prewitt', 'Professor of Information Science', 'Hollowell University', 'Teaches semantic web and writes about provenance.'],
  ['demo-sp-09', 'Anselm Kowalczyk', 'Graph Architect', 'Saltmarsh Logistics', 'Maps ports, ships and containers as one live graph.'],
  ['demo-sp-10', 'Zainab Haddad', 'Head of AI', 'Pinecrest Media', 'Uses knowledge graphs to tag and connect a 90-year news archive.'],
  ['demo-sp-11', 'Lorenzo Barrientos', 'Solutions Lead', 'Graphwell Systems', 'Helps banks put lineage and risk data in one model.'],
  ['demo-sp-12', 'Freya Castellanos', 'Data Product Manager', 'Meridian Loop', 'Ships graph-backed search to two million users.'],
  ['demo-sp-13', 'Oluwaseun Adeyemi', 'Senior Researcher', 'Brightquarry Institute', 'Studies how language models use structured context.'],
  ['demo-sp-14', 'Greta Thorvaldsen', 'Knowledge Engineer', 'Halcyon Bio', 'Builds the ontology behind a drug discovery platform.'],
  ['demo-sp-15', 'Ravi Subramanian', 'Distinguished Engineer', 'Lattice & Lark', 'Designs query engines for property graphs and RDF.'],
  ['demo-sp-16', 'Camille Dufresne', 'Director of Data Governance', 'Fernway Mutual', 'Writes the rules for who can see which part of the graph.'],
  ['demo-sp-17', 'Yusuf Demirci', 'ML Engineer', 'Quillmesh', 'Trains embedding models on graph structure.'],
  ['demo-sp-18', 'Ingrid Mbeki-Larsen', 'Chief Architect', 'Northbank Civic Data', 'Connects open city data for planners and residents.'],
  ['demo-sp-19', 'Elias Fairweather', 'Developer Advocate', 'Tessellate Labs', 'Writes tutorials people actually finish.'],
  ['demo-sp-20', 'Soo-ah Park', 'Principal Scientist', 'Orchard Semantics', 'Works on SHACL validation at scale.'],
  ['demo-sp-21', 'Benedikt Aurelius', 'CTO', 'Kestrelworks', 'Thinks most data problems are naming problems.'],
  ['demo-sp-22', 'Marisol Etxeberria', 'Analytics Lead', 'Saltmarsh Logistics', 'Finds the bottleneck before the ship does.'],
  ['demo-sp-23', 'Theo Vanterpool', 'Product Designer', 'Meridian Loop', 'Designs interfaces for exploring connected data.'],
  ['demo-sp-24', 'Ayesha Qureshi', 'Head of Research', 'Vellumcraft AI', 'Measures when a graph makes a model more accurate, and when it does not.'],
];

/** [id, day index, start, end, roomId, format, trackIds, speakerIds, title, tags] */
type Row = [string, number, string, string, string, SessionFormat, string[], string[], string, string[]];

const SESSION_ROWS: Row[] = [
  // Monday 3 May: workshops and tutorials
  ['demo-s-001', 0, '08:30', '09:30', 'demo-room-expo', 'social', [], [], 'Workshop day registration and coffee', ['networking']],
  ['demo-s-002', 0, '09:30', '12:30', 'demo-room-studio', 'workshop', ['demo-track-kg'], ['demo-sp-15', 'demo-sp-19'], 'Tutorial: property graphs and RDF side by side', ['knowledge graphs', 'RDF', 'Cypher']],
  ['demo-s-003', 0, '09:30', '12:30', 'demo-room-bryant', 'workshop', ['demo-track-onto'], ['demo-sp-14'], 'Tutorial: SHACL for people who have never written it', ['ontologies', 'SHACL']],
  ['demo-s-004', 0, '13:30', '16:30', 'demo-room-studio', 'workshop', ['demo-track-rag'], ['demo-sp-13', 'demo-sp-17'], 'Workshop: evaluating a GraphRAG pipeline', ['RAG', 'evaluation', 'LLMs']],
  ['demo-s-005', 0, '13:30', '16:30', 'demo-room-sixth', 'workshop', ['demo-track-analytics'], ['demo-sp-05'], 'Workshop: graph algorithms on a laptop', ['graph analytics', 'algorithms']],
  // Tuesday 4 May
  ['demo-s-101', 1, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Registration and breakfast', ['networking']],
  ['demo-s-102', 1, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-kg'], ['demo-sp-01'], 'Opening keynote: the graph is the product', ['strategy', 'knowledge graphs']],
  ['demo-s-103', 1, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-rag'], ['demo-sp-02'], 'GraphRAG in production: what broke and what held', ['RAG', 'LLMs', 'knowledge graphs']],
  ['demo-s-104', 1, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-03'], 'Ontologies people will actually reuse', ['ontologies', 'semantics']],
  ['demo-s-105', 1, '10:00', '11:30', 'demo-room-studio', 'workshop', ['demo-track-eng'], ['demo-sp-04', 'demo-sp-21'], 'Workshop: loading a property graph from 300 sources', ['data engineering', 'ETL']],
  ['demo-s-106', 1, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-analytics'], ['demo-sp-05'], 'Graph neural networks for fraud rings', ['GNN', 'fraud', 'graph analytics']],
  ['demo-s-107', 1, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-industry'], ['demo-sp-06'], 'From data lake to clinical knowledge graph in 18 months', ['healthcare', 'knowledge graphs']],
  ['demo-s-108', 1, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch in the Expo Hall', ['networking']],
  ['demo-s-109', 1, '13:00', '13:45', 'demo-room-main', 'panel', ['demo-track-rag', 'demo-track-kg'], ['demo-sp-13', 'demo-sp-24', 'demo-sp-02'], 'Panel: do language models need knowledge graphs?', ['LLMs', 'RAG', 'knowledge graphs']],
  ['demo-s-110', 1, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-20'], 'SHACL at scale: validating a billion triples overnight', ['SHACL', 'RDF', 'ontologies']],
  ['demo-s-111', 1, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-industry'], ['demo-sp-10'], 'Connecting 90 years of news with a graph', ['media', 'entity linking']],
  ['demo-s-112', 1, '15:00', '15:45', 'demo-room-library', 'talk', ['demo-track-eng'], ['demo-sp-11'], 'Lineage and risk data in one model', ['finance', 'data lineage']],
  ['demo-s-113', 1, '16:00', '16:45', 'demo-room-main', 'keynote', ['demo-track-analytics'], ['demo-sp-15'], 'Query engines are converging, and that is good news', ['query engines', 'graph databases']],
  ['demo-s-114', 1, '17:30', '19:30', 'demo-room-expo', 'social', [], [], 'Welcome reception', ['networking']],

  // Wednesday 5 May
  ['demo-s-201', 2, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Breakfast and coffee', ['networking']],
  ['demo-s-202', 2, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-rag'], ['demo-sp-24'], 'Measuring when structure helps a model', ['LLMs', 'evaluation', 'RAG']],
  ['demo-s-203', 2, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-07'], 'Contracts as graphs: clauses, parties and obligations', ['legal', 'knowledge graphs', 'NLP']],
  ['demo-s-204', 2, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-14'], 'An ontology for drug discovery, five years in', ['life sciences', 'ontologies']],
  ['demo-s-205', 2, '10:00', '12:00', 'demo-room-studio', 'workshop', ['demo-track-rag'], ['demo-sp-17', 'demo-sp-19'], 'Workshop: build a GraphRAG app in two hours', ['RAG', 'embeddings', 'LLMs']],
  ['demo-s-206', 2, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-analytics'], ['demo-sp-22'], 'Finding the bottleneck in a global supply graph', ['supply chain', 'graph analytics']],
  ['demo-s-207', 2, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-industry'], ['demo-sp-18'], 'Open city data as a knowledge graph', ['public sector', 'open data']],
  ['demo-s-208', 2, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch and poster session', ['networking', 'posters']],
  ['demo-s-209', 2, '13:00', '13:45', 'demo-room-main', 'talk', ['demo-track-kg'], ['demo-sp-12', 'demo-sp-23'], 'Designing search over connected data', ['search', 'UX']],
  ['demo-s-210', 2, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-08'], 'Provenance you can query', ['provenance', 'RDF']],
  ['demo-s-211', 2, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-eng'], ['demo-sp-09'], 'Ports, ships and containers as one live graph', ['streaming', 'logistics']],
  ['demo-s-212', 2, '15:00', '15:45', 'demo-room-library', 'panel', ['demo-track-industry'], ['demo-sp-16', 'demo-sp-06', 'demo-sp-11'], 'Panel: governing a graph everyone wants to read', ['governance', 'access control']],
  ['demo-s-213', 2, '16:00', '16:45', 'demo-room-main', 'talk', ['demo-track-analytics'], ['demo-sp-05', 'demo-sp-15'], 'Entity resolution with graph embeddings', ['entity resolution', 'embeddings', 'GNN']],
  ['demo-s-214', 2, '18:00', '20:00', 'demo-room-expo', 'social', [], [], 'Graph community meetup', ['networking']],

  // Thursday 6 May
  ['demo-s-301', 3, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Breakfast and coffee', ['networking']],
  ['demo-s-302', 3, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-onto'], ['demo-sp-08'], 'Semantics is a team sport', ['semantics', 'ontologies']],
  ['demo-s-303', 3, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-rag'], ['demo-sp-13'], 'Structured context for long documents', ['LLMs', 'RAG']],
  ['demo-s-304', 3, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-eng'], ['demo-sp-21'], 'Most data problems are naming problems', ['data modeling', 'data engineering']],
  ['demo-s-305', 3, '10:00', '11:30', 'demo-room-studio', 'workshop', ['demo-track-onto'], ['demo-sp-03', 'demo-sp-20'], 'Workshop: modelling your first domain ontology', ['ontologies', 'OWL', 'SHACL']],
  ['demo-s-306', 3, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-11'], 'A knowledge graph for regulatory reporting', ['finance', 'knowledge graphs']],
  ['demo-s-307', 3, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-analytics'], ['demo-sp-22', 'demo-sp-09'], 'Graph algorithms on a budget', ['graph analytics', 'algorithms']],
  ['demo-s-308', 3, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch in the Expo Hall', ['networking']],
  ['demo-s-309', 3, '13:00', '13:45', 'demo-room-main', 'talk', ['demo-track-industry'], ['demo-sp-14'], 'What a drug discovery graph taught us about trust', ['life sciences', 'trust']],
  ['demo-s-310', 3, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-rag'], ['demo-sp-17'], 'Graph-aware embeddings for retrieval', ['embeddings', 'RAG']],
  ['demo-s-311', 3, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-10', 'demo-sp-12'], 'Two teams, one graph: a merger story', ['knowledge graphs', 'data integration']],
  // Friday 7 May
  ['demo-s-401', 4, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-industry'], ['demo-sp-06'], 'Keynote: a clinical knowledge graph, five years in', ['healthcare', 'strategy']],
  ['demo-s-402', 4, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-eng'], ['demo-sp-11'], 'Lineage you can query: risk data at a bank', ['lineage', 'finance']],
  ['demo-s-403', 4, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-rag'], ['demo-sp-24'], 'When the graph helps the model, and when it does not', ['RAG', 'evaluation']],
  ['demo-s-404', 4, '11:00', '12:00', 'demo-room-library', 'panel', ['demo-track-onto'], ['demo-sp-08', 'demo-sp-20', 'demo-sp-03'], 'Panel: provenance, trust and who owns the model', ['provenance', 'governance']],
  ['demo-s-312', 4, '15:00', '15:45', 'demo-room-main', 'keynote', ['demo-track-kg'], ['demo-sp-01', 'demo-sp-24'], 'Closing keynote: what we build next', ['strategy']],
  ['demo-s-313', 4, '16:00', '17:00', 'demo-room-expo', 'social', [], [], 'Farewell drinks', ['networking']],
];

/**
 * Sponsored sessions (T523): the agenda, the session screen and Watch show
 * "Sponsored by" with the sample sponsor's logo. Each talk is given by one of
 * the sponsor's own sample speakers.
 */
const SPONSORED: Record<string, string> = {
  'demo-s-103': 'demo-spn-quillmesh',
  'demo-s-203': 'demo-spn-vellum',
};

const SPEAKER_NAME = Object.fromEntries(SPEAKER_ROWS.map(([id, name]) => [id, name]));

const DESCRIPTIONS: Partial<Record<SessionFormat, string>> = {
  keynote: 'A keynote for the whole conference.',
  talk: 'A 45 minute talk with time for questions at the end.',
  panel: 'Three practitioners compare notes, then take questions from the room.',
  workshop: 'Hands-on. Bring a laptop with a recent browser.',
  social: 'Food, coffee and time to meet people.',
};

export const FIXTURE_SESSIONS: WithId<SessionDoc>[] = SESSION_ROWS.map(
  ([id, dayIndex, start, end, roomId, format, trackIds, speakerIds, title, tags]) => {
    const day = FIXTURE_DAYS[dayIndex];
    const startsAtLocal = `${day}T${start}`;
    const endsAtLocal = `${day}T${end}`;
    const primary = trackIds[0] ? TRACK[trackIds[0]] : undefined;
    return {
      id,
      eventId: EVENT_ID,
      createdAt: STAMP,
      updatedAt: STAMP,
      title,
      description: DESCRIPTIONS[format],
      timeZone: TIME_ZONE,
      startsAtLocal,
      endsAtLocal,
      startsAt: instant(startsAtLocal),
      endsAt: instant(endsAtLocal),
      day,
      roomId,
      roomName: ROOM[roomId]?.name,
      trackIds,
      primaryTrackName: primary?.name,
      primaryTrackColor: primary?.color,
      format,
      speakerIds,
      speakerNames: speakerIds.map((s) => SPEAKER_NAME[s]).filter(Boolean),
      tags,
      status: 'published',
      sequence: 0,
      stableGuid: `${id}@sample.kgc`,
      qaEnabled: false,
      pollsEnabled: false,
      ...(SPONSORED[id] ? { sponsorId: SPONSORED[id] } : {}),
    } as WithId<SessionDoc>;
  },
);

export const FIXTURE_SPEAKERS: WithId<SpeakerDoc>[] = SPEAKER_ROWS.map(
  ([id, name, title, company, bio], i) => ({
    id,
    eventId: EVENT_ID,
    createdAt: STAMP,
    updatedAt: STAMP,
    name,
    title,
    company,
    bio,
    social: sampleSocial(name, i),
    sessionIds: FIXTURE_SESSIONS.filter((s) => s.speakerIds.includes(id)).map((s) => s.id),
    unlisted: false,
  }),
);
