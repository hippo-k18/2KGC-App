/**
 * The booth passport: which stands on the floor this attendee has visited.
 *
 * Stamps are on the server since T566 (`passport.ts`; the Demo Conference
 * keeps them on the phone). They are keyed by
 * the sponsor or exhibitor id, not the booth number, because a booth can be
 * reassigned between the floor plan being drawn and the doors opening, and a
 * stamp is a visit to a company. A stamp whose company is no longer listed is
 * kept but not counted, so a removed sponsor cannot leave somebody at
 * "19 of 18".
 *
 * Pure, so the arithmetic and the wording are tested without a renderer.
 */

/** One stand that can be stamped. */
export interface PassportBooth {
  /** Sponsor or exhibitor id. */
  id: string;
  name: string;
  /** Booth number as printed on the floor, when there is one. */
  booth?: string;
}

export interface PassportProgress {
  visited: number;
  total: number;
  /** 0 to 1. Zero when there is nothing to visit. */
  fraction: number;
  complete: boolean;
  /** Booths still to visit, in booth order. */
  remaining: PassportBooth[];
}

/** Booth number order, numeric where possible, then by name. */
export function sortBooths<T extends PassportBooth>(booths: readonly T[]): T[] {
  return [...booths].sort((a, b) => {
    const na = Number(a.booth);
    const nb = Number(b.booth);
    const ha = a.booth != null && a.booth !== '' && Number.isFinite(na);
    const hb = b.booth != null && b.booth !== '' && Number.isFinite(nb);
    if (ha && hb && na !== nb) return na - nb;
    if (ha !== hb) return ha ? -1 : 1;
    return (a.booth ?? '').localeCompare(b.booth ?? '') || a.name.localeCompare(b.name);
  });
}

/**
 * Every stand once, by id. A company listed as both sponsor and exhibitor
 * (the same id in both lists) is one visit, not two.
 */
export function passportBooths(...lists: readonly (readonly PassportBooth[])[]): PassportBooth[] {
  const byId = new Map<string, PassportBooth>();
  for (const list of lists) for (const b of list) if (!byId.has(b.id)) byId.set(b.id, b);
  return sortBooths([...byId.values()]);
}

export function passportProgress(
  booths: readonly PassportBooth[],
  stamped: ReadonlySet<string>,
): PassportProgress {
  const total = booths.length;
  const visited = booths.filter((b) => stamped.has(b.id)).length;
  return {
    visited,
    total,
    fraction: total ? visited / total : 0,
    complete: total > 0 && visited === total,
    remaining: sortBooths(booths.filter((b) => !stamped.has(b.id))),
  };
}

/** "4 of 18 booths visited". */
export function progressLabel(p: Pick<PassportProgress, 'visited' | 'total'>): string {
  return `${p.visited} of ${p.total} ${p.total === 1 ? 'booth' : 'booths'} visited`;
}

/**
 * One short line under the progress bar. Milestones are halfway and done;
 * anything finer reads as nagging.
 */
export function milestoneText(p: PassportProgress): string {
  if (p.total === 0) return 'No booths listed yet.';
  if (p.complete) return 'Every booth stamped. Nice work.';
  if (p.visited === 0) return 'Stamp a booth from its page when you visit.';
  const left = p.total - p.visited;
  if (p.visited * 2 >= p.total) return `Past halfway. ${left} to go.`;
  return `${left} ${left === 1 ? 'booth' : 'booths'} to go.`;
}
