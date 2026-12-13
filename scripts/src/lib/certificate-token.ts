import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The capability token behind `/certificate/{token}` (T567): one person's
 * certificates, to view and download as PDF.
 *
 * Another use of the scheme `order-token.ts` introduced and
 * `exhibitor-token.ts` documents: HMAC-SHA256 over a base64url JSON body,
 * `body.signature`, a constant-time compare, and a `t` family tag checked
 * strictly so a token of another family cannot be replayed here under a shared
 * key. It lives in this package because the dashboard mints the link that goes
 * by email and the website honours it.
 *
 * ── Why a token ─────────────────────────────────────────────────────────────
 *
 * A registration id is `reg_` + sha256(email), so a URL keyed by it would let
 * anyone who knows an address read that person's certificate. Only we can
 * produce a URL that verifies.
 *
 * ── Payload ─────────────────────────────────────────────────────────────────
 *
 * `{ t: 'cert', rid, iat }`. No name and no address: URLs end up in logs and
 * `Referer` headers.
 *
 * ── Expiry: 400 days ────────────────────────────────────────────────────────
 *
 * A certificate is wanted when somebody files their CE credit, which can be
 * months after the event and often near the end of a yearly reporting cycle.
 * 400 days covers one full cycle after a May event. The app mints a fresh link
 * on every open, so its downloads never meet the limit.
 *
 * The accepted threat: whoever holds the URL can read that person's name,
 * hours and session titles for up to 400 days. Nothing else.
 */

export const CERTIFICATE_TOKEN_TTL_MS = 400 * 24 * 60 * 60 * 1000;

export interface CertificateTokenPayload {
  t: 'cert';
  /** The `registrations/{id}` document id. */
  rid: string;
  /** Issued-at, epoch ms. */
  iat: number;
}

function secret(): string {
  const s = process.env.WEB_CERTIFICATE_SECRET ?? process.env.WEB_ORDER_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      'Neither WEB_CERTIFICATE_SECRET nor WEB_ORDER_SECRET is set (or one is too short). ' +
        'One of them signs certificate links. Generate one with: openssl rand -base64 32',
    );
  }
  return s;
}

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

function sign(body: string): string {
  return createHmac('sha256', secret()).update(body).digest('base64url');
}

export function mintCertificateToken(registrationId: string, issuedAt: number = Date.now()): string {
  const payload: CertificateTokenPayload = { t: 'cert', rid: registrationId, iat: issuedAt };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/** Null for anything tampered with, malformed, of another family or expired. */
export function readCertificateToken(token: string, now: number = Date.now()): CertificateTokenPayload | null {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;

  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const want = Buffer.from(sign(body), 'base64url');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CertificateTokenPayload;
    if (parsed.t !== 'cert') return null;
    if (typeof parsed.rid !== 'string' || !parsed.rid) return null;
    if (typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)) return null;
    if (parsed.iat > now + 5 * 60 * 1000) return null;
    if (now - parsed.iat > CERTIFICATE_TOKEN_TTL_MS) return null;
    return { t: 'cert', rid: parsed.rid, iat: parsed.iat };
  } catch {
    return null;
  }
}
