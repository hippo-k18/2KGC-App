/**
 * Hotel booking links: one document per hotel, edited at Content › Hotels,
 * shown on the website's `/hotels` and on the app's Hotels screen (T610).
 *
 * The dashboard validates with `checkHotel`; the website and the app both
 * filter with `servableHotel` and sort with `compareHotels`, so the three
 * cannot disagree about which hotels are public or in what order.
 */
import type { BaseDoc } from "./models.js";

export interface HotelDoc extends BaseDoc {
  name: string;
  /** Where the visitor books. `https` only. */
  url: string;
  address?: string;
  /** Free text, as the hotel quoted it: "$289 a night", "KGC group rate". */
  rate?: string;
  /** `YYYY-MM-DD`, the last day to book at the group rate. */
  bookBy?: string;
  note?: string;
  /** Only `true` is public. `firestore.rules` checks the same field. */
  visible: boolean;
  /** Low numbers first. */
  order: number;
}

export const HOTEL_LIMITS = { name: 120, url: 2000, address: 200, rate: 160, note: 400 } as const;

export interface HotelInput {
  name: string;
  url: string;
  address: string;
  rate: string;
  bookBy: string;
  note: string;
}

/** The address normalised, or null unless it is a plain `https` address. */
export function hotelUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    // A login in the address ("https://bank.com@evil.example") only disguises the host.
    return u.protocol === "https:" && u.hostname && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

/** A real calendar day, `YYYY-MM-DD`. */
export function isDay(raw: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === raw;
}

/** What the form typed, trimmed and checked. `errors` is keyed by field. */
export function checkHotel(raw: HotelInput): { hotel: HotelInput; errors: Partial<Record<keyof HotelInput, string>> } {
  const hotel: HotelInput = {
    name: raw.name.trim(),
    url: raw.url.trim(),
    address: raw.address.trim(),
    rate: raw.rate.trim(),
    bookBy: raw.bookBy.trim(),
    note: raw.note.trim(),
  };
  const errors: Partial<Record<keyof HotelInput, string>> = {};
  if (hotel.name.length < 2) errors.name = "Enter the hotel's name.";

  const url = hotelUrl(hotel.url);
  if (url) hotel.url = url;
  else errors.url = "Paste the full booking address, starting with https://.";

  if (hotel.bookBy && !isDay(hotel.bookBy)) errors.bookBy = "Enter a real date, or leave it blank.";

  for (const key of Object.keys(HOTEL_LIMITS) as (keyof typeof HOTEL_LIMITS)[]) {
    if (hotel[key].length > HOTEL_LIMITS[key]) errors[key] = `Keep this under ${HOTEL_LIMITS[key]} characters.`;
  }
  return { hotel, errors };
}

/** Whether a stored hotel may be shown to the public. Anything malformed stays off. */
export function servableHotel(h: Partial<HotelDoc>): boolean {
  return h.visible === true && typeof h.name === "string" && h.name.trim() !== "" && hotelUrl(h.url) !== null;
}

export function compareHotels(
  a: { name?: string; order?: number },
  b: { name?: string; order?: number },
): number {
  return (a.order ?? 0) - (b.order ?? 0) || (a.name ?? "").localeCompare(b.name ?? "");
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * "Book by April 10, 2027", or that the date has passed, or '' without one.
 * `today` is the event-local `YYYY-MM-DD`; the book-by day itself still counts.
 */
export function bookByText(bookBy: string | undefined, today: string): string {
  if (!bookBy || !isDay(bookBy)) return "";
  const [y, m, d] = bookBy.split("-").map(Number) as [number, number, number];
  const day = `${MONTHS[m - 1]} ${d}, ${y}`;
  return bookBy < today ? `The book-by date was ${day}` : `Book by ${day}`;
}
