import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PushMessage } from '@kgc/shared';

import { apnsConfigFromEnv, createApnsClient, providerToken, type ApnsConfig } from './apns.js';
import { dedupeTargets, deliver, type PushTarget } from './send.js';
import { agendaPushBody, alreadySaid, liveActivityPayload } from './agenda.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const TOKEN_A = 'a'.repeat(64);
const TOKEN_GONE = 'b'.repeat(64);
const TOKEN_SANDBOX = 'c'.repeat(64);
const TOKEN_BAD = 'd'.repeat(64);
const TOKEN_BUSY = 'e'.repeat(64);

const ENV = {
  APNS_KEY_ID: 'ABC123DEFG',
  APNS_TEAM_ID: '2CCJX7WC3H',
  APNS_KEY: pem.replace(/\n/g, '\\n'),
  APNS_TOPIC: 'tech.knowledgegraph.kgc.preview',
  APNS_ENV: 'production',
};

describe('apnsConfigFromEnv', () => {
  it('is null, with a reason, when nothing is set', () => {
    const r = apnsConfigFromEnv({});
    expect(r.config).toBeNull();
    expect(r.why).toMatch(/no APNs key/);
  });

  it('reads an inline key and a key file', () => {
    expect(apnsConfigFromEnv(ENV).config?.topic).toBe('tech.knowledgegraph.kgc.preview');
    const dir = mkdtempSync(join(tmpdir(), 'apns-'));
    writeFileSync(join(dir, 'k.p8'), pem, { mode: 0o600 });
    const r = apnsConfigFromEnv({ ...ENV, APNS_KEY: undefined, APNS_KEY_FILE: join(dir, 'k.p8'), APNS_ENV: 'sandbox' });
    expect(r.config?.env).toBe('sandbox');
  });

  it('refuses bad values without echoing them', () => {
    for (const bad of [
      { APNS_KEY_ID: 'short' },
      { APNS_TEAM_ID: 'x' },
      { APNS_TOPIC: '' },
      { APNS_ENV: 'staging' },
      { APNS_KEY: 'not-a-key-SECRETVALUE' },
      { APNS_KEY: undefined, APNS_KEY_FILE: '/nonexistent/apns.p8' },
    ]) {
      const r = apnsConfigFromEnv({ ...ENV, ...bad });
      expect(r.config).toBeNull();
      expect(r.why).not.toContain('SECRETVALUE');
      expect(r.why).not.toContain('PRIVATE KEY');
    }
  });

  it('refuses an RSA key', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(apnsConfigFromEnv({ ...ENV, APNS_KEY: rsa }).config).toBeNull();
  });
});

describe('providerToken', () => {
  it('is an ES256 JWT Apple can verify with the public key', () => {
    const config = apnsConfigFromEnv(ENV).config!;
    const jwt = providerToken(config, 1_765_000_000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toEqual({ iss: '2CCJX7WC3H', iat: 1_765_000_000 });
    const sig = Buffer.from(s, 'base64url');
    expect(sig.length).toBe(64);
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
  });
});

/** A stand-in APNs gateway: h2c on a local port, answering by token. */
interface Seen {
  env: string;
  path: string;
  headers: http2.IncomingHttpHeaders;
  body: string;
}
const seen: Seen[] = [];
let busyOnce = true;

function gateway(env: 'production' | 'sandbox') {
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (d: string) => (body += d));
    stream.on('end', () => {
      const path = String(headers[':path']);
      seen.push({ env, path, headers, body });
      const token = path.split('/').pop();
      const reply = (status: number, reason?: string) => {
        stream.respond({ ':status': status });
        stream.end(reason ? JSON.stringify({ reason }) : undefined);
      };
      if (token === TOKEN_GONE) return reply(410, 'Unregistered');
      if (token === TOKEN_BAD) return reply(400, 'BadDeviceToken');
      if (token === TOKEN_SANDBOX) return env === 'sandbox' ? reply(200) : reply(400, 'BadDeviceToken');
      if (token === TOKEN_BUSY && busyOnce) {
        busyOnce = false;
        return reply(503, 'ServiceUnavailable');
      }
      reply(200);
    });
  });
  return server;
}

const prod = gateway('production');
const sand = gateway('sandbox');
let origins: { production: string; sandbox: string };
let config: ApnsConfig;

beforeAll(async () => {
  await new Promise<void>((r) => prod.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => sand.listen(0, '127.0.0.1', r));
  origins = {
    production: `http://127.0.0.1:${(prod.address() as AddressInfo).port}`,
    sandbox: `http://127.0.0.1:${(sand.address() as AddressInfo).port}`,
  };
  config = apnsConfigFromEnv(ENV).config!;
});

afterAll(() => {
  prod.close();
  sand.close();
});

function target(token: string, extra: Partial<PushTarget['data']> = {}) {
  const calls: { deleted: boolean; updated: Record<string, unknown> | null } = { deleted: false, updated: null };
  const ref = {
    id: token.slice(0, 8),
    delete: async () => {
      calls.deleted = true;
    },
    update: async (v: Record<string, unknown>) => {
      calls.updated = v;
    },
  };
  const t = {
    ref,
    data: { eventId: 'kgc-2027', uid: 'u', deviceId: 'device-1', platform: 'ios', service: 'apns', token, updatedAt: new Date(0), ...extra },
  } as unknown as PushTarget;
  return { t, calls };
}

const MSG: PushMessage = {
  category: 'schedule',
  title: 'Schedule change',
  body: 'Keynote is now in Hall B.',
  href: '/agenda/s1',
  collapseId: 'agenda-s1',
};

describe('createApnsClient + deliver', () => {
  it('sends an alert with the headers Apple requires', async () => {
    seen.length = 0;
    const client = createApnsClient(config, { origins });
    const r = await client.send({ token: TOKEN_A, env: 'production', pushType: 'alert', payload: { aps: { alert: 'hi' } }, collapseId: 'c1' });
    client.close();
    expect(r).toMatchObject({ status: 200, verdict: 'sent' });
    const h = seen[0].headers;
    expect(seen[0].path).toBe(`/3/device/${TOKEN_A}`);
    expect(h['apns-topic']).toBe('tech.knowledgegraph.kgc.preview');
    expect(h['apns-push-type']).toBe('alert');
    expect(h['apns-priority']).toBe('10');
    expect(h['apns-collapse-id']).toBe('c1');
    expect(String(h.authorization)).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(seen[0].body)).toEqual({ aps: { alert: 'hi' } });
  });

  it('uses the liveactivity topic and push type for an activity', async () => {
    seen.length = 0;
    const client = createApnsClient(config, { origins });
    await client.send({ token: TOKEN_A, env: 'sandbox', pushType: 'liveactivity', payload: {} });
    client.close();
    expect(seen[0].env).toBe('sandbox');
    expect(seen[0].headers['apns-topic']).toBe('tech.knowledgegraph.kgc.preview.push-type.liveactivity');
    expect(seen[0].headers['apns-push-type']).toBe('liveactivity');
  });

  it('prunes gone tokens, switches gateway once, retries a 503, counts the rest', async () => {
    seen.length = 0;
    busyOnce = true;
    const ok = target(TOKEN_A);
    const gone = target(TOKEN_GONE);
    const sandbox = target(TOKEN_SANDBOX);
    const bad = target(TOKEN_BAD);
    const busy = target(TOKEN_BUSY);
    const android = target('x'.repeat(40), { service: 'fcm', platform: 'android' });
    const client = createApnsClient(config, { origins });
    const report = await deliver(
      [ok.t, gone.t, sandbox.t, bad.t, busy.t, android.t],
      MSG,
      { apns: client, defaultEnv: 'production', retryDelayMs: 5 },
    );
    client.close();
    expect(report).toEqual({ devices: 6, sent: 3, failed: 0, pruned: 2, skipped: 1 });
    expect(gone.calls.deleted).toBe(true);
    expect(bad.calls.deleted).toBe(true);
    expect(ok.calls.deleted).toBe(false);
    expect(sandbox.calls.updated).toEqual({ apnsEnv: 'sandbox' });
    expect(sandbox.calls.deleted).toBe(false);
    const alert = JSON.parse(seen.find((s) => s.path.endsWith(TOKEN_A))!.body);
    expect(alert.aps.alert).toEqual({ title: 'Schedule change', body: 'Keynote is now in Hall B.' });
    expect(alert.body.href).toBe('/agenda/s1');
  });

  it('sends Android only through the FCM sender, and prunes what FCM calls dead', async () => {
    const a = target('f'.repeat(40) + ':x', { service: 'fcm', platform: 'android' });
    const b = target('g'.repeat(40) + ':x', { service: 'fcm', platform: 'android' });
    const report = await deliver([a.t, b.t], MSG, {
      apns: null,
      defaultEnv: 'production',
      fcm: async (tokens) => tokens.map((t) => (t.startsWith('g') ? 'messaging/registration-token-not-registered' : undefined)),
    });
    expect(report).toMatchObject({ sent: 1, pruned: 1 });
    expect(b.calls.deleted).toBe(true);
  });

  it('reports an unreachable gateway as failed and deletes nothing', async () => {
    const t = target(TOKEN_A);
    const client = createApnsClient(config, { origins: { production: 'http://127.0.0.1:1' }, timeoutMs: 500 });
    const report = await deliver([t.t], MSG, { apns: client, defaultEnv: 'production', retryDelayMs: 5 });
    client.close();
    expect(report).toMatchObject({ sent: 0, failed: 1, pruned: 0 });
    expect(t.calls.deleted).toBe(false);
  });
});

describe('dedupeTargets', () => {
  it('keeps the newest registration of a shared token', () => {
    const older = target(TOKEN_A, { uid: 'old', updatedAt: new Date(1000) });
    const newer = target(TOKEN_A, { uid: 'new', updatedAt: new Date(2000) });
    expect(dedupeTargets([older.t, newer.t]).map((t) => t.data.uid)).toEqual(['new']);
  });
});

describe('agenda helpers', () => {
  it('coalesces only a repeat inside the window', () => {
    const state = { changed: ['room'], cancelled: false, lastAt: new Date(10_000) };
    expect(alreadySaid(state, ['room'], false, 20_000)).toBe(true);
    expect(alreadySaid(state, ['room', 'time'], false, 20_000)).toBe(false);
    expect(alreadySaid(state, ['room'], true, 20_000)).toBe(false);
    expect(alreadySaid(state, ['room'], false, 10_000 + 2 * 60_000)).toBe(false);
    expect(alreadySaid(undefined, ['room'], false, 0)).toBe(false);
  });

  it('words the push like the notice', () => {
    expect(agendaPushBody({ title: 'Keynote', changed: ['room'], cancelled: false, roomName: 'Hall B' })).toBe('Keynote is now in Hall B.');
    expect(agendaPushBody({ title: 'Keynote', changed: ['room', 'time'], cancelled: false })).toBe('Keynote: the room and time changed.');
    expect(agendaPushBody({ title: 'Keynote', changed: [], cancelled: true })).toBe('Keynote has been cancelled.');
  });

  it('builds a liveactivity body the Swift ContentState decodes', () => {
    const phase = {
      kind: 'now' as const, sessionId: 's1', title: 'Keynote', room: 'Hall B', sponsor: '',
      startsAt: 100, endsAt: 200, nextTitle: '', nextRoom: '', nextStartsAt: 0,
    };
    const body = liveActivityPayload({ phase, fallback: { ...phase, kind: 'done' }, staleAt: 200 }, 150) as {
      aps: Record<string, unknown>;
    };
    expect(body.aps.event).toBe('update');
    expect(body.aps.timestamp).toBe(150);
    expect(body.aps['stale-date']).toBe(200);
    expect(Object.keys(body.aps['content-state'] as object)).toEqual(['phase', 'fallback']);
    expect(Object.keys((body.aps['content-state'] as { phase: object }).phase).sort()).toEqual(
      ['endsAt', 'kind', 'nextRoom', 'nextStartsAt', 'nextTitle', 'room', 'sessionId', 'sponsor', 'startsAt', 'title'],
    );
  });
});
