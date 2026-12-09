import { describe, expect, it } from 'vitest';
import { badgeFontSizes } from '../components/badge-card';
import {
  HANDLE_TTL_MS,
  MAX_PIN_FAILURES,
  MAX_RESULTS,
  PIN_LOCK_MS,
  badgeBand,
  badgeSize,
  decodeKioskCookie,
  displayName,
  emailMatches,
  encodeKioskCookie,
  firstName,
  hashPin,
  isKioskPath,
  judgePin,
  KIOSK_PATH,
  nameMatches,
  newKioskKey,
  openHandle,
  openSession,
  pinMatches,
  redirectOrigin,
  sealHandle,
  sealSession,
  searchPeople,
  stationBars,
  validPin,
  type SearchablePerson,
} from './kiosk-core';

const SECRET = 'kiosk-core-test-secret-0123456789';

const person = (over: Partial<SearchablePerson> & { name: string }): SearchablePerson => ({
  registrationId: `reg_${over.name.toLowerCase().replace(/\W/g, '')}`,
  email: `${over.name.split(' ')[0].toLowerCase()}@example.com`,
  status: 'active',
  ...over,
});

describe('what the kiosk shows about a person', () => {
  it('is a first name and a last initial, never the surname', () => {
    expect(displayName('Ada Nakamura')).toBe('Ada N.');
    expect(displayName('  Zoë  van der Berg ')).toBe('Zoë B.');
    expect(displayName('Cher')).toBe('Cher');
    expect(firstName('Ada Nakamura')).toBe('Ada');
  });

  it('takes the initial from the last word with a letter, whole code points, never half an emoji', () => {
    expect(displayName("Zoë O'Brien 🎉")).toBe('Zoë O.');
    expect(displayName('Xavi 🎉')).toBe('Xavi');
    expect(displayName('Ana 𝒮mith')).toBe('Ana 𝒮.');
    expect(displayName('Li 李')).toBe('Li 李.');
    expect(displayName('Ada (Ñandú)')).toBe('Ada Ñ.');
    for (const n of ["Zoë O'Brien 🎉", 'Xavi 🎉', 'Bo 🎉🎉']) {
      expect(displayName(n)).not.toMatch(/[\uD800-\uDFFF]/);
    }
  });

  it('a search row carries no email, no ticket type and no registration id', () => {
    const r = searchPeople([person({ name: 'Ada Nakamura', company: 'Graphwise' })], 'ada');
    expect(r.kind).toBe('found');
    if (r.kind !== 'found') return;
    expect(Object.keys(r.matches[0]).sort()).toEqual(['company', 'display', 'registrationId']);
    expect(JSON.stringify(r)).not.toContain('example.com');
    expect(r.matches[0].display).toBe('Ada N.');
  });
});

describe('name search', () => {
  const people = [
    person({ name: 'Ada Nakamura', company: 'Graphwise' }),
    person({ name: 'Adam Smith' }),
    person({ name: 'Bram Hartmann', status: 'cancelled' }),
    person({ name: 'Demo Account', demo: true }),
    person({ name: 'Zoë O\'Brien' }),
  ];

  it('needs three letters', () => {
    expect(searchPeople(people, 'ad').kind).toBe('short');
    expect(searchPeople(people, ' a d ').kind).toBe('short');
  });

  it('matches the start of a name word, not the middle', () => {
    expect(nameMatches('Ada Nakamura', 'nak')).toBe(true);
    expect(nameMatches('Ada Nakamura', 'kam')).toBe(false);
    expect(nameMatches('Ada Nakamura', 'ada nak')).toBe(true);
    expect(nameMatches('Zoë O\'Brien', 'zoe')).toBe(true);
    expect(nameMatches('Zoë O\'Brien', 'brien')).toBe(true);
  });

  it('leaves out cancelled tickets and the demo account', () => {
    expect(searchPeople(people, 'bram').kind).toBe('none');
    expect(searchPeople(people, 'demo').kind).toBe('none');
  });

  it('shows no names at all when too many match, so a short prefix harvests nothing', () => {
    const many = Array.from({ length: MAX_RESULTS + 1 }, (_, i) => person({ name: `Sam Person${i}`, email: `s${i}@x.com` }));
    expect(searchPeople(many, 'sam')).toEqual({ kind: 'many' });
    expect(searchPeople(many.slice(0, MAX_RESULTS), 'sam').kind).toBe('found');
  });

  it('an email query matches the whole address only, never a prefix', () => {
    const p = [person({ name: 'Ada Nakamura', email: 'ada@graphwise.example', altEmails: ['a.n@alias.example'] })];
    expect(searchPeople(p, 'ada@graphwise.example').kind).toBe('found');
    expect(searchPeople(p, 'A.N@ALIAS.EXAMPLE').kind).toBe('found');
    expect(searchPeople(p, 'ada@graphwise.exampl').kind).toBe('none');
    expect(searchPeople(p, 'ada@graph.example').kind).toBe('none');
  });
});

describe('the second factor: the email address on the ticket', () => {
  const p = { email: 'Ada@Graphwise.example', altEmails: ['assistant@graphwise.example'] };
  it('accepts the address or an alternate, in any case, with spaces around', () => {
    expect(emailMatches(p, ' ada@graphwise.EXAMPLE ')).toBe(true);
    expect(emailMatches(p, 'assistant@graphwise.example')).toBe(true);
  });
  it('refuses the domain alone, a near miss, and nothing', () => {
    expect(emailMatches(p, 'graphwise.example')).toBe(false);
    expect(emailMatches(p, '@graphwise.example')).toBe(false);
    expect(emailMatches(p, 'ada@graphwise.exampl')).toBe(false);
    expect(emailMatches(p, '')).toBe(false);
  });
});

describe('search handles', () => {
  const now = 1_800_000_000_000;
  it('round-trip on the kiosk that made them', () => {
    const h = sealHandle(SECRET, 'reg_abc', 'st1', now);
    expect(openHandle(SECRET, h, 'st1', now + 1000)).toBe('reg_abc');
  });
  it('do not contain the registration id', () => {
    const h = sealHandle(SECRET, 'reg_abcdef0123456789', 'st1', now);
    expect(h).not.toContain('reg_');
    expect(Buffer.from(h, 'base64url').toString('latin1')).not.toContain('reg_abcdef');
  });
  it('are refused on another kiosk, after ten minutes, tampered, or under another secret', () => {
    const h = sealHandle(SECRET, 'reg_abc', 'st1', now);
    expect(openHandle(SECRET, h, 'st2', now)).toBeNull();
    expect(openHandle(SECRET, h, 'st1', now + HANDLE_TTL_MS + 1)).toBeNull();
    const raw = Buffer.from(h, 'base64url');
    raw[raw.length - 1] ^= 1;
    expect(openHandle(SECRET, raw.toString('base64url'), 'st1', now)).toBeNull();
    expect(openHandle('another-secret-0123456789abcdef', h, 'st1', now)).toBeNull();
    expect(openHandle(SECRET, 'garbage', 'st1', now)).toBeNull();
  });
});

describe('the exit PIN', () => {
  it('is 4 to 8 digits', () => {
    expect(validPin('1234')).toBe(true);
    expect(validPin('12345678')).toBe(true);
    expect(validPin('123')).toBe(false);
    expect(validPin('123456789')).toBe(false);
    expect(validPin('12a4')).toBe(false);
  });
  it('is stored salted and checked against the hash', () => {
    const a = hashPin('2468');
    const b = hashPin('2468');
    expect(a.hash).not.toBe(b.hash);
    expect(a.hash).not.toContain('2468');
    expect(pinMatches('2468', a.hash, a.salt)).toBe(true);
    expect(pinMatches('2469', a.hash, a.salt)).toBe(false);
  });
  it(`locks for 15 minutes after ${MAX_PIN_FAILURES} wrong tries, and refuses even the right PIN while locked`, () => {
    let state = { pinFailures: 0, lockedUntil: null as number | null };
    const t = 1_000_000;
    for (let i = 1; i < MAX_PIN_FAILURES; i++) {
      const v = judgePin(state, false, t);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.left).toBe(MAX_PIN_FAILURES - i);
      state = v.next!;
    }
    const last = judgePin(state, false, t);
    expect(last.ok).toBe(false);
    if (!last.ok) expect(last.locked).toBe(true);
    state = last.next!;
    expect(state.lockedUntil).toBe(t + PIN_LOCK_MS);
    const right = judgePin(state, true, t + PIN_LOCK_MS - 1);
    expect(right.ok).toBe(false);
    expect(judgePin(state, true, t + PIN_LOCK_MS + 1).ok).toBe(true);
  });
  it('a right PIN clears the count', () => {
    const v = judgePin({ pinFailures: 3, lockedUntil: null }, true, 0);
    expect(v).toEqual({ ok: true, next: { pinFailures: 0, lockedUntil: null } });
  });
});

describe('the kiosk cookie', () => {
  it('round-trips and refuses a forged or edited one', () => {
    const k = newKioskKey();
    const c = encodeKioskCookie(SECRET, { stationId: 'st1', key: k });
    expect(decodeKioskCookie(SECRET, c)).toEqual({ stationId: 'st1', key: k });
    const [payload, mac] = c.split('.');
    const other = Buffer.from(JSON.stringify({ stationId: 'st2', key: k })).toString('base64url');
    expect(decodeKioskCookie(SECRET, `${other}.${mac}`)).toBeNull();
    expect(decodeKioskCookie('another-secret-0123456789abcdef', c)).toBeNull();
    expect(decodeKioskCookie(SECRET, payload)).toBeNull();
    expect(decodeKioskCookie(SECRET, undefined)).toBeNull();
  });
  it('never carries a session, even when asked to (T538)', () => {
    const c = encodeKioskCookie(SECRET, { stationId: 'st1', key: newKioskKey(), session: 'sess.mac' } as never);
    expect(Buffer.from(c.split('.')[0], 'base64url').toString()).not.toContain('sess');
  });
  it('the held session opens only with the cookie key, the kiosk and the secret it was sealed under', () => {
    const k = newKioskKey();
    const sealed = sealSession(SECRET, k, 'st1', 'payload.mac');
    expect(sealed).not.toContain('payload');
    expect(openSession(SECRET, k, 'st1', sealed)).toBe('payload.mac');
    expect(openSession(SECRET, newKioskKey(), 'st1', sealed)).toBeNull();
    expect(openSession(SECRET, k, 'st2', sealed)).toBeNull();
    expect(openSession('another-secret-0123456789abcdef', k, 'st1', sealed)).toBeNull();
    expect(openSession(SECRET, k, 'st1', undefined)).toBeNull();
  });
  it('locks every path but the kiosk itself', () => {
    expect(isKioskPath(KIOSK_PATH)).toBe(true);
    expect(isKioskPath('/attendees/check-in-and-checkout/kiosk-check-in')).toBe(false);
    expect(isKioskPath(`${KIOSK_PATH}-evil`)).toBe(false);
    expect(isKioskPath('/login')).toBe(false);
  });
});

describe('where a kiosk redirect points (T542)', () => {
  const DASH = 'https://dashboard.knowledgegraph.tech';
  it('names the public dashboard behind the proxy, never the localhost Next is bound to', () => {
    expect(redirectOrigin({ host: 'dashboard.knowledgegraph.tech' }, DASH)).toBe(DASH);
    expect(redirectOrigin({ host: '127.0.0.1:3100', forwardedHost: 'dashboard.knowledgegraph.tech' }, DASH)).toBe(DASH);
    expect(redirectOrigin({ host: 'localhost:3100', forwardedHost: 'localhost:9, dashboard.knowledgegraph.tech', forwardedProto: 'https' }, DASH)).toBe(DASH);
  });
  it('never follows a header to another host', () => {
    expect(redirectOrigin({ host: 'evil.example' }, DASH)).toBe(DASH);
    expect(redirectOrigin({ host: 'dashboard.knowledgegraph.tech', forwardedHost: 'evil.example' }, DASH)).toBe(DASH);
    expect(redirectOrigin({ host: 'localhost:3100', forwardedHost: 'evil.example' }, DASH)).toBe(DASH);
    expect(redirectOrigin({ host: 'dashboard.knowledgegraph.tech', forwardedHost: 'localhost:3100' }, DASH)).toBe('http://localhost:3100');
  });
  it('stays on loopback only for a request that really came to loopback, as in development', () => {
    expect(redirectOrigin({ host: 'localhost:3535' }, DASH)).toBe('http://localhost:3535');
    expect(redirectOrigin({ host: '127.0.0.1:3100' }, undefined)).toBe('http://127.0.0.1:3100');
    // Next itself copies Host into X-Forwarded-Host when no proxy set it.
    expect(redirectOrigin({ host: 'localhost:3535', forwardedHost: 'localhost:3535' }, DASH)).toBe('http://localhost:3535');
  });
  it('uses the configured origin, or the default when that is missing or broken', () => {
    expect(redirectOrigin({ host: 'staging.example' }, 'https://staging.example/')).toBe('https://staging.example');
    expect(redirectOrigin({ host: 'x' }, undefined)).toBe(DASH);
    expect(redirectOrigin({ host: 'x' }, 'not a url')).toBe(DASH);
  });
});

describe('the badge', () => {
  it('takes only the two sizes', () => {
    expect(badgeSize('a6')).toBe('a6');
    expect(badgeSize('4x3')).toBe('4x3');
    expect(badgeSize('letter')).toBe('4x3');
  });
  it('bands by category first, then by ticket type in a colour fixed per type', () => {
    expect(badgeBand('Main Conference', { name: 'Speaker', band: '#123456', text: '#FFFFFF' })).toEqual({
      label: 'Speaker',
      band: '#123456',
      text: '#FFFFFF',
    });
    const a = badgeBand('Main Conference', undefined);
    expect(a?.label).toBe('Main Conference');
    expect(badgeBand('main conference', undefined)?.band).toBe(a?.band);
    expect(badgeBand(undefined, undefined)).toBeNull();
  });
});

describe('badge text that fits', () => {
  it('keeps the usual sizes for usual text', () => {
    expect(badgeFontSizes({ name: 'Rosa Dahl', title: 'Architect', company: 'Larkspur' }, '4x3')).toEqual({ name: 30, title: 14, company: 16 });
    expect(badgeFontSizes({ name: 'Rosa Dahl' }, 'a6').name).toBe(40);
  });
  it('shrinks long text, down to a floor and no further', () => {
    const long = {
      name: 'María Fernanda Rodríguez-Castellanos de la Vega',
      title: 'Senior Principal Knowledge Graph and Semantic Interoperability Architect',
      company: 'International Consortium for Linked Open Biomedical Data Standards',
    };
    const small = badgeFontSizes(long, '4x3');
    expect(small.name).toBeLessThan(30);
    expect(small.name).toBeGreaterThanOrEqual(16);
    expect(small.title).toBeGreaterThanOrEqual(10);
    expect(small.company).toBeLessThan(16);
    expect(badgeFontSizes({ name: 'X'.repeat(500) }, 'a6').name).toBe(20);
  });
});

describe('check-ins by station', () => {
  it('names kiosks as kiosks, and the desk list as the desk list', () => {
    const bars = stationBars([
      { stationId: 'kiosk_a', stationLabel: 'Kiosk 1' },
      { stationId: 'kiosk_a', stationLabel: 'Kiosk 1' },
      { stationId: 'dev_x', stationLabel: 'Front desk' },
      { stationId: 'dashboard', stationLabel: 'dashboard' },
    ]);
    expect(bars).toEqual([
      { label: 'Kiosk 1 (kiosk)', count: 2, pct: 100 },
      { label: 'Desk list', count: 1, pct: 50 },
      { label: 'Front desk', count: 1, pct: 50 },
    ]);
  });
});
