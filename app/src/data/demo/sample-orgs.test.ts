import { describe, expect, it } from 'vitest';

import { FIXTURE_SPEAKERS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';

import * as APP_AGENDA from '@/data/demo/agenda';
import * as APP_ATTENDEES from '@/data/demo/attendees';
import * as APP_COMMUNITY from '@/data/demo/community';
import * as APP_SPONSORS from '@/data/demo/sponsors';

import * as SEED from '../../../../scripts/src/lib/fixtures';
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

/**
 * Free text too (T497 gate): a post saying "find me at the Ontotext booth" or
 * an exhibitor "recruiting for the Jacobs Institute" makes the same false claim
 * as an employer field. Every string in the sample data is checked, wherever
 * it sits, except the real data named above: the KGC sponsor list (and the
 * exhibitor rows that are those sponsors), the venue's room names, and the
 * programme's tracks.
 */
const REAL_DATA_EXPORTS = new Set(['SPONSORS', 'ROOMS', 'TRACKS']);
/**
 * Mentions that are not a claim about anyone's employer: a public dataset as
 * a talk topic, a social network as a marketing channel, and a sample
 * person's invented LinkedIn link (T509).
 */
const NOT_A_CLAIM = [/^Wikidata as /, /^LinkedIn post/, /^linkedin$/, /^https:\/\/www\.linkedin\.com\/in\/sample-[a-z0-9-]+-kgc$/];
const sponsorNames = SPONSORS.map((sp) => sp.name.toLowerCase());

function strings(value: unknown, path: string, out: { where: string; text: string }[], seen = new Set<unknown>()) {
  if (typeof value === 'string') {
    out.push({ where: path, text: value });
    return;
  }
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((v, i) => strings(v, `${path}[${i}]`, out, seen));
    return;
  }
  for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out, seen);
}

function freeText(): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  const modules: [string, Record<string, unknown>][] = [
    ['seed', SEED as Record<string, unknown>],
    ['app agenda', APP_AGENDA as Record<string, unknown>],
    ['app attendees', APP_ATTENDEES as Record<string, unknown>],
    ['app sponsors', APP_SPONSORS as Record<string, unknown>],
    // The sample Community board (T503): topics and replies are free text.
    ['app community', APP_COMMUNITY as Record<string, unknown>],
  ];
  for (const [name, mod] of modules) {
    for (const [key, value] of Object.entries(mod)) {
      if (REAL_DATA_EXPORTS.has(key)) continue;
      if (key === 'EXHIBITORS') {
        strings(
          (value as { name: string }[]).filter((e) => !sponsorNames.includes(e.name.toLowerCase())),
          `${name}.${key}`,
          out,
        );
        continue;
      }
      if (typeof value === 'function') {
        if (key === 'makeSpeakers') strings((value as (n: number) => unknown)(40), `${name}.${key}()`, out);
        else if (key === 'makeSessions') strings((value as (n: number) => unknown)(40), `${name}.${key}()`, out);
        continue;
      }
      strings(value, `${name}.${key}`, out);
    }
  }
  return out;
}

describe('sample free text names no real organisation', () => {
  const texts = freeText();

  it('reads descriptions, posts, bios and the rest', () => {
    expect(texts.length).toBeGreaterThan(300);
    expect(texts.some((t) => /COMMUNITY_POSTS.*\.body$/.test(t.where))).toBe(true);
    expect(texts.some((t) => /ATTENDEE_BIOS/.test(t.where))).toBe(true);
    expect(texts.some((t) => /EXHIBITORS.*\.description$/.test(t.where))).toBe(true);
    expect(texts.some((t) => /app community\.FIXTURE_COMMUNITY_POSTS.*\.body$/.test(t.where))).toBe(true);
    expect(texts.some((t) => /app community\.FIXTURE_COMMUNITY_REPLIES.*\.body$/.test(t.where))).toBe(true);
  });

  it('has no hit outside the real data', () => {
    const hits = texts
      // A room is a place at the venue, named after its donor, not an employer.
      .filter((t) => !/\.room(Name)?$|\.building$/.test(t.where))
      .filter((t) => !NOT_A_CLAIM.some((re) => re.test(t.text)))
      .map((t) => ({ ...t, match: realMatch(t.text) }))
      .filter((t) => t.match && !sponsorNames.some((sp) => t.text.toLowerCase().includes(sp)))
      .map((t) => `${t.where}: "${t.text.slice(0, 80)}" mentions ${t.match}`);
    expect(hits).toEqual([]);
  });
});

