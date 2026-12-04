import { Timestamp } from 'firebase/firestore';

import { EVENT_ID, type DirectoryDoc, type WithId } from '@kgc/shared';

/**
 * Sample attendees for the directory and for "People you might want to meet".
 *
 * Every name and company is invented. Interests use the sample track names,
 * because the profile editor offers track names as interests. `savedSessions`
 * lives beside the directory rows rather than on them: a real directory entry
 * never carries anyone's saved sessions, and the fixture must not pretend it
 * does. Suggestions read it only for fixture people.
 */

const STAMP = Timestamp.fromMillis(Date.UTC(2026, 11, 1));

const KG = 'Knowledge Graphs';
const RAG = 'GenAI and RAG';
const ONTO = 'Ontologies and Semantics';
const ENG = 'Data Engineering';
const GA = 'Graph Analytics';
const IND = 'Industry Stories';

/** [uid, name, title, company, interests, saved session ids] */
const ROWS: [string, string, string, string, string[], string[]][] = [
  ['demo-u-01', 'Adaeze Nwosu', 'Data Scientist', 'Fernway Mutual', [KG, RAG, GA], ['demo-s-103', 'demo-s-106', 'demo-s-202']],
  ['demo-u-02', 'Bastian Holmqvist', 'Knowledge Engineer', 'Halcyon Bio', [ONTO, KG], ['demo-s-104', 'demo-s-204', 'demo-s-305']],
  ['demo-u-03', 'Carmen Iturbide', 'Head of Data', 'Pinecrest Media', [KG, IND], ['demo-s-111', 'demo-s-311']],
  ['demo-u-04', 'Dmitri Volkonsky', 'Software Engineer', 'Quillmesh', [RAG, ENG], ['demo-s-103', 'demo-s-205', 'demo-s-310']],
  ['demo-u-05', 'Esme Halloran', 'Product Manager', 'Meridian Loop', [KG, RAG], ['demo-s-209', 'demo-s-109']],
  ['demo-u-06', 'Farid Benali', 'Data Engineer', 'Kestrelworks', [ENG, GA], ['demo-s-105', 'demo-s-211', 'demo-s-304']],
  ['demo-u-07', 'Gwendolyn Achebe', 'Ontologist', 'Orchard Semantics', [ONTO], ['demo-s-110', 'demo-s-210', 'demo-s-302']],
  ['demo-u-08', 'Hiroshi Tanabe', 'ML Researcher', 'Tessellate Labs', [GA, RAG], ['demo-s-106', 'demo-s-213']],
  ['demo-u-09', 'Ilse Brandvold', 'Enterprise Architect', 'Graphwell Systems', [KG, ENG, IND], ['demo-s-112', 'demo-s-306']],
  ['demo-u-10', 'Jonah Whitcombe', 'Graduate Student', 'Hollowell University', [ONTO, RAG], ['demo-s-210', 'demo-s-303']],
  ['demo-u-11', 'Keziah Mensah', 'Analytics Manager', 'Saltmarsh Logistics', [GA, IND], ['demo-s-206', 'demo-s-307']],
  ['demo-u-12', 'Leopold Szabo', 'Staff Engineer', 'Lattice & Lark', [KG, GA, ENG], ['demo-s-113', 'demo-s-213']],
  ['demo-u-13', 'Marguerite Okafor', 'Clinical Informatician', 'Copperleaf Health', [IND, ONTO], ['demo-s-107', 'demo-s-204']],
  ['demo-u-14', 'Nikhil Varadarajan', 'AI Engineer', 'Vellumcraft AI', [RAG, KG], ['demo-s-203', 'demo-s-205', 'demo-s-109']],
  ['demo-u-15', 'Odette Lavoisier', 'Librarian', 'Northbank Civic Data', [ONTO, IND], ['demo-s-207', 'demo-s-210']],
  ['demo-u-16', 'Pascal Ndiaye', 'Solutions Architect', 'Lattice & Lark', [KG, ENG], ['demo-s-102', 'demo-s-304']],
  ['demo-u-17', 'Quinta Rosales', 'Data Governance Lead', 'Fernway Mutual', [IND, KG], ['demo-s-212']],
  ['demo-u-18', 'Rasmus Eklund', 'Founder', 'Tidewater Graph Press', [KG, ONTO], ['demo-s-302', 'demo-s-102']],
  ['demo-u-19', 'Sakura Ishikawa', 'Search Engineer', 'Meridian Loop', [RAG, GA], ['demo-s-209', 'demo-s-310']],
  ['demo-u-20', 'Tomasz Wierzbicki', 'Platform Engineer', 'Kestrelworks', [ENG], ['demo-s-105', 'demo-s-304']],
  ['demo-u-21', 'Ulrike Baumgartner', 'Research Lead', 'Brightquarry Institute', [RAG, ONTO], ['demo-s-202', 'demo-s-303']],
  ['demo-u-22', 'Valentina Ospina', 'Consultant', 'Ostinato Query', [KG, GA], ['demo-s-113', 'demo-s-307']],
  ['demo-u-23', 'Wendell Abernathy', 'CIO', 'Saltmarsh Logistics', [IND, ENG], ['demo-s-211']],
  ['demo-u-24', 'Ximena Carvajal', 'Data Steward', 'Copperleaf Health', [ONTO, IND, KG], ['demo-s-107', 'demo-s-212']],
  ['demo-u-25', 'Yannick Morel', 'Engineering Manager', 'Quillmesh', [RAG, ENG, KG], ['demo-s-103', 'demo-s-205']],
  ['demo-u-26', 'Zofia Kaminska', 'Graph Analyst', 'Tessellate Labs', [GA], ['demo-s-106', 'demo-s-307']],
];

export const FIXTURE_ATTENDEES: WithId<DirectoryDoc>[] = ROWS.map(
  ([uid, name, title, company, interests]) => ({
    id: uid,
    uid,
    eventId: EVENT_ID,
    name,
    title,
    company,
    interests,
    updatedAt: STAMP,
  }),
);

/** Saved sessions of the sample attendees, by uid. Used for ranking only. */
export const FIXTURE_ATTENDEE_SAVED: Record<string, string[]> = Object.fromEntries(
  ROWS.map(([uid, , , , , saved]) => [uid, saved]),
);
