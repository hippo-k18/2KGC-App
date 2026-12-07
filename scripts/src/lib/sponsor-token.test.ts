import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mintExhibitorToken } from './exhibitor-token.js';
import { mintSpeakerToken } from './speaker-token.js';
import { SPONSOR_TOKEN_TTL_MS, mintSponsorToken, readSponsorToken } from './sponsor-token.js';

/**
 * The link a sponsor's marketing team holds instead of an account (T523).
 *
 * Written as the forgeries somebody would try, for the reason
 * `exhibitor-token.test.ts` gives: a token that verifies when it should not is
 * silent everywhere, and here it would let one company edit another's draft.
 */

const SECRET = 'test-sponsor-secret-not-a-real-one';

const saved: Record<string, string | undefined> = {};
const setEnv = (k: string, v: string | undefined) => {
  if (!(k in saved)) saved[k] = process.env[k];
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
};

beforeEach(() => {
  setEnv('WEB_SPONSOR_SECRET', SECRET);
  setEnv('WEB_ORDER_SECRET', undefined);
  setEnv('WEB_EXHIBITOR_SECRET', undefined);
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const bodyOf = (token: string) => token.slice(0, token.lastIndexOf('.'));
const sigOf = (token: string) => token.slice(token.lastIndexOf('.') + 1);
const signedWith = (key: string, payload: unknown) => {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
};

describe('mintSponsorToken / readSponsorToken', () => {
  it('round-trips the invite it was minted for', () => {
    const read = readSponsorToken(mintSponsorToken('inv-acme'));
    expect(read?.t).toBe('spn');
    expect(read?.iid).toBe('inv-acme');
  });

  it('carries the invite id and issue time and nothing about the company', () => {
    const decoded = JSON.parse(
      Buffer.from(bodyOf(mintSponsorToken('inv-acme')), 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(decoded).sort()).toEqual(['iat', 'iid', 't']);
  });

  it('keeps the issue time it was given, so linksValidFrom can be compared', () => {
    const now = Date.now();
    expect(readSponsorToken(mintSponsorToken('inv-acme', now - 5000), now)?.iat).toBe(now - 5000);
  });

  it('refuses a body whose invite id was swapped for another', () => {
    const token = mintSponsorToken('inv-acme');
    const forged = `${b64url(JSON.stringify({ t: 'spn', iid: 'inv-globex', iat: Date.now() }))}.${sigOf(token)}`;
    expect(readSponsorToken(forged)).toBeNull();
  });

  it('refuses a body whose issue time was moved forward', () => {
    const token = mintSponsorToken('inv-acme', 1_000);
    const forged = `${b64url(JSON.stringify({ t: 'spn', iid: 'inv-acme', iat: Date.now() }))}.${sigOf(token)}`;
    expect(readSponsorToken(forged)).toBeNull();
  });

  it('refuses a signature with one character changed', () => {
    const token = mintSponsorToken('inv-acme');
    const sig = sigOf(token);
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect(readSponsorToken(`${bodyOf(token)}.${flipped}`)).toBeNull();
    expect(readSponsorToken(`${bodyOf(token)}.${sig.slice(0, -2)}`)).toBeNull();
  });

  it('refuses a token signed with a different key', () => {
    const forged = signedWith('some-other-secret-entirely', { t: 'spn', iid: 'inv-acme', iat: Date.now() });
    expect(readSponsorToken(forged)).toBeNull();
  });

  it('refuses an exhibitor or speaker token replayed under a shared secret', () => {
    setEnv('WEB_SPONSOR_SECRET', undefined);
    setEnv('WEB_ORDER_SECRET', SECRET);
    expect(readSponsorToken(mintExhibitorToken('inv-acme'))).toBeNull();
    expect(readSponsorToken(mintSpeakerToken('inv-acme'))).toBeNull();
  });

  it('refuses a correctly signed body of the wrong family', () => {
    for (const t of ['exh', 'spk', 'SPN', undefined]) {
      expect(readSponsorToken(signedWith(SECRET, { t, iid: 'inv-acme', iat: Date.now() }))).toBeNull();
    }
  });

  it('refuses a correctly signed body whose invite id is not a plain document id', () => {
    for (const iid of ['../sponsors/acme', 'inv/acme', 'inv acme', '', 'a'.repeat(129), 42, null]) {
      expect(readSponsorToken(signedWith(SECRET, { t: 'spn', iid, iat: Date.now() }))).toBeNull();
    }
  });

  it('refuses a correctly signed body without a usable issue time', () => {
    for (const iat of ['1700000000000', null, undefined, Number.NaN]) {
      expect(readSponsorToken(signedWith(SECRET, { t: 'spn', iid: 'inv-acme', iat }))).toBeNull();
    }
  });

  it('refuses malformed input rather than throwing', () => {
    for (const bad of ['', '.', 'nodot', 'a.b', `${b64url('{')}.x`, `.${sigOf(mintSponsorToken('x'))}`, 'x'.repeat(1001)]) {
      expect(readSponsorToken(bad)).toBeNull();
    }
    expect(readSponsorToken(undefined as unknown as string)).toBeNull();
    // Valid signature over a body that is not JSON.
    const body = b64url('not json');
    expect(readSponsorToken(`${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`)).toBeNull();
  });

  it('expires after its own age, whatever the invite says', () => {
    const iat = Date.parse('2027-01-01T00:00:00Z');
    const token = mintSponsorToken('inv-acme', iat);
    expect(readSponsorToken(token, iat + SPONSOR_TOKEN_TTL_MS - 1000)?.iid).toBe('inv-acme');
    expect(readSponsorToken(token, iat + SPONSOR_TOKEN_TTL_MS + 1000)).toBeNull();
  });

  it('falls back to WEB_ORDER_SECRET, and throws when neither is set', () => {
    setEnv('WEB_SPONSOR_SECRET', undefined);
    setEnv('WEB_ORDER_SECRET', SECRET);
    expect(readSponsorToken(mintSponsorToken('inv-acme'))?.iid).toBe('inv-acme');

    setEnv('WEB_ORDER_SECRET', undefined);
    expect(() => mintSponsorToken('inv-acme')).toThrow(/WEB_SPONSOR_SECRET/);
  });

  it('refuses a token minted under WEB_ORDER_SECRET once a sponsor secret is set', () => {
    setEnv('WEB_SPONSOR_SECRET', undefined);
    setEnv('WEB_ORDER_SECRET', 'the-order-secret-0123456789');
    const token = mintSponsorToken('inv-acme');
    setEnv('WEB_SPONSOR_SECRET', SECRET);
    expect(readSponsorToken(token)).toBeNull();
  });
});
