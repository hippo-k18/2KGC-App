import { formatDayLong, formatTimeRange } from '@/lib/data/sessions';

/**
 * What the session page's Share button hands the system share sheet.
 *
 * The link is the session's own page on the website, `/agenda/{id}`, which
 * exists for exactly this ("a session is the thing people paste into a
 * message"). That page 404s while the organizers keep the agenda off the
 * public site (`branding.showAgenda`), so then the link is the home page.
 *
 * Day and time are the session's wall clock, which is already in the event's
 * zone, followed by that zone's short name ("EDT") so a reader somewhere else
 * knows which clock it is.
 */
export interface ShareableSession {
  id: string;
  title: string;
  day: string;
  startsAtLocal: string;
  endsAtLocal: string;
  timeZone?: string;
  roomName?: string;
  /** The start as an instant, for the zone's name on that date. */
  startsAtMs?: number | null;
}

export function sessionShareUrl(origin: string, sessionId: string, agendaPublic: boolean): string {
  const base = origin.replace(/\/+$/, '');
  return agendaPublic ? `${base}/agenda/${encodeURIComponent(sessionId)}` : `${base}/`;
}

/** "EDT" for New York in May; '' when the platform cannot say. */
export function zoneAbbreviation(timeZone: string | undefined, atMs: number | null | undefined): string {
  if (!timeZone || atMs == null || !Number.isFinite(atMs)) return '';
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date(atMs))
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? '';
  } catch {
    return '';
  }
}

export function sessionShareContent(
  session: ShareableSession,
  origin: string,
  agendaPublic: boolean,
): { title: string; message: string; url: string } {
  const url = sessionShareUrl(origin, session.id, agendaPublic);
  const range = formatTimeRange(session.startsAtLocal, session.endsAtLocal);
  const zone = zoneAbbreviation(session.timeZone, session.startsAtMs);
  const when = [formatDayLong(session.day), range ? [range, zone].filter(Boolean).join(' ') : '']
    .filter(Boolean)
    .join(', ');
  const message = [session.title, when, session.roomName, url].filter(Boolean).join('\n');
  return { title: session.title, message, url };
}
