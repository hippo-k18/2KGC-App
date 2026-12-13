/**
 * "Announce on website" in Speaker Manager (T549), as a pure plan so the rules
 * are tested without the Admin SDK. `speaker-manager/actions.ts` turns a plan
 * into writes.
 *
 * The website lists a speaker who is announced OR on a published session, and
 * never one who is unlisted (`apps/web/src/lib/confirmed-speakers.ts`).
 * Announcing is listing, so it also clears `unlisted`: the call for papers
 * creates every accepted speaker unlisted, and those are exactly the people
 * the switch is for. Un-announcing leaves `unlisted` alone; a speaker who is
 * also on a published session stays on the website, which the screen says.
 */

export interface AnnounceTarget {
  id: string;
  name: string;
  announced?: boolean;
  unlisted?: boolean;
}

/** What to write to one speaker. `stampAnnouncedAt` only on a change from off to on. */
export type AnnounceWrite =
  | { id: string; announced: true; unlisted: false; stampAnnouncedAt: boolean }
  | { id: string; announced: false };

export interface AnnouncePlan {
  writes: AnnounceWrite[];
  /** Speakers already in the asked-for state, left untouched. */
  unchanged: AnnounceTarget[];
  /** Ids that matched no speaker. */
  missing: string[];
}

export function planAnnounce(
  speakers: readonly AnnounceTarget[],
  ids: readonly string[],
  announce: boolean,
): AnnouncePlan {
  const byId = new Map(speakers.map((s) => [s.id, s]));
  const plan: AnnouncePlan = { writes: [], unchanged: [], missing: [] };
  for (const id of new Set(ids)) {
    const s = byId.get(id);
    if (!s) {
      plan.missing.push(id);
      continue;
    }
    const isOn = s.announced === true;
    if (announce) {
      if (isOn && s.unlisted !== true) plan.unchanged.push(s);
      else plan.writes.push({ id, announced: true, unlisted: false, stampAnnouncedAt: !isOn });
    } else if (!isOn) {
      plan.unchanged.push(s);
    } else {
      plan.writes.push({ id, announced: false });
    }
  }
  return plan;
}

/** The sentence the screen shows after a bulk announce or un-announce. */
export function announceSummary(plan: AnnouncePlan, announce: boolean): string {
  const n = plan.writes.length;
  const people = (k: number) => (k === 1 ? 'speaker' : 'speakers');
  const done = announce
    ? `Announced ${n} ${people(n)} on the website.`
    : `Took ${n} ${people(n)} off the announced list.`;
  const same = plan.unchanged.length
    ? ` ${plan.unchanged.length} ${people(plan.unchanged.length)} already ${announce ? 'announced' : 'not announced'}.`
    : '';
  const gone = plan.missing.length ? ` ${plan.missing.length} no longer on the list.` : '';
  const after = !announce && n > 0 ? ' Anyone on a published session still shows on the website.' : '';
  return `${done}${same}${gone}${after}`;
}
