import { createHmac, timingSafeEqual } from 'node:crypto';
import { SPONSOR_INVITE_TTL_MS } from '@kgc/shared';

/**
 * The capability token that opens one sponsor onboarding form (T523).
 *
 * Another use of the scheme `order-token.ts` introduced and `exhibitor-token.ts`
 * documents at length: HMAC-SHA256 over a base64url JSON body, `body.signature`,
 * a constant-time compare, and a `t` family discriminator checked strictly on
 * read so a lead-desk or speaker token can never be replayed here under a shared
 * key. Not a new scheme.
 *
 * Payload `{ t: 'spn', iid, iat }`: the `sponsorInvites/{iid}` document and the
 * issue time, nothing else. No company name and no address, because the link is
 * forwarded inside a sponsor's marketing team and every hop logs it.
 *
 * Expiry is two-sided. The token itself dies after `SPONSOR_INVITE_TTL_MS`
 * (30 days), and the invite carries its own `expiresAt` and `linksValidFrom`,
 * which the store checks with `inviteAccess()` in `@kgc/shared`. Copying a new
 * link moves `linksValidFrom`, so the older link stops.
 *
 * What holding it buys: reading and editing that one invite's draft until a
 * sponsor manager approves it, then reading it. It cannot publish anything,
 * pick a tier, or touch another sponsor.
 */
export const SPONSOR_TOKEN_TTL_MS = SPONSOR_INVITE_TTL_MS;

export interface SponsorTokenPayload {
  t: 'spn';
  /** The `sponsorInvites/{id}` document id. */
  iid: string;
  /** Issued-at, epoch ms. Compared against the invite's `linksValidFrom`. */
  iat: number;
}

function secret(): string {
  const s = process.env.WEB_SPONSOR_SECRET ?? process.env.WEB_ORDER_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      'Neither WEB_SPONSOR_SECRET nor WEB_ORDER_SECRET is set (or one is too short). ' +
        'One of them signs sponsor onboarding links. Generate one with: openssl rand -base64 32',
    );
  }
  return s;
}

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');

/** `iat` defaults to now; passed explicitly only by tests. Native numbers, never sentinels (gotcha 8). */
export function mintSponsorToken(inviteId: string, iat: number = Date.now()): string {
  const payload: SponsorTokenPayload = { t: 'spn', iid: inviteId, iat };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/** Null for anything tampered with, malformed, of the wrong family or past the token's own age. */
export function readSponsorToken(token: string, nowMs: number = Date.now()): SponsorTokenPayload | null {
  if (typeof token !== 'string' || token.length > 1000) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const want = Buffer.from(sign(body), 'base64url');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SponsorTokenPayload;
    if (parsed.t !== 'spn') return null;
    if (typeof parsed.iid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(parsed.iid)) return null;
    if (typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)) return null;
    if (nowMs - parsed.iat > SPONSOR_TOKEN_TTL_MS) return null;
    return { t: 'spn', iid: parsed.iid, iat: parsed.iat };
  } catch {
    return null;
  }
}
