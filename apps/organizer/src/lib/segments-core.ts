import type { AttendeeRow } from './attendees-core';

/**
 * Attendees › Segments, as data (T569): the built-in segments, worked out
 * from the attendee list. Moved out of the page so Announcements can send to
 * a segment and count it with the same code the Segments screen shows; two
 * copies would be two answers to "who is in this segment".
 *
 * Plain TypeScript, no Firestore import.
 */

export interface Segment {
  /** `family:value`, stable enough to put in a URL. */
  key: string;
  label: string;
  /** What the number means, in one clause. Never a promise about what it can do. */
  note: string;
  members: AttendeeRow[];
}

export interface Family {
  id: string;
  title: string;
  /** The field this is derived from, named so nobody mistakes it for an answer. */
  derivedFrom: string;
  caveat: string;
  segments: Segment[];
}

const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

export function segmentFamilies(all: AttendeeRow[], listed: ReadonlySet<string>): Family[] {
  // ── By ticket type ─────────────────────────────────────────────────────────
  //
  // Joined on the tier's *display name*, because that is what the importer
  // writes into `RegistrationDoc.ticketType` — a string, not a `ticketTypes`
  // document id. Renaming a tier in Ticket Setup therefore splits this segment
  // in two, with the old name still attached to everyone who bought before the
  // rename. That is a property of the data, not of this screen, and it is worth
  // knowing before anyone renames anything.
  const tierNames = [...new Set(all.map((a) => a.ticketType).filter(Boolean))].sort() as string[];
  const byTicket: Segment[] = [
    ...tierNames.map((t) => ({
      key: `ticket:${t}`,
      label: t,
      note: 'Holds this ticket type.',
      members: all.filter((a) => a.ticketType === t),
    })),
    {
      key: 'ticket:none',
      label: 'No ticket',
      note: 'Signed in but holds no ticket, such as staff.',
      members: all.filter((a) => !a.registrationId),
    },
  ];

  // ── By app adoption ────────────────────────────────────────────────────────
  const byApp: Segment[] = [
    {
      key: 'app:none',
      label: 'Ticket held, app not opened',
      note: 'Has not signed in, so has no profile and gets no notifications.',
      members: all.filter((a) => !a.signedIn),
    },
    {
      key: 'app:partial',
      label: 'Signed in, onboarding unfinished',
      note: 'Signed in but has not finished their profile.',
      members: all.filter((a) => a.signedIn && !a.onboarded),
    },
    {
      key: 'app:full',
      label: 'Signed in and onboarded',
      note: 'Has a complete profile.',
      members: all.filter((a) => a.signedIn && a.onboarded),
    },
    {
      key: 'app:messaging',
      label: 'Reachable by direct message',
      note: 'Allows direct messages. This is separate from being in the directory.',
      members: all.filter((a) => a.signedIn && a.messagingEnabled),
    },
  ];

  // ── By directory presence ──────────────────────────────────────────────────
  //
  // Two sources on purpose. `visibleInDirectory` is what the attendee asked
  // for; `directory/{uid}` is what another attendee's device can actually read.
  // The trigger that keeps them in step is unbuilt (Spark), so they drift — and
  // reporting the preference as though it were the directory is precisely the
  // defect class AGENTS.md counts fourteen instances of.
  const wants = all.filter((a) => a.signedIn && a.visibleInDirectory);
  const byDirectory: Segment[] = [
    {
      key: 'dir:listed',
      label: 'Listed in the directory',
      note: 'Other attendees can see them.',
      members: wants.filter((a) => a.uid && listed.has(a.uid)),
    },
    {
      key: 'dir:pending',
      label: 'Opted in, not listed yet',
      note: 'Chose to be listed but does not appear in the directory yet.',
      members: wants.filter((a) => !a.uid || !listed.has(a.uid)),
    },
    {
      key: 'dir:out',
      label: 'Opted out',
      note: 'Hidden from other attendees.',
      members: all.filter((a) => a.signedIn && !a.visibleInDirectory),
    },
    {
      key: 'dir:noprofile',
      label: 'Nothing to list yet',
      note: 'Has not signed in, so has made no choice.',
      members: all.filter((a) => !a.signedIn),
    },
  ];

  // ── By company size ────────────────────────────────────────────────────────
  //
  // "Size" here means how many people that company is *sending*, counted from
  // this attendee list. It is not headcount, revenue or any external notion of
  // company size, and it is only as good as a free-text field somebody typed
  // into their own profile: "IBM" and "I.B.M." are two companies to this count.
  const companyCount = new Map<string, number>();
  for (const a of all) {
    const c = norm(a.company);
    if (!c) continue;
    companyCount.set(c, (companyCount.get(c) ?? 0) + 1);
  }
  const sending = (a: AttendeeRow) => companyCount.get(norm(a.company)) ?? 0;
  const byCompany: Segment[] = [
    {
      key: 'co:group',
      label: 'From a company sending 5 or more',
      note: 'A large group from one company.',
      members: all.filter((a) => sending(a) >= 5),
    },
    {
      key: 'co:small',
      label: 'From a company sending 2 to 4',
      note: 'A small group from one company.',
      members: all.filter((a) => sending(a) >= 2 && sending(a) < 5),
    },
    {
      key: 'co:solo',
      label: 'The only one from their company',
      note: 'Came alone.',
      members: all.filter((a) => sending(a) === 1),
    },
    {
      key: 'co:unknown',
      label: 'No company recorded',
      note: 'No company on the profile or the ticket.',
      members: all.filter((a) => !norm(a.company)),
    },
  ];

  const families: Family[] = [
    {
      id: 'ticket',
      title: 'By ticket type',
      derivedFrom: 'RegistrationDoc.ticketType',
      caveat:
        'Grouped by ticket name. Renaming a ticket type splits its group in two.',
      segments: byTicket,
    },
    {
      id: 'app',
      title: 'By app adoption',
      derivedFrom: 'whether a users document exists, and its onboarded flag',
      caveat:
        'Whether they have ever signed in, not whether they are active today.',
      segments: byApp,
    },
    {
      id: 'dir',
      title: 'By directory presence',
      derivedFrom: 'UserDoc.visibleInDirectory compared against directory/{uid}',
      caveat:
        'Who other attendees can find in the app.',
      segments: byDirectory,
    },
    {
      id: 'co',
      title: 'By company size',
      derivedFrom: 'how many attendees share a company name',
      caveat:
        'Company names are typed by attendees, so two spellings count as two companies.',
      segments: byCompany,
    },
  ];

  return families;
}

/** Every segment, flat, for a picker. */
export function allSegments(families: Family[]): Segment[] {
  return families.flatMap((f) => f.segments);
}
