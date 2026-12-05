import { describe, expect, it } from 'vitest';

import { FIXTURE_SPEAKERS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';

import {
  CONTACTS,
  EXHIBITORS,
  makeSpeakers,
  ORGS,
  SPONSORS,
} from '../../../../scripts/src/lib/fixtures';

/**
 * Sample people work at invented organisations (T496 addendum). A sample
 * attendee shown at Elsevier or JPMorgan Chase reads as a claim about a real
 * person there. The seed once used twenty real employers and three real-sounding
 * exhibitors; this keeps them out of the app fixtures and the seed alike.
 *
 * The seed's SPONSORS are the real KGC sponsor list, which is real data, not
 * sample data, so they are the one allowed exception (checked below so a
 * sample person cannot borrow a sponsor's name either). Room names such as
 * "Bloomberg 165" are the real Cornell Tech venue and are not organisations.
 */
const REAL = [
  // The seed's old employer list.
  'Cornell Tech', 'Cornell', 'Elsevier', 'Springer', 'AstraZeneca', 'Roche', 'Bloomberg',
  'New York Times', 'Wikimedia', 'EMBL', 'JPMorgan', 'Chase', 'Siemens', 'Airbnb', 'Stanford',
  'TU Delft', 'Delft', 'Ordnance Survey', 'BBC', 'Mayo Clinic', 'European Commission',
  'Library of Congress', 'Uber',
  // Old sample exhibitors.
  'Ontotext', 'Provenance.io',
  // Other obvious real organisations.
  'Google', 'Alphabet', 'Microsoft', 'Amazon', 'AWS', 'Apple', 'Meta', 'Facebook', 'IBM', 'Oracle',
  'Netflix', 'Spotify', 'LinkedIn', 'Tesla', 'Nvidia', 'Intel', 'Salesforce', 'SAP', 'Deloitte',
  'Accenture', 'McKinsey', 'Goldman Sachs', 'Morgan Stanley', 'Citi', 'HSBC', 'Barclays',
  'Pfizer', 'Novartis', 'Merck', 'AbbVie', 'Johnson & Johnson', 'GSK', 'Bayer', 'Thomson Reuters',
  'Reuters', 'Wolters Kluwer', 'Wikipedia', 'Wikidata', 'NASA', 'NIH', 'MIT', 'Harvard', 'Oxford',
  'Cambridge', 'Yale', 'Princeton', 'Columbia', 'Berkeley', 'Neo4j', 'Stardog', 'TigerGraph',
  'Databricks', 'Snowflake', 'OpenAI', 'Anthropic', 'DeepMind',
];

function realMatch(org: string): string | undefined {
  const lower = org.toLowerCase();
  return REAL.find((r) => new RegExp(`(^|[^a-z])${r.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(lower));
}

const sampleOrgs: { where: string; org: string }[] = [
  ...FIXTURE_ATTENDEES.map((a) => ({ where: `app attendee ${a.id}`, org: a.company ?? '' })),
  ...FIXTURE_SPEAKERS.map((s) => ({ where: `app speaker ${s.id}`, org: s.company ?? '' })),
  ...FIXTURE_SPONSORS.map((s) => ({ where: `app sponsor ${s.id}`, org: s.name })),
  ...FIXTURE_EXHIBITORS.map((e) => ({ where: `app exhibitor ${e.id}`, org: e.name })),
  ...ORGS.map((o) => ({ where: 'seed employer', org: o })),
  ...makeSpeakers(40).map((s) => ({ where: `seed speaker ${s.name}`, org: s.company })),
  ...EXHIBITORS.filter((e) => !SPONSORS.some((s) => s.name === e.name)).map((e) => ({
    where: 'seed exhibitor',
    org: e.name,
  })),
  ...CONTACTS.flatMap((c) => (c.company ? [{ where: `seed contact ${c.email}`, org: c.company }] : [])),
].filter((x) => x.org);

describe('sample organisations are invented', () => {
  it('covers every source of sample organisations', () => {
    expect(sampleOrgs.length).toBeGreaterThan(80);
  });

  it('names no obvious real organisation', () => {
    const hits = sampleOrgs
      .map((x) => ({ ...x, match: realMatch(x.org) }))
      .filter((x) => x.match)
      .map((x) => `${x.where}: "${x.org}" looks like ${x.match}`);
    expect(hits).toEqual([]);
  });

  it('gives no sample person a real KGC sponsor as employer', () => {
    const sponsorNames = new Set(SPONSORS.map((s) => s.name.toLowerCase()));
    const people = sampleOrgs.filter((x) => /attendee|speaker|employer/.test(x.where));
    expect(people.filter((x) => sponsorNames.has(x.org.toLowerCase()))).toEqual([]);
  });

  it('catches the old employers (the denylist works)', () => {
    expect(realMatch('Elsevier')).toBe('Elsevier');
    expect(realMatch('JPMorgan Chase')).toBeDefined();
    expect(realMatch('TU Delft')).toBeDefined();
    expect(realMatch('Coppervale Bank')).toBeUndefined();
  });
});
