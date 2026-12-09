/**
 * Routing on the venue floor plan: shortest walk, directions text, place
 * search, and the resolvers that turn a session's room or a sponsor's booth
 * into a place on the plan.
 *
 * Pure (no React Native), so `route-core.test.ts` pins it without a renderer.
 *
 * Scale: 1 plan unit = 0.1 m (`METRES_PER_UNIT`), the floor is 100 m by 68 m.
 * Walking pace is 1.2 m/s, 72 m a minute, which is a crowded corridor rather
 * than an empty one.
 */

import { VENUE, type PlaceKind, type Rect, type VenueNode, type VenuePlace, type VenuePlan } from '@/data/demo/venue';

export const METRES_PER_UNIT = 0.1;
export const WALK_METRES_PER_MINUTE = 72;

/** Turns gentler than this are walking straight on. */
const STRAIGHT_DEG = 25;
/** Up to this is a "slight" turn rather than a full one. */
const SLIGHT_DEG = 55;
/** A leg this short at the end is stepping through a door, not a walk. */
const DOOR_STUB_UNITS = 45;

// ── Graph ───────────────────────────────────────────────────────────────────

export interface Point {
  x: number;
  y: number;
}

export interface Graph {
  nodes: Map<string, VenueNode>;
  adj: Map<string, { to: string; w: number }[]>;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function buildGraph(nodes: VenueNode[], edges: [string, string][]): Graph {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, { to: string; w: number }[]>(nodes.map((n) => [n.id, []]));
  for (const [a, b] of edges) {
    const na = byId.get(a);
    const nb = byId.get(b);
    if (!na || !nb) throw new Error(`Edge ${a}-${b} names an unknown node`);
    const w = distance(na, nb);
    adj.get(a)!.push({ to: b, w });
    adj.get(b)!.push({ to: a, w });
  }
  return { nodes: byId, adj };
}

export interface PathResult {
  nodes: string[];
  /** In plan units. */
  length: number;
}

/**
 * Dijkstra from any of `from` to the nearest of `to`.
 *
 * Several sources and targets because places have several doors: the Main
 * Stage has two and the Expo Hall three, and the right one is whichever is
 * closer to where you are. The graph is about a hundred nodes, so a linear
 * scan for the next node is cheaper to read than a heap and fast enough.
 */
export function shortestPath(graph: Graph, from: string[], to: string[]): PathResult | null {
  const targets = new Set(to.filter((t) => graph.nodes.has(t)));
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (const f of from) if (graph.nodes.has(f)) dist.set(f, 0);
  if (!dist.size || !targets.size) return null;

  for (;;) {
    let cur: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (!done.has(id) && d < best) {
        best = d;
        cur = id;
      }
    }
    if (cur === null) return null;
    if (targets.has(cur)) {
      const path = [cur];
      while (prev.has(path[0])) path.unshift(prev.get(path[0])!);
      return { nodes: path, length: best };
    }
    done.add(cur);
    for (const { to: next, w } of graph.adj.get(cur) ?? []) {
      const nd = best + w;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        prev.set(next, cur);
      }
    }
  }
}

const graphCache = new WeakMap<VenuePlan, Graph>();

export function planGraph(plan: VenuePlan = VENUE): Graph {
  let g = graphCache.get(plan);
  if (!g) {
    g = buildGraph(plan.nodes, plan.edges);
    graphCache.set(plan, g);
  }
  return g;
}

// ── Places ──────────────────────────────────────────────────────────────────

export function placeById(id: string | null | undefined, plan: VenuePlan = VENUE): VenuePlace | null {
  if (!id) return null;
  return plan.places.find((p) => p.id === id) ?? null;
}

export function rectCenter(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The topmost place under a point. Booths sit inside the Expo Hall and win. */
export function placeAt(pt: Point, plan: VenuePlan = VENUE): VenuePlace | null {
  const hits = plan.places.filter(
    (p) => pt.x >= p.rect.x && pt.x <= p.rect.x + p.rect.w && pt.y >= p.rect.y && pt.y <= p.rect.y + p.rect.h,
  );
  if (!hits.length) return null;
  return hits.sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h)[0];
}

export function nearestNode(pt: Point, plan: VenuePlan = VENUE): VenueNode {
  let best = plan.nodes[0];
  let bd = Infinity;
  for (const n of plan.nodes) {
    const d = distance(n, pt);
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}

export const KIND_LABEL: Record<PlaceKind, string> = {
  stage: 'Stage',
  room: 'Session room',
  hall: 'Exhibit hall',
  booth: 'Booth',
  registration: 'Registration',
  food: 'Food and drink',
  restroom: 'Restrooms',
  entrance: 'Entrance',
  info: 'Information',
  service: 'Service',
  quiet: 'Quiet space',
};

/** Places a session can be in. */
export function isRoomKind(kind: PlaceKind): boolean {
  return kind === 'stage' || kind === 'room' || kind === 'hall';
}

// ── Start points ────────────────────────────────────────────────────────────

export interface ResolvedStart {
  id: string;
  name: string;
  /** Nodes the walk may begin from. */
  nodes: string[];
  /** The place you are in or at, which directions should not "pass". */
  placeId?: string;
}

/** Prefix for a spot tapped on the map that is not a place: `node:<id>`. */
export const NODE_START_PREFIX = 'node:';

/**
 * A start point id, a place id or a tapped spot to somewhere a walk can begin.
 * A place starts from all its doors, so leaving the Expo Hall uses the door
 * nearest where you are going.
 */
export function resolveStart(id: string | null | undefined, plan: VenuePlan = VENUE): ResolvedStart | null {
  const key = id || plan.defaultStart;
  if (key.startsWith(NODE_START_PREFIX)) {
    const nodeId = key.slice(NODE_START_PREFIX.length);
    if (!plan.nodes.some((n) => n.id === nodeId)) return null;
    return { id: key, name: 'Your spot', nodes: [nodeId] };
  }
  const place = placeById(key, plan);
  if (place) return { id: key, name: place.name, nodes: place.doors, placeId: place.id };
  const sp = plan.startPoints.find((s) => s.id === key);
  if (sp) return { id: key, name: sp.name, nodes: [sp.node] };
  return null;
}

// ── Directions ──────────────────────────────────────────────────────────────

export type StepTurn = 'start' | 'left' | 'right' | 'slight-left' | 'slight-right' | 'straight' | 'arrive';

export interface RouteStep {
  turn: StepTurn;
  text: string;
  /** Metres walked in this step, rounded. 0 for the arrival line. */
  metres: number;
  /** Where the step begins, for highlighting on the map. */
  at: Point;
}

export interface Route {
  from: ResolvedStart;
  to: VenuePlace;
  nodes: string[];
  points: Point[];
  lengthUnits: number;
  metres: number;
  minutes: number;
  steps: RouteStep[];
}

export function unitsToMetres(units: number): number {
  return units * METRES_PER_UNIT;
}

export function walkingMinutes(metres: number): number {
  return Math.max(1, Math.ceil(metres / WALK_METRES_PER_MINUTE));
}

/** Nearest 5 m, never below 5: an indoor walk is not measured to the metre. */
export function roundMetres(m: number): number {
  return Math.max(5, Math.round(m / 5) * 5);
}

/** Signed turn in degrees from heading a to heading b. Positive is right (y grows down). */
export function turnAngle(a: Point, b: Point): number {
  const cross = a.x * b.y - a.y * b.x;
  const dot = a.x * b.x + a.y * b.y;
  return (Math.atan2(cross, dot) * 180) / Math.PI;
}

export function classifyTurn(deg: number): StepTurn {
  const abs = Math.abs(deg);
  if (abs < STRAIGHT_DEG) return 'straight';
  const right = deg > 0;
  if (abs <= SLIGHT_DEG) return right ? 'slight-right' : 'slight-left';
  return right ? 'right' : 'left';
}

const TURN_WORDS: Record<StepTurn, string> = {
  start: 'Start',
  left: 'Turn left',
  right: 'Turn right',
  'slight-left': 'Bear left',
  'slight-right': 'Bear right',
  straight: 'Continue straight',
  arrive: 'Arrive',
};

/** Which side of a walker heading `dir` from `at` a point lies. */
export function sideOf(dir: Point, at: Point, pt: Point): 'left' | 'right' {
  const v = { x: pt.x - at.x, y: pt.y - at.y };
  return dir.x * v.y - dir.y * v.x >= 0 ? 'right' : 'left';
}

interface Leg {
  /** Index into the path of the first and last node. */
  start: number;
  end: number;
  length: number;
  dir: Point;
}

function legsOf(points: Point[]): Leg[] {
  const legs: Leg[] = [];
  for (let i = 1; i < points.length; i++) {
    const seg = { x: points[i].x - points[i - 1].x, y: points[i].y - points[i - 1].y };
    const len = Math.hypot(seg.x, seg.y);
    if (len === 0) continue;
    const last = legs[legs.length - 1];
    if (last && Math.abs(turnAngle(last.dir, seg)) < STRAIGHT_DEG) {
      last.end = i;
      last.length += len;
      continue;
    }
    legs.push({ start: i - 1, end: i, length: len, dir: { x: seg.x / len, y: seg.y / len } });
  }
  return legs;
}

/** Display name for a place, optionally with who is there: "Booth 12 (Graphwell Systems)". */
export type PlaceLabeler = (place: VenuePlace) => string;

const defaultLabel: PlaceLabeler = (p) => p.name;

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Turn a node path into spoken-style steps.
 *
 * The path is merged into legs (runs that bend less than 25 degrees), each leg
 * becomes one step named by the turn that begins it, and places whose door
 * opens onto a node the leg passes are mentioned on the side they are on. The
 * last leg, when it is only a door's width, becomes "X is on your right"
 * rather than a turn and a 5 m walk.
 */
export function buildSteps(
  plan: VenuePlan,
  path: string[],
  fromName: string,
  to: VenuePlace,
  opts: { fromPlaceId?: string; label?: PlaceLabeler } = {},
): RouteStep[] {
  const graph = planGraph(plan);
  const label = opts.label ?? defaultLabel;
  const points = path.map((id) => graph.nodes.get(id)!);
  const toName = label(to);
  if (points.length < 2) {
    return [{ turn: 'arrive', text: `You are at ${toName}.`, metres: 0, at: points[0] ?? rectCenter(to.rect) }];
  }

  // Places by door node, skipping where you start and where you are going.
  const atNode = new Map<string, VenuePlace[]>();
  for (const p of plan.places) {
    if (p.id === to.id || p.id === opts.fromPlaceId || p.kind === 'hall') continue;
    for (const d of p.doors) {
      const door = graph.nodes.get(d)!;
      for (const { to: n } of graph.adj.get(d) ?? []) {
        // A door counts where it opens onto the corridor node beside it.
        if (distance(door, graph.nodes.get(n)!) <= DOOR_STUB_UNITS) {
          atNode.set(n, [...(atNode.get(n) ?? []), p]);
        }
      }
      atNode.set(d, [...(atNode.get(d) ?? []), p]);
    }
  }

  const legs = legsOf(points);
  const steps: RouteStep[] = [];
  const mentioned = new Set<string>();

  const passing = (leg: Leg): string => {
    const seen: { name: string; side: 'left' | 'right' }[] = [];
    for (let i = leg.start + 1; i < leg.end; i++) {
      for (const p of atNode.get(path[i]) ?? []) {
        if (mentioned.has(p.id)) continue;
        mentioned.add(p.id);
        seen.push({ name: label(p), side: sideOf(leg.dir, points[i], rectCenter(p.rect)) });
      }
    }
    if (!seen.length) return '';
    // Two is enough to recognise a corridor; a list of six booths is noise.
    const first = seen.slice(0, 2);
    const sides = new Set(first.map((s) => s.side));
    const names = joinNames(first.map((s) => s.name));
    return sides.size === 1 ? `, past ${names} on your ${first[0].side}` : `, past ${names}`;
  };

  const landmarkAt = (idx: number): string => {
    const here = (atNode.get(path[idx]) ?? []).filter((p) => !mentioned.has(p.id));
    if (!here.length) return '';
    const pick = here.find((p) => p.kind !== 'booth') ?? here[0];
    mentioned.add(pick.id);
    return ` at ${label(pick)}`;
  };

  const halls = plan.places.filter((p) => p.kind === 'hall');
  const inside = (pt: Point, r: Rect) => pt.x > r.x && pt.x < r.x + r.w && pt.y > r.y && pt.y < r.y + r.h;
  /** " into the Expo Hall" when a leg crosses a hall's wall. */
  const throughHall = (leg: Leg): string => {
    const a = points[leg.start];
    const b = points[leg.end];
    for (const h of halls) {
      if (!inside(a, h.rect) && inside(b, h.rect)) return ` into the ${label(h)}`;
      if (inside(a, h.rect) && !inside(b, h.rect) && h.id !== to.id) return ` out of the ${label(h)}`;
    }
    return '';
  };

  legs.forEach((leg, i) => {
    const m = roundMetres(unitsToMetres(leg.length));
    const at = points[leg.start];
    const isLast = i === legs.length - 1;
    if (i === 0) {
      // Leaving a room through its door is a step of a metre or two; fold it
      // into the turn that follows rather than reading out "walk 5 m".
      if (legs.length > 1 && leg.length <= DOOR_STUB_UNITS && opts.fromPlaceId) {
        return;
      }
      steps.push({ turn: 'start', text: `From ${fromName}, walk ${m} m${throughHall(leg)}${passing(leg)}.`, metres: m, at });
      if (isLast) {
        steps.push({ turn: 'arrive', text: `You have arrived at ${toName}.`, metres: 0, at: points[points.length - 1] });
      }
      return;
    }
    const turn = classifyTurn(turnAngle(legs[i - 1].dir, leg.dir));
    if (isLast && leg.length <= DOOR_STUB_UNITS) {
      const side = turn === 'straight' ? null : turn.endsWith('left') ? 'left' : 'right';
      steps.push({
        turn: 'arrive',
        text: side ? `${toName} is on your ${side}.` : `${toName} is straight ahead.`,
        metres: 0,
        at,
      });
      return;
    }
    const lead =
      i === 1 && steps.length === 0
        ? `Leave ${fromName}, ${TURN_WORDS[turn].toLowerCase()}${throughHall(leg)}`
        : `${TURN_WORDS[turn]}${landmarkAt(leg.start)}${throughHall(leg)}`;
    steps.push({ turn, text: `${lead} and walk ${m} m${passing(leg)}.`, metres: m, at });
    if (isLast) {
      steps.push({ turn: 'arrive', text: `You have arrived at ${toName}.`, metres: 0, at: points[points.length - 1] });
    }
  });
  return steps;
}

/** The walk from a start point (or place, or tapped spot) to a place. */
export function routeTo(
  fromId: string | null | undefined,
  toPlaceId: string,
  plan: VenuePlan = VENUE,
  label?: PlaceLabeler,
): Route | null {
  const from = resolveStart(fromId, plan);
  const to = placeById(toPlaceId, plan);
  if (!from || !to) return null;
  const graph = planGraph(plan);
  const found = shortestPath(graph, from.nodes, to.doors);
  if (!found) return null;
  const metres = unitsToMetres(found.length);
  return {
    from,
    to,
    nodes: found.nodes,
    points: found.nodes.map((id) => {
      const n = graph.nodes.get(id)!;
      return { x: n.x, y: n.y };
    }),
    lengthUnits: found.length,
    metres,
    minutes: walkingMinutes(metres),
    steps: buildSteps(plan, found.nodes, from.name, to, { fromPlaceId: from.placeId, label }),
  };
}

// ── Booths, rooms and who is where ──────────────────────────────────────────

const BOOTH_RE = /^\s*(?:booth|b)?\s*(?:no\.?|#)?\s*(\d{1,3})\s*$/i;

/** "12", "Booth 12", "B12", "#12" to `booth-12`, when that booth is on the plan. */
export function placeIdForBooth(booth?: string | null, plan: VenuePlan = VENUE): string | null {
  if (!booth) return null;
  const m = BOOTH_RE.exec(booth);
  if (!m) return null;
  const id = `booth-${Number(m[1])}`;
  return plan.places.some((p) => p.id === id) ? id : null;
}

/**
 * A session's room to a place: the exact room id first (fixture sessions, and
 * a real plan keyed by room id), then the room name ignoring case and spacing.
 * Null when neither matches, and the caller hides its map link.
 */
export function placeIdForRoom(
  roomId?: string | null,
  roomName?: string | null,
  plan: VenuePlan = VENUE,
): string | null {
  if (roomId && plan.places.some((p) => p.id === roomId)) return roomId;
  const name = roomName?.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!name) return null;
  const hit = plan.places.find((p) => p.kind !== 'booth' && p.name.toLowerCase() === name);
  return hit ? hit.id : null;
}

export interface Occupant {
  kind: 'sponsor' | 'exhibitor';
  id: string;
  name: string;
}

/** Who is at each booth, from the sponsor and exhibitor lists (real or sample). */
export function occupantIndex(
  sponsors: { id: string; name: string; boothLocation?: string }[] | null | undefined,
  exhibitors: { id: string; name: string; boothNumber?: string }[] | null | undefined,
  plan: VenuePlan = VENUE,
): Record<string, Occupant[]> {
  const out: Record<string, Occupant[]> = {};
  const add = (placeId: string | null, o: Occupant) => {
    if (!placeId) return;
    const list = (out[placeId] ??= []);
    if (!list.some((x) => x.name.toLowerCase() === o.name.toLowerCase())) list.push(o);
  };
  for (const s of sponsors ?? []) add(placeIdForBooth(s.boothLocation, plan), { kind: 'sponsor', id: s.id, name: s.name });
  for (const e of exhibitors ?? []) add(placeIdForBooth(e.boothNumber, plan), { kind: 'exhibitor', id: e.id, name: e.name });
  return out;
}

// ── Search ──────────────────────────────────────────────────────────────────

export interface SearchHit {
  place: VenuePlace;
  /** Set when the match was on who is at the place, not its name. */
  via?: string;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Find places by name, kind, keyword, booth number ("12", "booth 12", "B12")
 * or by the sponsor or exhibitor at a booth.
 */
export function searchPlaces(
  query: string,
  occupants: Record<string, Occupant[]> = {},
  plan: VenuePlan = VENUE,
): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const scored: { hit: SearchHit; score: number }[] = [];
  const booth = placeIdForBooth(q, plan);

  for (const place of plan.places) {
    const name = place.name.toLowerCase();
    let score = 0;
    let via: string | undefined;
    if (place.id === booth) score = 100;
    else if (name === q) score = 90;
    else if (name.startsWith(q)) score = 80;
    else if (name.split(/[\s()]+/).some((w) => w.startsWith(q))) score = 70;
    else if (name.includes(q)) score = 60;
    else if ((place.keywords ?? []).some((k) => k.startsWith(q) || q.startsWith(k))) score = 50;
    else if (KIND_LABEL[place.kind].toLowerCase().includes(q)) score = 40;
    const who = (occupants[place.id] ?? []).find((o) => o.name.toLowerCase().includes(q));
    if (who && score < 75) {
      score = who.name.toLowerCase().startsWith(q) ? 75 : 65;
      via = who.name;
    }
    if (score) scored.push({ hit: { place, via }, score });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        // "main" means the Main Stage before the main entrance.
        Number(isRoomKind(b.hit.place.kind)) - Number(isRoomKind(a.hit.place.kind)) ||
        (a.hit.place.booth ?? 0) - (b.hit.place.booth ?? 0) || a.hit.place.name.localeCompare(b.hit.place.name),
    )
    .map((s) => s.hit);
}

// ── Sessions in a room ──────────────────────────────────────────────────────

interface Stamp {
  toMillis(): number;
}

export interface RoomSessionLike {
  id: string;
  title: string;
  roomId?: string;
  roomName?: string;
  startsAt?: Stamp | null;
  endsAt?: Stamp | null;
  status?: string;
}

/** What is on in a room now, or else next, for the place card. */
export function sessionInRoom<T extends RoomSessionLike>(
  sessions: T[] | null | undefined,
  placeId: string,
  now: number,
  plan: VenuePlan = VENUE,
): { session: T; live: boolean } | null {
  let next: T | null = null;
  for (const s of sessions ?? []) {
    if (s.status === 'cancelled' || !s.startsAt || !s.endsAt) continue;
    if (placeIdForRoom(s.roomId, s.roomName, plan) !== placeId) continue;
    const start = s.startsAt.toMillis();
    if (start <= now && now < s.endsAt.toMillis()) return { session: s, live: true };
    if (start > now && (!next || start < next.startsAt!.toMillis())) next = s;
  }
  return next ? { session: next, live: false } : null;
}

// ── Framing ─────────────────────────────────────────────────────────────────

export interface Frame {
  scale: number;
  /** Screen offset of plan (0, 0). */
  x: number;
  y: number;
}

/**
 * Scale and offset that fit `focus` (padded) into a view, centred, never
 * zoomed out past the whole plan.
 */
export function frameFor(
  focus: Rect,
  viewW: number,
  viewH: number,
  pad: number,
  plan: VenuePlan = VENUE,
  maxScale = Infinity,
): Frame {
  const fit = Math.min(viewW / plan.width, viewH / plan.height);
  const w = focus.w + pad * 2;
  const h = focus.h + pad * 2;
  const scale = Math.min(maxScale, Math.max(fit, Math.min(viewW / w, viewH / h)));
  const c = rectCenter(focus);
  return { scale, x: viewW / 2 - c.x * scale, y: viewH / 2 - c.y * scale };
}

/**
 * Keep the middle of a view over the floor however far it is dragged: the
 * offset of plan edge 0 along one axis, clamped for a view `view` long. For
 * the vertical axis of the map, `view` is the strip the bottom panel leaves
 * uncovered, not the whole view, or a route framed into that strip is pushed
 * down under the panel (T489, entrance to Bryant Room).
 */
export function clampOffset(t: number, scaleE: number, view: number, size: number): number {
  'worklet';
  return Math.min(view / 2, Math.max(view / 2 - size * scaleE, t));
}

/** The smallest rect holding both, for framing a route with its rooms. */
export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Bounding box of some points, for framing a route. */
export function boundsOf(points: Point[]): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
