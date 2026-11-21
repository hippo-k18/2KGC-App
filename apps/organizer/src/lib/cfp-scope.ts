import 'server-only';

import { COLLECTIONS, EVENT_ID, type CallDoc } from '@kgc/shared';
import { CFP_SESSION_TYPES, typeLabel } from '@kgc/scripts/src/lib/cfp-core';
import { db } from './firestore';
import { inCfpScope, isDocId, splitScopeKey, trackKey, typeKey, type CfpScope } from './team-core';

/**
 * What a track owner can be given, and what each key is called (T446).
 *
 * The session types every call of the event offers come first, labelled the
 * way the call labels them ("Presentation Talks & Keynotes"), since that is
 * what the live call calls its tracks. Real tracks follow only when some call
 * asks the submitter for one; otherwise a track would own nothing.
 */
export interface ScopeOption {
  key: string;
  kind: 'type' | 'track';
  label: string;
}

/** Throws on a failed read, so a caller cannot mistake an outage for "nothing to offer". */
export async function cfpScopeOptions(): Promise<ScopeOption[]> {
  const [calls, tracks] = await Promise.all([
    db().collection(COLLECTIONS.calls).where('eventId', '==', EVENT_ID).get(),
    db().collection(COLLECTIONS.tracks).where('eventId', '==', EVENT_ID).get(),
  ]);
  const offered = new Set<string>();
  let askTrack = false;
  for (const d of calls.docs) {
    const c = d.data() as CallDoc;
    for (const t of c.sessionTypes ?? []) offered.add(t);
    if (c.askTrack) askTrack = true;
  }
  const order = CFP_SESSION_TYPES.map((t) => t.id as string);
  const types = [...offered].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const out: ScopeOption[] = types.map((t) => ({ key: typeKey(t), kind: 'type', label: typeLabel(t) }));
  if (askTrack) {
    const named = tracks.docs
      .map((d) => ({ id: d.id, name: String(d.get('name') ?? d.id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const t of named) out.push({ key: trackKey(t.id), kind: 'track', label: t.name });
  }
  return out;
}

/** A key's name for a screen. A key nothing offers any more says so. */
export function scopeLabel(key: string, options: readonly ScopeOption[], trackNames?: ReadonlyMap<string, string>): string {
  const known = options.find((o) => o.key === key);
  if (known) return known.label;
  const k = splitScopeKey(key);
  if (k?.kind === 'type') return typeLabel(k.id);
  if (k?.kind === 'track' && trackNames?.get(k.id)) return trackNames.get(k.id)!;
  return 'a deleted track';
}

/**
 * May the signed-in person act on these submissions? Reads each one's track and
 * session type (T446).
 * A submission that does not exist is out of scope too, so a track owner
 * cannot tell an id that is missing from one that belongs to another track.
 */
export async function submissionsInScope(
  scope: CfpScope,
  ids: readonly string[],
): Promise<boolean> {
  if (scope === null) return true;
  // An id that is not a plain document id (empty, or with a slash that would
  // address some other document) is refused rather than read.
  if (!ids.every(isDocId)) return false;
  if (ids.length === 0) return true;
  const refs = [...new Set(ids)].map((id) => db().collection(COLLECTIONS.submissions).doc(id));
  const snaps = await db().getAll(...refs);
  return snaps.every(
    (s) =>
      s.exists &&
      s.get('eventId') === EVENT_ID &&
      inCfpScope(scope, {
        trackId: s.get('trackId') as string | undefined,
        sessionType: s.get('sessionType') as string | undefined,
      }),
  );
}
