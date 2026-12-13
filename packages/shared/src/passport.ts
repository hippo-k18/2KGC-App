/**
 * The booth passport on the server (T566, B5).
 *
 * Each stand gets a printed QR, `kgc-booth:<code>`, with the same code in
 * letters under it for typing. An attendee scans it in the app, and the
 * website's `/api/app/passport/stamp` writes `passportStamps/{uid}_{boothId}`
 * with the Admin SDK. No client writes a stamp: holding the code is the proof
 * of the visit, and only the server can read `boothCodes`.
 *
 * Booth ids are sponsor or exhibitor ids, as on the phone before (a stamp is a
 * visit to a company, not to a numbered square of carpet).
 *
 * Stamps a phone kept before this (AsyncStorage) are carried over once as
 * `source: 'device'`. They show the attendee where they have been, and never
 * count: not for the prize draw, not as a booth visit, not for points. Anybody
 * could have typed them, so scanning the booth is what turns one into a stamp.
 */

/** In the QR. Distinct from the badge (bare `qrSecret`) and the connect code (`kgc-connect:`). */
export const BOOTH_QR_PREFIX = "kgc-booth:";

/** No 0/O, 1/I/L: read off a printed card by people in a hurry. 31 symbols, so 8 of them is about 2^39. */
export const BOOTH_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const BOOTH_CODE_LENGTH = 8;

/** A new code from random bytes (at least 8). Modulo bias is negligible at 31 of 256. */
export function boothCodeFromBytes(bytes: ArrayLike<number>): string {
  if (bytes.length < BOOTH_CODE_LENGTH) throw new Error("A booth code needs 8 random bytes.");
  let out = "";
  for (let i = 0; i < BOOTH_CODE_LENGTH; i++) out += BOOTH_CODE_ALPHABET[bytes[i] % BOOTH_CODE_ALPHABET.length];
  return out;
}

/** "ABCD-EFGH", for the printed card. */
export function formatBoothCode(code: string): string {
  return code.length === BOOTH_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

const CODE = new RegExp(`^[${BOOTH_CODE_ALPHABET}]{${BOOTH_CODE_LENGTH}}$`);

/**
 * The code in a scan or in typing, or null. Accepts the QR payload, or the
 * letters with any spaces or dash, in any case.
 */
export function parseBoothCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (s.toLowerCase().startsWith(BOOTH_QR_PREFIX)) s = s.slice(BOOTH_QR_PREFIX.length);
  s = s.replace(/[\s-]/g, "").toUpperCase();
  return CODE.test(s) ? s : null;
}

export function boothQrPayload(code: string): string {
  return `${BOOTH_QR_PREFIX}${code}`;
}

/** `boothCodes/{code}`. Server-only. One live code per booth; a new one deletes the old. */
export interface BoothCodeDoc {
  boothId: string;
  boothName: string;
  kind: "sponsor" | "exhibitor";
  createdAt: unknown;
}

export type StampSource = "scan" | "device";

/** `passportStamps/{uid}_{boothId}`. Readable by its owner and organizers; written only by the website. */
export interface PassportStampDoc {
  eventId: string;
  uid: string;
  boothId: string;
  boothName: string;
  source: StampSource;
  /** Event-local day of the scan, for the per-day booth traffic. */
  day: string;
  createdAt: unknown;
}

export function stampId(uid: string, boothId: string): string {
  return `${uid}_${boothId}`;
}

/** Stamps per person a migration may carry over. More than any floor has booths. */
export const MIGRATE_MAX = 200;

/** One person's place in the contest. */
export interface PassportEntrant {
  uid: string;
  /** Scanned stamps at booths still listed. */
  stamped: number;
  /** Carried over from the phone and not yet scanned. Never counted. */
  device: number;
  finished: boolean;
  lastAt?: number;
}

/**
 * Everyone with a stamp, counted against the booths listed now. A stamp at a
 * booth that has since been removed is ignored, so a removed exhibitor cannot
 * leave someone at "19 of 18". `required` defaults to every booth.
 */
export function passportEntrants(
  stamps: readonly { uid: string; boothId: string; source: StampSource; at?: number }[],
  boothIds: ReadonlySet<string>,
  required = boothIds.size,
): PassportEntrant[] {
  const by = new Map<string, { scan: Set<string>; device: Set<string>; lastAt?: number }>();
  for (const s of stamps) {
    if (!boothIds.has(s.boothId)) continue;
    let e = by.get(s.uid);
    if (!e) by.set(s.uid, (e = { scan: new Set(), device: new Set() }));
    (s.source === "scan" ? e.scan : e.device).add(s.boothId);
    if (s.source === "scan" && s.at != null) e.lastAt = Math.max(e.lastAt ?? 0, s.at);
  }
  const need = Math.max(1, Math.min(required, boothIds.size));
  return [...by.entries()]
    .map(([uid, e]) => {
      const device = [...e.device].filter((id) => !e.scan.has(id)).length;
      return {
        uid,
        stamped: e.scan.size,
        device,
        finished: boothIds.size > 0 && e.scan.size >= need,
        ...(e.lastAt != null ? { lastAt: e.lastAt } : {}),
      };
    })
    .sort((a, b) => b.stamped - a.stamped || (a.lastAt ?? 0) - (b.lastAt ?? 0) || a.uid.localeCompare(b.uid));
}

/** Distinct scanned visitors per booth, and per booth per day. */
export function boothVisits(
  stamps: readonly { uid: string; boothId: string; source: StampSource; day?: string }[],
): Map<string, { total: number; byDay: Record<string, number> }> {
  const out = new Map<string, { total: number; byDay: Record<string, number> }>();
  const seen = new Set<string>();
  for (const s of stamps) {
    if (s.source !== "scan") continue;
    const key = `${s.uid}\u0000${s.boothId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let v = out.get(s.boothId);
    if (!v) out.set(s.boothId, (v = { total: 0, byDay: {} }));
    v.total += 1;
    if (s.day) v.byDay[s.day] = (v.byDay[s.day] ?? 0) + 1;
  }
  return out;
}

/**
 * Draw `n` different winners from the finishers. `randomInt(max)` returns an
 * integer in [0, max): the dashboard passes `crypto.randomInt`, tests pass a
 * fixed sequence. Partial Fisher-Yates, so every finisher is equally likely.
 */
export function drawWinners<T>(finishers: readonly T[], n: number, randomInt: (max: number) => number): T[] {
  const pool = [...finishers];
  const take = Math.max(0, Math.min(Math.floor(n), pool.length));
  for (let i = 0; i < take; i++) {
    const j = i + randomInt(pool.length - i);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, take);
}

/** `passportDraws/{id}`. Server-only: the record of each prize draw. */
export interface PassportDrawDoc {
  eventId: string;
  at: unknown;
  by: string;
  finishers: number;
  winners: { uid: string; name: string; email?: string }[];
}
