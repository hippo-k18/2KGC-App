import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The link in a waitlist offer email (T567): `/tickets/checkout?tier=…&w={token}`.
 *
 * The dashboard mints it, the website verifies it, and the token names only the
 * `waitlist/{id}` row. Whether the offer is still good (offered, not expired,
 * not bought) is read from that row on every use, so the row is the authority
 * and a token cannot outlive the offer it was sent for.
 *
 * Signed with `WEB_ORDER_SECRET`, which both apps already hold, with its own
 * prefix inside the HMAC so an order token can never pass as an offer token or
 * the other way round.
 */

const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DOMAIN = "kgc-waitlist-offer:";

function secret(): string {
  const s = process.env.WEB_ORDER_SECRET;
  if (!s || s.length < 16) throw new Error("WEB_ORDER_SECRET is missing or too short; it signs waitlist offer links.");
  return s;
}

const sign = (body: string) => createHmac("sha256", secret()).update(DOMAIN + body).digest("base64url");

export function mintWaitlistToken(waitlistId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ wl: waitlistId, iat: now }), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

/** The waitlist row id, or null for anything tampered with, malformed or older than 30 days. */
export function readWaitlistToken(token: string, now = Date.now()): string | null {
  if (typeof token !== "string" || token.length > 400) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  let want: Buffer;
  try {
    want = Buffer.from(sign(body), "base64url");
  } catch {
    return null;
  }
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { wl?: unknown; iat?: unknown };
    if (typeof parsed.wl !== "string" || !/^wl_[a-f0-9]{24}$/.test(parsed.wl)) return null;
    if (typeof parsed.iat !== "number" || now - parsed.iat > TTL_MS) return null;
    return parsed.wl;
  } catch {
    return null;
  }
}
