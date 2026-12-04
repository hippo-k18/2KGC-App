/**
 * "Your network" on Me: you in the middle, your interests around you, and the
 * people you share them with (or saved, or wrote to) on the outside.
 *
 * Pure, like `graph-avatar-core.ts`, so the choice of who appears and where is
 * pinned by `network-core.test.ts` and the component only paints it.
 */

export interface NetworkPerson {
  uid: string;
  interests?: readonly string[];
  /** Saved or messaged: placed before people who only share an interest. */
  close?: boolean;
}

export interface NetworkModel {
  interests: string[];
  people: { uid: string; links: number[] }[];
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Who and what to draw. People who are close come first, then the rest in the
 * order given (the suggestions' ranking). Each person links to at most two of
 * the interests on show; with none in common they link to you directly.
 */
export function networkModel(
  myInterests: readonly string[],
  candidates: readonly NetworkPerson[],
  maxInterests = 5,
  maxPeople = 6,
): NetworkModel {
  const seen = new Set<string>();
  const ordered = [
    ...candidates.filter((p) => p.close),
    ...candidates.filter((p) => !p.close),
  ].filter((p) => (seen.has(p.uid) ? false : (seen.add(p.uid), true)));

  // Interests most shared with the people on offer come first.
  const firstSpelling = new Map<string, string>();
  for (const i of myInterests) if (i.trim() && !firstSpelling.has(norm(i))) firstSpelling.set(norm(i), i);
  const mine = [...firstSpelling.values()];
  const shareCount = (i: string) =>
    ordered.filter((p) => (p.interests ?? []).some((x) => norm(x) === norm(i))).length;
  const interests = mine
    .map((i, idx) => ({ i, idx, n: shareCount(i) }))
    .sort((a, b) => b.n - a.n || a.idx - b.idx)
    .slice(0, maxInterests)
    .map((x) => x.i);
  const index = new Map(interests.map((i, idx) => [norm(i), idx]));

  const people = ordered.slice(0, maxPeople).map((p) => ({
    uid: p.uid,
    links: [...new Set((p.interests ?? []).map((x) => index.get(norm(x))).filter((x): x is number => x !== undefined))]
      .sort((a, b) => a - b)
      .slice(0, 2),
  }));
  return { interests, people };
}

export interface Pt {
  x: number;
  y: number;
}

export interface NetworkLayout {
  me: Pt;
  interests: Pt[];
  people: Pt[];
  /** In drawing order: you to interests, then interests (or you) to people. */
  edges: { from: Pt; to: Pt; kind: 'interest' | 'person' }[];
}

/**
 * Interests on an inner ellipse, people on an outer one. A person sits at the
 * slot nearest the average angle of the interests they link to, so the links
 * stay short and rarely cross.
 */
export function networkLayout(
  model: NetworkModel,
  width: number,
  height: number,
  /** Half the size of a person node, kept clear of the edges. */
  personRadius = 15,
): NetworkLayout {
  const me = { x: width / 2, y: height / 2 };
  const ni = model.interests.length;
  const np = model.people.length;
  const at = (angle: number, rx: number, ry: number): Pt => ({
    x: me.x + Math.cos(angle) * rx,
    y: me.y + Math.sin(angle) * ry,
  });

  const outerRx = Math.max(0, width / 2 - personRadius - 4);
  const outerRy = Math.max(0, height / 2 - personRadius - 4);
  const innerRx = Math.min(outerRx * 0.58, width * 0.27);
  const innerRy = outerRy * 0.56;

  const start = -Math.PI / 2;
  const interestAngles = model.interests.map((_, i) => start + (i * 2 * Math.PI) / Math.max(1, ni));
  const interests = interestAngles.map((a) => at(a, innerRx, innerRy));

  // Preferred angle per person: the circular mean of their links' angles.
  const preferred = model.people.map((p, k) => {
    if (!p.links.length) return start + ((k + 0.5) * 2 * Math.PI) / Math.max(1, np);
    const sx = p.links.reduce((s, l) => s + Math.cos(interestAngles[l]), 0);
    const sy = p.links.reduce((s, l) => s + Math.sin(interestAngles[l]), 0);
    return Math.atan2(sy, sx);
  });
  // Slots between the interests, so a person never sits right behind one.
  const offset = ni ? Math.PI / Math.max(ni, np) : 0;
  const slots = Array.from({ length: np }, (_, k) => start + offset + (k * 2 * Math.PI) / Math.max(1, np));
  const angleGap = (a: number, b: number) => {
    const d = Math.abs(a - b) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d);
  };
  // Try every rotation of the slots against people sorted by angle; keep the closest.
  const byAngle = model.people.map((_, k) => k).sort((a, b) => norm2pi(preferred[a]) - norm2pi(preferred[b]));
  const sortedSlots = slots.map((s, k) => ({ s: norm2pi(s), k })).sort((a, b) => a.s - b.s);
  let bestShift = 0;
  let bestCost = Infinity;
  for (let shift = 0; shift < np; shift++) {
    let cost = 0;
    for (let j = 0; j < np; j++) cost += angleGap(preferred[byAngle[j]], sortedSlots[(j + shift) % np].s);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      bestShift = shift;
    }
  }
  const people: Pt[] = new Array(np);
  for (let j = 0; j < np; j++) {
    people[byAngle[j]] = at(sortedSlots[(j + bestShift) % np].s, outerRx, outerRy);
  }

  const edges: NetworkLayout['edges'] = [
    ...interests.map((to) => ({ from: me, to, kind: 'interest' as const })),
    ...model.people.flatMap((p, k) =>
      p.links.length
        ? p.links.map((l) => ({ from: interests[l], to: people[k], kind: 'person' as const }))
        : [{ from: me, to: people[k], kind: 'person' as const }],
    ),
  ];
  return { me, interests, people, edges };
}

function norm2pi(a: number): number {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}
