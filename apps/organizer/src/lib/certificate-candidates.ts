import 'server-only';

import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  type CertificateCandidate,
  type CertificateTemplate,
  type RegistrationDoc,
  type TicketTypeDoc,
  type TierShape,
  type UserDoc,
} from '@kgc/shared';
import { attendeeAttendance, type AttendeeAttendanceReport } from './attendance';
import { DEFAULT_LIST_ID, checkInsByList } from './checkin';
import { db } from './firestore';

/**
 * Everything a certificate run decides on (T567), read once: registrations,
 * door check-ins, session attendance, survey respondents and the ticket
 * catalogue. The decision itself is `planCertificates()` in `@kgc/shared`,
 * which is tested.
 *
 * Survey responses are keyed by uid. A uid is matched to a registration by the
 * registration's `claimedByUid` first, then by the address on `users/{uid}`.
 */
export async function certificateFacts(
  templates: CertificateTemplate[],
  /** Pass it when the caller has already read it. */
  attendance?: AttendeeAttendanceReport,
): Promise<{
  candidates: CertificateCandidate[];
  tiers: TierShape[];
}> {
  const surveyIds = [...new Set(templates.filter((t) => t.rule === 'survey' && t.surveyId).map((t) => t.surveyId!))];

  const [regSnap, tierSnap, door, hours, responses] = await Promise.all([
    db().collection(COLLECTIONS.registrations).where('eventId', '==', EVENT_ID).get(),
    db().collection(COLLECTIONS.ticketTypes).where('eventId', '==', EVENT_ID).get(),
    checkInsByList([DEFAULT_LIST_ID]),
    attendance ?? attendeeAttendance(),
    Promise.all(
      surveyIds.map(async (id) => {
        const snap = await db().collection(COLLECTIONS.surveys).doc(id).collection(SUBCOLLECTIONS.responses).get();
        return [id, snap.docs.map((d) => d.id)] as const;
      }),
    ),
  ]);

  const tiers: TierShape[] = tierSnap.docs.map((d) => {
    const t = d.data() as TicketTypeDoc;
    return { id: d.id, name: t.name, ...(t.bundleOf ? { bundleOf: t.bundleOf } : {}) };
  });

  const doorIds = new Set((door.get(DEFAULT_LIST_ID) ?? []).map((c) => c.registrationId));
  const sessionsBy = new Map(hours.rows.map((r) => [r.registration.id, r.sessions]));

  const regs = regSnap.docs.map((d) => ({ id: d.id, r: d.data() as RegistrationDoc }));
  const byUid = new Map(regs.filter((x) => x.r.claimedByUid).map((x) => [x.r.claimedByUid!, x.id]));
  const byEmail = new Map(regs.map((x) => [x.r.email?.toLowerCase(), x.id]));

  // Uids nobody has claimed a registration with: look their address up once.
  const unknown = [...new Set(responses.flatMap(([, uids]) => uids))].filter((u) => !byUid.has(u));
  if (unknown.length > 0) {
    const users = await db().getAll(...unknown.map((u) => db().collection(COLLECTIONS.users).doc(u)));
    for (const u of users) {
      const email = u.exists ? (u.data() as UserDoc).email?.toLowerCase() : undefined;
      const rid = email ? byEmail.get(email) : undefined;
      if (rid) byUid.set(u.id, rid);
    }
  }
  const surveysBy = new Map<string, string[]>();
  for (const [surveyId, uids] of responses) {
    for (const uid of uids) {
      const rid = byUid.get(uid);
      if (rid) surveysBy.set(rid, [...(surveysBy.get(rid) ?? []), surveyId]);
    }
  }

  const candidates: CertificateCandidate[] = regs.map(({ id, r }) => ({
    registrationId: id,
    name: r.name || r.email,
    email: r.email,
    status: r.status,
    ...(r.demo ? { demo: true } : {}),
    ticketType: r.ticketType,
    extraNames: r.extraNames,
    extras: r.extras?.map((e) => ({ tierId: e.tierId, name: e.name })),
    doorCheckedIn: doorIds.has(id),
    sessions: (sessionsBy.get(id) ?? []).map((s) => ({ title: s.title, minutes: s.minutes })),
    surveysSubmitted: surveysBy.get(id) ?? [],
  }));

  return { candidates, tiers };
}
