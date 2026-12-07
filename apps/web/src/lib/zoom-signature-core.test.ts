import { createHmac } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { registrationId } from '../../../../scripts/src/lib/ids';
import {
  ZOOM_SIGNATURE_LIMITS,
  meetingSdkSignature,
  zoomSignature,
  type DecodedToken,
  type SignatureDeps,
} from './zoom-signature-core';

/**
 * `POST /api/zoom/signature` (T540), against an in-memory store that does what
 * the route's Firestore calls need: `collection().doc().get()`, subcollections
 * and `runTransaction` for the real rate limiter.
 */

type Data = Record<string, unknown>;

function fakeDb(docs: Map<string, Data>) {
  const ref = (path: string): any => ({
    path,
    id: path.split('/').pop(),
    get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
    set: async (d: Data) => void docs.set(path, d),
    collection: (c: string) => col(`${path}/${c}`),
  });
  const col = (path: string) => ({ doc: (id: string) => ref(`${path}/${id}`) });
  return {
    collection: (c: string) => col(c),
    runTransaction: async (fn: (tx: any) => Promise<unknown>) =>
      fn({ get: (r: any) => r.get(), set: (r: any, d: Data) => r.set(d) }),
  } as any;
}

const SECRET = 'zoom-sdk-secret-never-in-a-response-0123456789';
const KEYS = { ZOOM_SDK_KEY: 'sdkKeyABC', ZOOM_SDK_SECRET: SECRET };

const TOKENS: Record<string, DecodedToken> = {
  all: { uid: 'u-all', email: 'All@KGC.test', registered: true, roles: ['attendee'] },
  main: { uid: 'u-main', email: 'main@kgc.test', registered: true, roles: ['attendee'] },
  nopointer: { uid: 'u-np', email: 'np@kgc.test', registered: true, roles: ['attendee'] },
  stranger: { uid: 'u-str', email: 'str@kgc.test', registered: false, roles: [] },
  org: { uid: 'u-org', email: 'org@kgc.test', registered: true, roles: ['attendee', 'organizer'] },
};

let docs: Map<string, Data>;
let env: Record<string, string | undefined>;
const NOW = new Date('2027-05-04T14:00:00Z');

function deps(): SignatureDeps {
  return {
    db: fakeDb(docs),
    verifyIdToken: async (t) => {
      const tok = TOKENS[t];
      if (!tok) throw new Error('bad token');
      return tok;
    },
    env,
    now: NOW,
  };
}

const call = (token: string | undefined, sessionId: unknown = 'zoom-gated') =>
  zoomSignature(deps(), token, { sessionId });

beforeEach(() => {
  env = { ...KEYS };
  docs = new Map<string, Data>([
    ['sessions/zoom-gated', { status: 'published', title: 'Keynote' }],
    ['sessions/zoom-open', { status: 'published', title: 'Panel' }],
    ['sessions/zoom-draft', { status: 'draft', title: 'Draft' }],
    ['sessions/yt', { status: 'published', title: 'YT' }],
    [
      'sessions/zoom-gated/watch/stream',
      { provider: 'zoom', state: 'live', watchUrl: 'https://kgc.zoom.us/j/85012345678', allowedTicketTypes: ['All Access'] },
    ],
    ['sessions/zoom-open/watch/stream', { provider: 'zoom', state: 'live', watchUrl: 'https://zoom.us/my/kgc', allowedTicketTypes: [] }],
    ['sessions/zoom-draft/watch/stream', { provider: 'zoom', state: 'live', watchUrl: 'https://zoom.us/j/123456789', allowedTicketTypes: [] }],
    ['sessions/yt/watch/stream', { provider: 'youtube', state: 'live', watchUrl: 'https://www.youtube.com/watch?v=W2R83qKWSfo', allowedTicketTypes: [] }],
    [
      'sessionZoom/zoom-gated',
      { meetingNumber: '85012345678', kind: 'meeting', passcode: 'a1B2c3', joinUrl: 'https://kgc.zoom.us/j/85012345678?pwd=Tok.1' },
    ],
    ['registrations/reg_all', { email: 'all@kgc.test', status: 'active', ticketType: 'All Access' }],
    ['registrations/reg_main', { email: 'main@kgc.test', status: 'active', ticketType: 'Main Conference' }],
    [`registrations/${registrationId('np@kgc.test')}`, { email: 'np@kgc.test', status: 'active', ticketType: 'Main Conference', extraNames: ['All Access'] }],
    ['users/u-all', { registrationId: 'reg_all', name: 'Ada Lovelace' }],
    ['users/u-main', { registrationId: 'reg_main' }],
    ['users/u-np', {}],
  ]);
});

describe('who gets a signature', () => {
  it('an entitled attendee gets the signature, the passcode and their profile name', async () => {
    const r = await call('all');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      sdkKey: 'sdkKeyABC',
      meetingNumber: '85012345678',
      passcode: 'a1B2c3',
      displayName: 'Ada Lovelace',
      joinUrl: 'https://kgc.zoom.us/j/85012345678?pwd=Tok.1',
    });
    expect(typeof r.body.signature).toBe('string');
  });

  it('the wrong ticket is refused and told nothing about the meeting', async () => {
    const r = await call('main');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toMatch(/85012345678|a1B2c3|pwd/);
  });

  it('a ticket holder with no profile pointer is found by their address, extras included', async () => {
    expect((await call('nopointer')).status).toBe(200);
  });

  it('an account without the registered claim is refused', async () => {
    expect((await call('stranger')).status).toBe(403);
  });

  it('an organizer gets in whatever the ticket list says', async () => {
    expect((await call('org')).status).toBe(200);
  });

  it('no token is 401 and a bad token is 401', async () => {
    expect((await call(undefined)).status).toBe(401);
    expect((await call('forged')).status).toBe(401);
  });

  it('a draft session is 404 for an attendee', async () => {
    expect((await call('all', 'zoom-draft')).status).toBe(404);
  });

  it('a session on YouTube is not signed', async () => {
    expect((await call('all', 'yt')).status).toBe(409);
  });

  it('a finished stream is not signed', async () => {
    docs.set('sessions/zoom-gated/watch/stream', { ...docs.get('sessions/zoom-gated/watch/stream'), state: 'ended' });
    expect((await call('all')).status).toBe(409);
  });

  it('a closed app refuses attendees', async () => {
    docs.set('settings/appAccess', { values: { closesAtMs: NOW.getTime() - 1 } });
    expect((await call('all')).status).toBe(403);
  });

  it('a bad session id is 400', async () => {
    expect((await call('all', '../orders')).status).toBe(400);
    expect((await call('all', 42)).status).toBe(400);
  });

  it('a link with no meeting number sends the app to Zoom instead', async () => {
    const r = await call('all', 'zoom-open');
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('no-meeting-number');
    expect(r.body.joinUrl).toBe('https://zoom.us/my/kgc');
  });
});

describe('without Zoom keys', () => {
  it('answers 503 with the join link, so the app can open Zoom', async () => {
    env = {};
    const r = await call('all');
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ error: 'not-configured', joinUrl: 'https://kgc.zoom.us/j/85012345678?pwd=Tok.1' });
    expect(r.body.signature).toBeUndefined();
  });

  it('still checks the ticket first', async () => {
    env = { ZOOM_SDK_KEY: 'k' };
    expect((await call('main')).status).toBe(403);
  });
});

describe('the rate limit', () => {
  it(`allows ${ZOOM_SIGNATURE_LIMITS.hour} an hour per account, then 429`, async () => {
    for (let i = 0; i < ZOOM_SIGNATURE_LIMITS.hour; i++) expect((await call('all')).status).toBe(200);
    expect((await call('all')).status).toBe(429);
    // Another attendee behind the same venue address is unaffected.
    expect((await call('nopointer')).status).toBe(200);
  });

  it('writes nothing for a caller with no valid token', async () => {
    const before = docs.size;
    await call('forged');
    expect(docs.size).toBe(before);
  });
});

describe('the secret', () => {
  it('appears in no response body', async () => {
    const bodies = await Promise.all(['all', 'main', 'stranger', 'org', 'forged'].map((t) => call(t)));
    env = {};
    bodies.push(await call('all'));
    for (const r of bodies) expect(JSON.stringify(r.body)).not.toContain(SECRET);
  });

  it('signs the documented JWT with it', () => {
    const { token, expiresAt } = meetingSdkSignature({
      sdkKey: 'k', sdkSecret: SECRET, meetingNumber: '123456789', nowMs: NOW.getTime(),
    });
    const [h, p, s] = token.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT' });
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
    expect(payload).toMatchObject({ appKey: 'k', mn: '123456789', role: 0 });
    expect(payload.exp - payload.iat).toBeGreaterThanOrEqual(1800);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(48 * 3600);
    expect(payload.tokenExp).toBe(payload.exp);
    expect(expiresAt).toBe(payload.exp * 1000);
    expect(s).toBe(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url'));
  });
});
