/**
 * Zoom meetings and webinars: reading what an organizer pasted or typed, and
 * splitting it into the part attendees may read and the part they may not.
 *
 * ── Why the passcode is split off ───────────────────────────────────────────
 *
 * `sessions/{id}/watch/stream` is readable by every attendee whose ticket
 * covers the stream, on their own phone. Anything stored there is, in effect,
 * handed out. A Zoom join link carries `?pwd=…`, and a passcode handed to
 * every entitled phone is a passcode that ends up in a group chat. So the
 * stream document keeps a link with no passcode, and the passcode (typed, and
 * the `pwd` token from the link) goes to `sessionZoom/{sessionId}`, which no
 * client can read. The website's `POST /api/zoom/signature` hands it back, one
 * entitled attendee at a time, together with a Meeting SDK signature.
 *
 * ── Why a typed passcode and a link `pwd` are two different things ─────────
 *
 * The `pwd` in a join link is Zoom's encoded form of the passcode, and it only
 * works in a link. The Meeting SDK wants the passcode as people type it
 * (`a1B2c3`). So both are kept: the link `pwd` makes the "Open in Zoom"
 * fallback skip the passcode prompt, and the typed one makes "Join in app"
 * skip it. Without the typed one the SDK asks the attendee for it.
 *
 * Plain TypeScript: no Firestore import, no React. Tested in `zoom-core.test.ts`.
 */

export type ZoomKind = "meeting" | "webinar";

export interface ZoomJoinInput {
  /** A join link, as Zoom's Copy Invitation Link gives it. Optional. */
  link?: string;
  /** The meeting or webinar ID, with or without spaces. Optional. */
  meetingId?: string;
  /** The passcode as attendees would type it. Optional. */
  passcode?: string;
}

export interface ZoomJoin {
  /** Digits only, or null for a link that names no meeting (a personal link). */
  meetingNumber: string | null;
  kind: ZoomKind;
  /** The typed passcode. '' when none was given. Secret. */
  passcode: string;
  /** The `pwd` token from the link. '' when none. Secret. */
  linkPwd: string;
  /** Safe for attendees: no passcode in it. */
  publicUrl: string;
  /** The link with its `pwd`, for the "Open in Zoom" fallback. Secret. */
  joinUrl: string;
  /** The organization's Zoom host, `zoom.us` or `kgc.zoom.us`. */
  host: string;
}

export type ZoomParseResult = { ok: true; value: ZoomJoin } | { ok: false; error: string };

/** Zoom meeting and webinar IDs are 9 to 11 digits. */
const MEETING_NUMBER = /^[0-9]{9,11}$/;
/**
 * What Zoom allows in a passcode: up to 10 characters of letters, digits and
 * `@ * _ - .`. Checked so a stray space or a pasted sentence is caught on the
 * form rather than as a failed join in front of an audience.
 */
const PASSCODE = /^[A-Za-z0-9@*_.-]{1,10}$/;
/** The encoded `pwd` in a link: a long URL-safe token, sometimes with a `.1` suffix. */
const LINK_PWD = /^[A-Za-z0-9._-]{1,128}$/;

/** Same suffix rule as `stream-core.ts`: `kgc.zoom.us` yes, `zoom.us.evil.com` no. */
export function isZoomHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "zoom.us" || h.endsWith(".zoom.us");
}

/** `850 1234 5678` or `850-1234-5678` as `85012345678`, or null. */
export function normaliseMeetingNumber(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, "");
  return MEETING_NUMBER.test(digits) ? digits : null;
}

/**
 * The meeting number and kind in a Zoom link's path, where it has one.
 *
 *   /j/85012345678            a meeting
 *   /w/85012345678            a webinar
 *   /s/85012345678            the host's start link, still the same meeting
 *   /wc/join/85012345678      the web client
 *   /wc/85012345678/join      the web client, other spelling
 *   /my/someone, /webinar/register/WN_…  no number: handoff only
 */
function fromPath(pathname: string): { number: string | null; kind: ZoomKind } {
  const parts = pathname.split("/").filter(Boolean);
  const first = (parts[0] ?? "").toLowerCase();
  if ((first === "j" || first === "s" || first === "w") && parts[1]) {
    return { number: normaliseMeetingNumber(parts[1]), kind: first === "w" ? "webinar" : "meeting" };
  }
  if (first === "wc") {
    const n = parts.slice(1).map((p) => normaliseMeetingNumber(p)).find(Boolean) ?? null;
    return { number: n, kind: "meeting" };
  }
  const isWebinar = first === "webinar" || first === "w";
  return { number: null, kind: isWebinar ? "webinar" : "meeting" };
}

/**
 * A Zoom join, from a link, an ID and passcode, or both.
 *
 * When both a link and an ID are given they must agree, because a form where
 * the two disagree is a session that sends the room to one meeting and the
 * app to another, and nobody finds out until the keynote.
 */
export function parseZoomJoin(input: ZoomJoinInput): ZoomParseResult {
  const link = (input.link ?? "").trim();
  const typedId = (input.meetingId ?? "").trim();
  const passcode = (input.passcode ?? "").trim();

  if (!link && !typedId) {
    return { ok: false, error: "Paste the Zoom join link, or type the meeting ID." };
  }
  if (passcode && !PASSCODE.test(passcode)) {
    return {
      ok: false,
      error: "That passcode has characters Zoom does not use. Copy it from the meeting details, up to 10 characters.",
    };
  }

  let idFromTyped: string | null = null;
  if (typedId) {
    idFromTyped = normaliseMeetingNumber(typedId);
    if (!idFromTyped) {
      return { ok: false, error: "A Zoom meeting or webinar ID is 9 to 11 digits." };
    }
  }

  let host = "zoom.us";
  let kind: ZoomKind = "meeting";
  let idFromLink: string | null = null;
  let linkPwd = "";
  let linkUrl: URL | null = null;

  if (link) {
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      return { ok: false, error: "That is not a Zoom link. Paste the join address, which starts with https:// and contains zoom.us." };
    }
    if (u.protocol !== "https:" || !isZoomHost(u.hostname)) {
      return { ok: false, error: "That is not a Zoom link. Paste the join address, which starts with https:// and contains zoom.us." };
    }
    host = u.hostname.toLowerCase();
    const p = fromPath(u.pathname);
    idFromLink = p.number;
    kind = p.kind;
    const pwd = (u.searchParams.get("pwd") ?? "").trim();
    if (pwd && LINK_PWD.test(pwd)) linkPwd = pwd;
    linkUrl = u;
  }

  if (idFromLink && idFromTyped && idFromLink !== idFromTyped) {
    return {
      ok: false,
      error: `The link is for meeting ${idFromLink} and the ID box says ${idFromTyped}. Fix whichever is wrong.`,
    };
  }

  const meetingNumber = idFromTyped ?? idFromLink;

  // The attendee-safe link: the pasted one with every query parameter dropped
  // (`pwd`, and the `uname`/`tk` a host sometimes leaves in), or one built
  // from the ID when nothing was pasted.
  let publicUrl: string;
  if (linkUrl) {
    const clean = new URL(linkUrl.toString());
    clean.search = "";
    clean.hash = "";
    publicUrl = clean.toString();
  } else {
    publicUrl = `https://${host}/${kind === "webinar" ? "w" : "j"}/${meetingNumber}`;
  }

  const joinUrl = linkPwd ? `${publicUrl}?pwd=${encodeURIComponent(linkPwd)}` : publicUrl;

  return {
    ok: true,
    value: { meetingNumber, kind, passcode, linkPwd, publicUrl, joinUrl, host },
  };
}

/**
 * Whether a string still carries a Zoom passcode, for the checks that keep it
 * out of client-readable documents. Matches `pwd=` in any case.
 */
export function carriesZoomPasscode(value: string | null | undefined): boolean {
  return /[?&]pwd=/i.test(value ?? "");
}
