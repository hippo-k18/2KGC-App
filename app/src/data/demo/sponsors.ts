import { Timestamp } from 'firebase/firestore';

import { EVENT_ID, type ExhibitorListingDoc, type SponsorDoc, type WithId } from '@kgc/shared';

/**
 * Sample sponsors and exhibitors, shown only when the real collections are
 * empty. Every company is invented, and every logo is an abstract mark drawn by
 * `app/scripts/make-demo-logos.py` (see `logos.ts`). Booth numbers match booths
 * on the sample floor plan in `venue.ts`.
 *
 * Two sponsors have no booth (T523), so the sample list shows the Exhibitor
 * tag on some sponsors and not others, the way a real one will.
 */

const STAMP = Timestamp.fromMillis(Date.UTC(2026, 11, 1));

/** [id, name, tier, booth ('' for none), description, offers] */
const SPONSOR_ROWS: [string, string, string, string, string, string[]][] = [
  ['demo-spn-quillmesh', 'Quillmesh', 'platinum', '1', 'Retrieval infrastructure that keeps a knowledge graph behind every answer your assistant gives.', ['Live GraphRAG demo every hour', 'Free trial codes at the booth']],
  ['demo-spn-lattice', 'Lattice & Lark', 'platinum', '2', 'A graph database built for mixed property graph and RDF workloads.', ['Query tuning clinic, Wednesday 2 PM', 'Stickers and t-shirts']],
  ['demo-spn-orchard', 'Orchard Semantics', 'gold', '5', 'Ontology modelling and SHACL validation tools for large teams.', ['Bring your ontology for a 10 minute review']],
  ['demo-spn-tessellate', 'Tessellate Labs', 'gold', '6', 'Graph machine learning for fraud, risk and entity resolution.', ['Fraud ring puzzle with a prize each day']],
  ['demo-spn-kestrel', 'Kestrelworks', 'gold', '7', 'Pipelines that load and keep large graphs current from hundreds of sources.', []],
  ['demo-spn-vellum', 'Vellumcraft AI', 'silver', '10', 'Turns contracts and policies into a queryable graph of clauses and parties.', ['Upload a sample contract and see its graph']],
  ['demo-spn-meridian', 'Meridian Loop', 'silver', '', 'Search and discovery over connected product data.', []],
  ['demo-spn-graphwell', 'Graphwell Systems', 'silver', '12', 'Data lineage and risk models for financial services.', ['Lineage health check for your data platform']],
  ['demo-spn-halcyon', 'Halcyon Bio', 'bronze', '15', 'Knowledge graphs for drug discovery and clinical research.', []],
  ['demo-spn-saltmarsh', 'Saltmarsh Logistics', 'bronze', '16', 'Live supply chain graphs for ports and carriers.', []],
  ['demo-spn-brightquarry', 'Brightquarry Institute', 'bronze', '', 'An independent research lab studying structured context for language models.', []],
];

/** Extra links on a sponsor's card. Invented addresses on a reserved domain. */
const LINKS: Record<string, { label: string; url: string }[]> = {
  'demo-spn-quillmesh': [
    { label: 'Documentation', url: 'https://docs.example.com/quillmesh' },
    { label: 'Careers', url: 'https://example.com/quillmesh/careers' },
  ],
};

export const FIXTURE_SPONSORS: WithId<SponsorDoc>[] = SPONSOR_ROWS.map(
  ([id, name, tier, booth, description, offers]) => ({
    id,
    eventId: EVENT_ID,
    createdAt: STAMP,
    updatedAt: STAMP,
    name,
    tier,
    ...(booth ? { boothLocation: booth } : {}),
    exhibitor: Boolean(booth),
    description,
    offers,
    ...(LINKS[id] ? { links: LINKS[id] } : {}),
  }),
);

/** Exhibitors that are not sponsors. [id, name, booth, description] */
const EXHIBITOR_ROWS: [string, string, string, string][] = [
  ['demo-exh-fernway', 'Fernway Mutual Labs', '3', 'The innovation team of an insurer that runs on a graph. Hiring.'],
  ['demo-exh-pinecrest', 'Pinecrest Media Archive', '4', 'Ninety years of news, linked by people, places and events.'],
  ['demo-exh-northbank', 'Northbank Civic Data', '8', 'Open city data as linked data, for planners and residents.'],
  ['demo-exh-copperleaf', 'Copperleaf Health', '9', 'A clinical knowledge graph for a network of hospitals.'],
  ['demo-exh-hollowell', 'Hollowell University iSchool', '13', 'Graduate programmes in semantic technologies.'],
  ['demo-exh-tidewater', 'Tidewater Graph Press', '14', 'Books and courses on graph data. Signed copies at the booth.'],
  ['demo-exh-ostinato', 'Ostinato Query', '18', 'A query language playground you can try in the browser.'],
];

export const FIXTURE_EXHIBITORS: WithId<ExhibitorListingDoc>[] = EXHIBITOR_ROWS.map(
  ([id, name, booth, description]) => ({
    id,
    eventId: EVENT_ID,
    createdAt: STAMP,
    updatedAt: STAMP,
    exhibitorId: id,
    name,
    boothNumber: booth,
    description,
  }),
);
