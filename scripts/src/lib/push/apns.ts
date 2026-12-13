import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http2 from 'node:http2';

import { apnsVerdict, type ApnsEnv, type DeliveryVerdict } from '@kgc/shared';

/**
 * Apple Push Notification service, spoken directly (T562): HTTP/2 to
 * api.push.apple.com with a token-based (.p8) provider key. No Expo push
 * service and no Firebase in the path, so there is no third-party account to
 * hold and nothing else that can read the notification text.
 *
 * Configured by environment, on whichever server sends (the dashboard for
 * announcements and agenda changes, www for direct messages):
 *
 *   APNS_KEY_ID    the 10-character key id from developer.apple.com
 *   APNS_TEAM_ID   2CCJX7WC3H
 *   APNS_KEY_FILE  /etc/kgc/apns.p8 (mode 600), or APNS_KEY with the PEM itself
 *   APNS_TOPIC     the bundle id, tech.knowledgegraph.kgc.preview
 *   APNS_ENV       sandbox | production: the gateway for a token that does not
 *                  say which it came from. TestFlight and App Store builds get
 *                  production tokens.
 *
 * With any of the first four missing, `apnsConfigFromEnv` returns null and the
 * senders log what they would have sent and send nothing, so all of this can
 * be deployed before the key exists.
 *
 * The key is read, parsed and kept in memory. It is never logged: errors name
 * the variable, not its value.
 */

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  /** The parsed .p8 (PKCS#8 EC P-256 private key). */
  key: KeyObject;
  topic: string;
  env: ApnsEnv;
}

export const APNS_ORIGINS: Record<ApnsEnv, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

type Env = Record<string, string | undefined>;

/** The config, or null with the reason (never containing a secret). */
export function apnsConfigFromEnv(env: Env = process.env): { config: ApnsConfig | null; why: string } {
  const keyId = (env.APNS_KEY_ID ?? '').trim();
  const teamId = (env.APNS_TEAM_ID ?? '').trim();
  const topic = (env.APNS_TOPIC ?? '').trim();
  const mode = (env.APNS_ENV ?? 'production').trim();
  const file = (env.APNS_KEY_FILE ?? '').trim();
  const inline = (env.APNS_KEY ?? '').trim();

  if (!keyId && !file && !inline) return { config: null, why: 'no APNs key is configured (APNS_KEY_ID unset)' };
  if (!/^[A-Z0-9]{10}$/.test(keyId)) return { config: null, why: 'APNS_KEY_ID is not a 10-character key id' };
  if (!/^[A-Z0-9]{10}$/.test(teamId)) return { config: null, why: 'APNS_TEAM_ID is not a 10-character team id' };
  if (!topic) return { config: null, why: 'APNS_TOPIC is unset' };
  if (mode !== 'sandbox' && mode !== 'production') return { config: null, why: 'APNS_ENV must be sandbox or production' };

  let pem: string;
  try {
    pem = file ? readFileSync(file, 'utf8') : inline.replace(/\\n/g, '\n');
  } catch {
    return { config: null, why: 'APNS_KEY_FILE could not be read' };
  }
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    return { config: null, why: 'the APNs key is not a valid .p8 private key' };
  }
  if (key.asymmetricKeyType !== 'ec') return { config: null, why: 'the APNs key is not an EC (.p8) key' };
  return { config: { keyId, teamId, key, topic, env: mode }, why: '' };
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

/**
 * The provider token: an ES256 JWT with `kid` and `iss`/`iat`. Apple accepts
 * one for an hour and refuses a new one more often than every 20 minutes, so
 * it is cached for 40.
 */
export function providerToken(config: Pick<ApnsConfig, 'keyId' | 'teamId' | 'key'>, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const claims = b64url(JSON.stringify({ iss: config.teamId, iat: nowSec }));
  const input = `${header}.${claims}`;
  const sig = sign('sha256', Buffer.from(input), { key: config.key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(sig)}`;
}

const TOKEN_TTL_SEC = 40 * 60;
const tokenCache = new WeakMap<KeyObject, { jwt: string; at: number; keyId: string }>();

function cachedProviderToken(config: ApnsConfig, nowSec: number): string {
  const hit = tokenCache.get(config.key);
  if (hit && hit.keyId === config.keyId && nowSec - hit.at < TOKEN_TTL_SEC) return hit.jwt;
  const jwt = providerToken(config, nowSec);
  tokenCache.set(config.key, { jwt, at: nowSec, keyId: config.keyId });
  return jwt;
}

export interface ApnsRequest {
  token: string;
  env: ApnsEnv;
  payload: Record<string, unknown>;
  pushType: 'alert' | 'liveactivity';
  /** 10 sends now, 5 lets the phone wait for a good moment. */
  priority?: 5 | 10;
  collapseId?: string;
  /** Epoch seconds after which Apple should stop trying; 0 for "once, now". */
  expiration?: number;
}

export interface ApnsResult {
  status: number;
  reason?: string;
  verdict: DeliveryVerdict;
}

export interface ApnsClient {
  send(req: ApnsRequest): Promise<ApnsResult>;
  close(): void;
}

/**
 * One HTTP/2 connection per gateway, opened on first use and kept for the
 * life of the client. A send of a thousand notifications is a thousand
 * streams on one connection, which is what Apple asks for.
 *
 * `origins` is for tests, which point it at a local h2c server.
 */
export function createApnsClient(
  config: ApnsConfig,
  opts: { origins?: Partial<Record<ApnsEnv, string>>; timeoutMs?: number; now?: () => number } = {},
): ApnsClient {
  const origins = { ...APNS_ORIGINS, ...opts.origins };
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const sessions = new Map<ApnsEnv, http2.ClientHttp2Session>();

  function session(env: ApnsEnv): http2.ClientHttp2Session {
    const open = sessions.get(env);
    if (open && !open.closed && !open.destroyed) return open;
    const s = http2.connect(origins[env]);
    s.on('error', () => sessions.delete(env));
    s.on('close', () => sessions.delete(env));
    sessions.set(env, s);
    return s;
  }

  function send(req: ApnsRequest): Promise<ApnsResult> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (r: ApnsResult) => {
        if (settled) return;
        settled = true;
        resolve(r);
      };
      let stream: http2.ClientHttp2Stream;
      try {
        const topic = req.pushType === 'liveactivity' ? `${config.topic}.push-type.liveactivity` : config.topic;
        stream = session(req.env).request({
          ':method': 'POST',
          ':path': `/3/device/${req.token}`,
          authorization: `bearer ${cachedProviderToken(config, now())}`,
          'apns-topic': topic,
          'apns-push-type': req.pushType,
          'apns-priority': String(req.priority ?? 10),
          'apns-expiration': String(req.expiration ?? 0),
          ...(req.collapseId ? { 'apns-collapse-id': req.collapseId.slice(0, 64) } : {}),
          'content-type': 'application/json',
        });
      } catch {
        done({ status: 0, reason: 'ConnectionFailed', verdict: 'retry' });
        return;
      }
      let status = 0;
      let body = '';
      stream.setTimeout(timeoutMs, () => {
        stream.close(http2.constants.NGHTTP2_CANCEL);
        done({ status: 0, reason: 'Timeout', verdict: 'retry' });
      });
      stream.on('response', (headers) => {
        status = Number(headers[':status'] ?? 0);
      });
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        if (body.length < 2048) body += chunk;
      });
      stream.on('end', () => {
        let reason: string | undefined;
        if (body) {
          try {
            reason = (JSON.parse(body) as { reason?: string }).reason;
          } catch {
            /* not JSON */
          }
        }
        done({ status, reason, verdict: apnsVerdict(status, reason) });
      });
      stream.on('error', () => done({ status: 0, reason: 'StreamError', verdict: 'retry' }));
      stream.end(JSON.stringify(req.payload));
    });
  }

  return {
    send,
    close() {
      for (const s of sessions.values()) s.close();
      sessions.clear();
    },
  };
}
