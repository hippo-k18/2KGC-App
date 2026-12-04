import { Timestamp } from 'firebase/firestore';

import { EVENT_ID, TIME_ZONE, type SessionDoc, type SessionFormat, type SpeakerDoc, type TrackDoc, type WithId } from '@kgc/shared';

/**
 * The sample KGC 2027 programme: three days, six tracks, six rooms.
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

export const FIXTURE_DAYS = ['2027-05-04', '2027-05-05', '2027-05-06'] as const;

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
  // Day 1, Tuesday 4 May
  ['demo-s-101', 0, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Registration and breakfast', ['networking']],
  ['demo-s-102', 0, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-kg'], ['demo-sp-01'], 'Opening keynote: the graph is the product', ['strategy', 'knowledge graphs']],
  ['demo-s-103', 0, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-rag'], ['demo-sp-02'], 'GraphRAG in production: what broke and what held', ['RAG', 'LLMs', 'knowledge graphs']],
  ['demo-s-104', 0, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-03'], 'Ontologies people will actually reuse', ['ontologies', 'semantics']],
  ['demo-s-105', 0, '10:00', '11:30', 'demo-room-studio', 'workshop', ['demo-track-eng'], ['demo-sp-04', 'demo-sp-21'], 'Workshop: loading a property graph from 300 sources', ['data engineering', 'ETL']],
  ['demo-s-106', 0, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-analytics'], ['demo-sp-05'], 'Graph neural networks for fraud rings', ['GNN', 'fraud', 'graph analytics']],
  ['demo-s-107', 0, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-industry'], ['demo-sp-06'], 'From data lake to clinical knowledge graph in 18 months', ['healthcare', 'knowledge graphs']],
  ['demo-s-108', 0, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch in the Expo Hall', ['networking']],
  ['demo-s-109', 0, '13:00', '13:45', 'demo-room-main', 'panel', ['demo-track-rag', 'demo-track-kg'], ['demo-sp-13', 'demo-sp-24', 'demo-sp-02'], 'Panel: do language models need knowledge graphs?', ['LLMs', 'RAG', 'knowledge graphs']],
  ['demo-s-110', 0, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-20'], 'SHACL at scale: validating a billion triples overnight', ['SHACL', 'RDF', 'ontologies']],
  ['demo-s-111', 0, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-industry'], ['demo-sp-10'], 'Connecting 90 years of news with a graph', ['media', 'entity linking']],
  ['demo-s-112', 0, '15:00', '15:45', 'demo-room-library', 'talk', ['demo-track-eng'], ['demo-sp-11'], 'Lineage and risk data in one model', ['finance', 'data lineage']],
  ['demo-s-113', 0, '16:00', '16:45', 'demo-room-main', 'keynote', ['demo-track-analytics'], ['demo-sp-15'], 'Query engines are converging, and that is good news', ['query engines', 'graph databases']],
  ['demo-s-114', 0, '17:30', '19:30', 'demo-room-expo', 'social', [], [], 'Welcome reception', ['networking']],

  // Day 2, Wednesday 5 May
  ['demo-s-201', 1, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Breakfast and coffee', ['networking']],
  ['demo-s-202', 1, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-rag'], ['demo-sp-24'], 'Measuring when structure helps a model', ['LLMs', 'evaluation', 'RAG']],
  ['demo-s-203', 1, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-07'], 'Contracts as graphs: clauses, parties and obligations', ['legal', 'knowledge graphs', 'NLP']],
  ['demo-s-204', 1, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-14'], 'An ontology for drug discovery, five years in', ['life sciences', 'ontologies']],
  ['demo-s-205', 1, '10:00', '12:00', 'demo-room-studio', 'workshop', ['demo-track-rag'], ['demo-sp-17', 'demo-sp-19'], 'Workshop: build a GraphRAG app in two hours', ['RAG', 'embeddings', 'LLMs']],
  ['demo-s-206', 1, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-analytics'], ['demo-sp-22'], 'Finding the bottleneck in a global supply graph', ['supply chain', 'graph analytics']],
  ['demo-s-207', 1, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-industry'], ['demo-sp-18'], 'Open city data as a knowledge graph', ['public sector', 'open data']],
  ['demo-s-208', 1, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch and poster session', ['networking', 'posters']],
  ['demo-s-209', 1, '13:00', '13:45', 'demo-room-main', 'talk', ['demo-track-kg'], ['demo-sp-12', 'demo-sp-23'], 'Designing search over connected data', ['search', 'UX']],
  ['demo-s-210', 1, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-onto'], ['demo-sp-08'], 'Provenance you can query', ['provenance', 'RDF']],
  ['demo-s-211', 1, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-eng'], ['demo-sp-09'], 'Ports, ships and containers as one live graph', ['streaming', 'logistics']],
  ['demo-s-212', 1, '15:00', '15:45', 'demo-room-library', 'panel', ['demo-track-industry'], ['demo-sp-16', 'demo-sp-06', 'demo-sp-11'], 'Panel: governing a graph everyone wants to read', ['governance', 'access control']],
  ['demo-s-213', 1, '16:00', '16:45', 'demo-room-main', 'talk', ['demo-track-analytics'], ['demo-sp-05', 'demo-sp-15'], 'Entity resolution with graph embeddings', ['entity resolution', 'embeddings', 'GNN']],
  ['demo-s-214', 1, '18:00', '20:00', 'demo-room-expo', 'social', [], [], 'Graph community meetup', ['networking']],

  // Day 3, Thursday 6 May
  ['demo-s-301', 2, '08:00', '09:00', 'demo-room-expo', 'social', [], [], 'Breakfast and coffee', ['networking']],
  ['demo-s-302', 2, '09:00', '09:45', 'demo-room-main', 'keynote', ['demo-track-onto'], ['demo-sp-08'], 'Semantics is a team sport', ['semantics', 'ontologies']],
  ['demo-s-303', 2, '10:00', '10:45', 'demo-room-bryant', 'talk', ['demo-track-rag'], ['demo-sp-13'], 'Structured context for long documents', ['LLMs', 'RAG']],
  ['demo-s-304', 2, '10:00', '10:45', 'demo-room-sixth', 'talk', ['demo-track-eng'], ['demo-sp-21'], 'Most data problems are naming problems', ['data modeling', 'data engineering']],
  ['demo-s-305', 2, '10:00', '11:30', 'demo-room-studio', 'workshop', ['demo-track-onto'], ['demo-sp-03', 'demo-sp-20'], 'Workshop: modelling your first domain ontology', ['ontologies', 'OWL', 'SHACL']],
  ['demo-s-306', 2, '11:00', '11:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-11'], 'A knowledge graph for regulatory reporting', ['finance', 'knowledge graphs']],
  ['demo-s-307', 2, '11:00', '11:45', 'demo-room-library', 'talk', ['demo-track-analytics'], ['demo-sp-22', 'demo-sp-09'], 'Graph algorithms on a budget', ['graph analytics', 'algorithms']],
  ['demo-s-308', 2, '12:00', '13:00', 'demo-room-expo', 'social', [], [], 'Lunch in the Expo Hall', ['networking']],
  ['demo-s-309', 2, '13:00', '13:45', 'demo-room-main', 'talk', ['demo-track-industry'], ['demo-sp-14'], 'What a drug discovery graph taught us about trust', ['life sciences', 'trust']],
  ['demo-s-310', 2, '14:00', '14:45', 'demo-room-sixth', 'talk', ['demo-track-rag'], ['demo-sp-17'], 'Graph-aware embeddings for retrieval', ['embeddings', 'RAG']],
  ['demo-s-311', 2, '14:00', '14:45', 'demo-room-bryant', 'talk', ['demo-track-kg'], ['demo-sp-10', 'demo-sp-12'], 'Two teams, one graph: a merger story', ['knowledge graphs', 'data integration']],
  ['demo-s-312', 2, '15:00', '15:45', 'demo-room-main', 'keynote', ['demo-track-kg'], ['demo-sp-01', 'demo-sp-24'], 'Closing keynote: what we build next', ['strategy']],
  ['demo-s-313', 2, '16:00', '17:00', 'demo-room-expo', 'social', [], [], 'Farewell drinks', ['networking']],
];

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
    } as WithId<SessionDoc>;
  },
);

export const FIXTURE_SPEAKERS: WithId<SpeakerDoc>[] = SPEAKER_ROWS.map(
  ([id, name, title, company, bio]) => ({
    id,
    eventId: EVENT_ID,
    createdAt: STAMP,
    updatedAt: STAMP,
    name,
    title,
    company,
    bio,
    sessionIds: FIXTURE_SESSIONS.filter((s) => s.speakerIds.includes(id)).map((s) => s.id),
    unlisted: false,
  }),
);
