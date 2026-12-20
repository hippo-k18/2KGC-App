/**
 * The sample floor plan of Jay Conference Bryant Park, used by the venue map.
 *
 * Invented: a single floor drawn in an abstract 1000 x 680 space. The real
 * venue has no plan the app can read (there is no floor plan collection a
 * client may open), so this bundle is the only plan there is, and the map hides
 * itself when the venue section's mode is `'real'`.
 *
 * Scale: 1 unit = 0.1 m, so the floor is 100 m by 68 m. `lib/venue/route-core.ts`
 * owns the conversion; keep the two in step if the plan is ever redrawn.
 *
 * Room place ids are the `FIXTURE_ROOMS` ids in `agenda.ts`, and booths
 * `booth-1` to `booth-18` carry the booth numbers used in `sponsors.ts`, so
 * every sample session and sample booth resolves to a place here.
 *
 * Layout, north at the top:
 *
 *   Main Stage | Bryant Room | Sixth Avenue Room | Library / Studio
 *   ------------------ north corridor -----------------------------
 *   Expo Hall (18 booths)          | spine | Coffee bar, Quiet room
 *                                  |       | Lunch hall
 *   ------------------ lobby: registration, entrance, info --------
 */

export type PlaceKind =
  | 'stage'
  | 'room'
  | 'hall'
  | 'booth'
  | 'registration'
  | 'food'
  | 'restroom'
  | 'entrance'
  | 'info'
  | 'service'
  | 'quiet';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VenuePlace {
  id: string;
  name: string;
  kind: PlaceKind;
  rect: Rect;
  description: string;
  /** Walkway node ids of this place's doors. Routes end at the nearest. */
  doors: string[];
  /** Extra search words: "toilet" finds the restrooms. */
  keywords?: string[];
  /** Booth number, for booths. */
  booth?: number;
  /** The `VenueFloor` id it is on. Absent means the plan's first floor. */
  floor?: string;
  /** Height in plan units, for the 3D map. Absent means `KIND_HEIGHT`. */
  height?: number;
}

/**
 * One storey. `elevation` is the floor's height above the street, in plan
 * units, so a second storey stacks above the first in the 3D map. Places,
 * nodes and edges are still one flat list: a place says which floor it is on,
 * and a stair is an edge between two floors' nodes.
 */
export interface VenueFloor {
  id: string;
  name: string;
  elevation: number;
  /** The storey's outline, drawn as its slab. */
  outline: Rect;
}

/**
 * Default heights per kind, in plan units (0.1 m). Not true to life: real
 * rooms are 3 to 5 m tall and would hide the corridors at a tilt, so they are
 * drawn low enough to read as blocks. The hall is a raised floor the booths
 * stand on.
 */
export const KIND_HEIGHT: Record<PlaceKind, number> = {
  stage: 34,
  room: 28,
  hall: 3,
  booth: 12,
  registration: 9,
  food: 20,
  restroom: 22,
  entrance: 5,
  info: 9,
  service: 9,
  quiet: 22,
};

export function placeHeight(p: VenuePlace): number {
  return p.height ?? KIND_HEIGHT[p.kind];
}

/** The base height of the place's floor. */
export function placeElevation(p: VenuePlace, plan: VenuePlan): number {
  const f = plan.floors.find((fl) => fl.id === p.floor) ?? plan.floors[0];
  return f ? f.elevation : 0;
}

export interface VenueNode {
  id: string;
  x: number;
  y: number;
}

/** A spot somebody can say they are standing at. */
export interface StartPoint {
  id: string;
  name: string;
  node: string;
  /** Where it is, for the chooser: "Lobby, by the doors". */
  hint: string;
}

export interface VenuePlan {
  name: string;
  /**
   * True for an invented plan. Every place that draws the plan, or gives
   * directions from it, says "Sample" while this is set (T611). Leave it off a
   * real floor plan and the label goes everywhere at once.
   */
  sample?: boolean;
  width: number;
  height: number;
  /** The building's outline, drawn as the floor. */
  floor: Rect;
  /** Storeys, lowest first. The sample has one. */
  floors: VenueFloor[];
  places: VenuePlace[];
  nodes: VenueNode[];
  /** Walkable connections, both ways. Length is the straight distance. */
  edges: [string, string][];
  startPoints: StartPoint[];
  /** The default start: the main entrance. */
  defaultStart: string;
  /** Floor labels that are not places. */
  labels: { text: string; x: number; y: number }[];
}

const nodes: VenueNode[] = [];
const edges: [string, string][] = [];

function node(id: string, x: number, y: number): string {
  nodes.push({ id, x, y });
  return id;
}

function chain(...ids: string[]) {
  for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1], ids[i]]);
}

// ── North corridor, y 240 to 290 ────────────────────────────────────────────
node('n-main-w', 110, 265);
node('n-main-e', 290, 265);
node('n-expo', 315, 265);
node('n-bryant', 480, 265);
node('n-spine', 625, 265);
node('n-sixth', 690, 265);
node('n-side', 795, 265);
node('n-studio', 890, 265);
chain('n-main-w', 'n-main-e', 'n-expo', 'n-bryant', 'n-spine', 'n-sixth', 'n-side', 'n-studio');

// The short side corridor up to the Library Room.
node('c-lib', 795, 80);
chain('n-side', 'c-lib');

// Room doors on the north corridor.
node('d-main-w', 110, 240);
node('d-main-e', 290, 240);
node('d-bryant', 480, 240);
node('d-sixth', 690, 240);
node('d-library', 810, 80);
node('d-studio', 890, 240);
chain('d-main-w', 'n-main-w');
chain('d-main-e', 'n-main-e');
chain('d-bryant', 'n-bryant');
chain('d-sixth', 'n-sixth');
chain('d-library', 'c-lib');
chain('d-studio', 'n-studio');

// ── Expo Hall, x 30 to 600, y 290 to 560 ────────────────────────────────────
// Three rows of six booths, split by a cross aisle at x 315. Each row faces the
// aisle below it. Aisle columns: west, three booth columns, cross, three booth
// columns, east.
const AISLE_X = [60, 123, 187, 251, 315, 379, 443, 507, 568];
const AISLE_Y = [382, 462, 542];
const ROW_TOP = [320, 400, 480];
const BOOTH_W = 56;
const BOOTH_H = 45;
/** Booth column (0 to 5) to aisle column index: skip the west and cross aisles. */
const BOOTH_COL = [1, 2, 3, 5, 6, 7];

node('h-t-w', 60, 305);
node('h-t-c', 315, 305);
node('h-t-e', 568, 305);
chain('h-t-w', 'h-t-c', 'h-t-e');
AISLE_Y.forEach((y, r) => {
  AISLE_X.forEach((x, c) => node(`a${r + 1}-${c}`, x, y));
  chain(...AISLE_X.map((_, c) => `a${r + 1}-${c}`));
});
// Only the west, cross and east aisles run north to south.
for (const c of [0, 4, 8]) {
  const top = c === 0 ? 'h-t-w' : c === 4 ? 'h-t-c' : 'h-t-e';
  chain(top, `a1-${c}`, `a2-${c}`, `a3-${c}`);
}

node('d-expo-n', 315, 290);
node('d-expo-e', 600, 462);
node('d-expo-s', 315, 560);
chain('n-expo', 'd-expo-n', 'h-t-c');
chain('a2-8', 'd-expo-e');
chain('a3-4', 'd-expo-s');

const booths: VenuePlace[] = [];
for (let n = 1; n <= 18; n++) {
  const r = Math.floor((n - 1) / 6);
  const col = BOOTH_COL[(n - 1) % 6];
  const cx = AISLE_X[col];
  const door = node(`d-booth-${n}`, cx, ROW_TOP[r] + BOOTH_H);
  chain(door, `a${r + 1}-${col}`);
  booths.push({
    id: `booth-${n}`,
    name: `Booth ${n}`,
    kind: 'booth',
    booth: n,
    rect: { x: cx - BOOTH_W / 2, y: ROW_TOP[r], w: BOOTH_W, h: BOOTH_H },
    description: 'Exhibitor booth in the Expo Hall.',
    doors: [door],
  });
}

// ── Spine and east block, x 600 to 970 ──────────────────────────────────────
node('s-east', 625, 400);
node('s-expo', 625, 462);
node('l-spine', 625, 590);
chain('n-spine', 's-east', 's-expo', 'l-spine');
chain('d-expo-e', 's-expo');

node('e-coffee', 740, 400);
node('e-quiet', 895, 400);
chain('s-east', 'e-coffee', 'e-quiet');
node('d-coffee', 740, 380);
node('d-quiet', 895, 380);
node('d-lunch-w', 740, 420);
node('d-lunch-e', 895, 420);
chain('d-coffee', 'e-coffee');
chain('d-quiet', 'e-quiet');
chain('d-lunch-w', 'e-coffee');
chain('d-lunch-e', 'e-quiet');

// ── Lobby, y 560 to 660 ─────────────────────────────────────────────────────
node('l-w', 130, 590);
node('l-expo', 315, 590);
node('l-reg', 485, 590);
node('l-info', 745, 590);
node('l-coat', 840, 590);
chain('l-w', 'l-expo', 'l-reg', 'l-spine', 'l-info', 'l-coat');
chain('d-expo-s', 'l-expo');

node('d-rr-w', 110, 590);
node('d-rr-e', 895, 590);
node('d-entrance', 625, 632);
node('d-reg', 485, 612);
node('d-info', 745, 612);
node('d-coat', 840, 612);
chain('d-rr-w', 'l-w');
chain('d-rr-e', 'l-coat');
chain('d-entrance', 'l-spine');
chain('d-reg', 'l-reg');
chain('d-info', 'l-info');
chain('d-coat', 'l-coat');

const places: VenuePlace[] = [
  {
    id: 'demo-room-main',
    name: 'Main Stage',
    kind: 'stage',
    rect: { x: 30, y: 30, w: 330, h: 210 },
    description: 'Keynotes and plenary sessions. 600 seats, two doors on the north corridor.',
    doors: ['d-main-w', 'd-main-e'],
    keywords: ['keynote', 'plenary', 'auditorium'],
  },
  {
    id: 'demo-room-bryant',
    name: 'Bryant Room',
    kind: 'room',
    rect: { x: 380, y: 30, w: 200, h: 210 },
    description: 'Breakout room, 180 seats.',
    doors: ['d-bryant'],
  },
  {
    id: 'demo-room-sixth',
    name: 'Sixth Avenue Room',
    kind: 'room',
    rect: { x: 600, y: 30, w: 180, h: 210 },
    description: 'Breakout room, 140 seats.',
    doors: ['d-sixth'],
    keywords: ['6th'],
  },
  {
    id: 'demo-room-library',
    name: 'Library Room',
    kind: 'room',
    rect: { x: 810, y: 30, w: 160, h: 100 },
    description: 'Small sessions and roundtables, 90 seats. Up the side corridor.',
    doors: ['d-library'],
  },
  {
    id: 'demo-room-studio',
    name: 'Workshop Studio',
    kind: 'room',
    rect: { x: 810, y: 140, w: 160, h: 100 },
    description: 'Hands-on workshops at tables, 60 seats. Bring a laptop.',
    doors: ['d-studio'],
    keywords: ['workshop'],
  },
  {
    id: 'demo-room-expo',
    name: 'Expo Hall',
    kind: 'hall',
    rect: { x: 30, y: 290, w: 570, h: 270 },
    description: 'Sponsor and exhibitor booths 1 to 18. Doors on the north corridor, the lobby and the east side.',
    doors: ['d-expo-n', 'd-expo-e', 'd-expo-s'],
    keywords: ['exhibitors', 'sponsors', 'booths', 'expo'],
  },
  ...booths,
  {
    id: 'coffee-bar',
    name: 'Coffee bar',
    kind: 'food',
    rect: { x: 665, y: 300, w: 150, h: 80 },
    description: 'Coffee, tea and snacks all day.',
    doors: ['d-coffee'],
    keywords: ['coffee', 'tea', 'snacks', 'drinks', 'break'],
  },
  {
    id: 'quiet-room',
    name: 'Quiet room',
    kind: 'quiet',
    rect: { x: 835, y: 300, w: 135, h: 80 },
    description: 'A calm room for a break, a call or prayer. Please keep voices down.',
    doors: ['d-quiet'],
    keywords: ['prayer', 'calm', 'rest', 'nursing'],
  },
  {
    id: 'lunch-hall',
    name: 'Lunch hall',
    kind: 'food',
    rect: { x: 665, y: 420, w: 305, h: 135 },
    description: 'Lunch is served here from 12:00. Vegetarian and allergy-free tables are marked.',
    doors: ['d-lunch-w', 'd-lunch-e'],
    keywords: ['lunch', 'food', 'dining', 'eat', 'breakfast'],
  },
  {
    id: 'restrooms-west',
    name: 'Restrooms (west)',
    kind: 'restroom',
    rect: { x: 30, y: 570, w: 80, h: 80 },
    description: 'Restrooms at the west end of the lobby, with an accessible stall.',
    doors: ['d-rr-w'],
    keywords: ['toilet', 'bathroom', 'washroom', 'wc', 'restroom'],
  },
  {
    id: 'restrooms-east',
    name: 'Restrooms (east)',
    kind: 'restroom',
    rect: { x: 895, y: 570, w: 75, h: 80 },
    description: 'Restrooms at the east end of the lobby, with an accessible stall.',
    doors: ['d-rr-e'],
    keywords: ['toilet', 'bathroom', 'washroom', 'wc', 'restroom'],
  },
  {
    id: 'entrance',
    name: 'Main entrance',
    kind: 'entrance',
    rect: { x: 575, y: 632, w: 100, h: 28 },
    description: 'The street doors on the south side.',
    doors: ['d-entrance'],
    keywords: ['entry', 'exit', 'door', 'street'],
  },
  {
    id: 'registration',
    name: 'Registration desk',
    kind: 'registration',
    rect: { x: 420, y: 612, w: 130, h: 30 },
    description: 'Pick up your badge here. Open from 7:30 each morning.',
    doors: ['d-reg'],
    keywords: ['badge', 'check in', 'check-in', 'tickets'],
  },
  {
    id: 'info-desk',
    name: 'Info desk',
    kind: 'info',
    rect: { x: 700, y: 612, w: 90, h: 30 },
    description: 'Questions, lost and found, and first aid.',
    doors: ['d-info'],
    keywords: ['help', 'lost', 'found', 'first aid', 'information'],
  },
  {
    id: 'coat-check',
    name: 'Coat check',
    kind: 'service',
    rect: { x: 800, y: 612, w: 80, h: 38 },
    description: 'Coats and bags, free for attendees.',
    doors: ['d-coat'],
    keywords: ['coats', 'bags', 'luggage', 'cloakroom'],
  },
];

export const VENUE: VenuePlan = {
  name: 'Jay Conference Bryant Park',
  sample: true,
  width: 1000,
  height: 680,
  floor: { x: 20, y: 20, w: 960, h: 640 },
  floors: [{ id: 'ground', name: 'Ground floor', elevation: 0, outline: { x: 20, y: 20, w: 960, h: 640 } }],
  places,
  nodes,
  edges,
  startPoints: [
    { id: 'entrance', name: 'Main entrance', node: 'd-entrance', hint: 'Street doors, south side' },
    { id: 'registration', name: 'Registration desk', node: 'd-reg', hint: 'Lobby' },
    { id: 'demo-room-main', name: 'Main Stage', node: 'd-main-e', hint: 'North corridor' },
    { id: 'demo-room-bryant', name: 'Bryant Room', node: 'd-bryant', hint: 'North corridor' },
    { id: 'demo-room-sixth', name: 'Sixth Avenue Room', node: 'd-sixth', hint: 'North corridor' },
    { id: 'demo-room-library', name: 'Library Room', node: 'd-library', hint: 'Side corridor' },
    { id: 'demo-room-studio', name: 'Workshop Studio', node: 'd-studio', hint: 'North corridor' },
    { id: 'demo-room-expo', name: 'Expo Hall', node: 'd-expo-s', hint: 'Lobby doors' },
    { id: 'sign-a', name: 'Sign A', node: 'n-main-e', hint: 'North corridor, outside Main Stage' },
    { id: 'sign-b', name: 'Sign B', node: 's-east', hint: 'East corridor, by the coffee bar' },
    { id: 'sign-c', name: 'Sign C', node: 'l-expo', hint: 'Lobby, outside the Expo Hall' },
    { id: 'sign-d', name: 'Sign D', node: 'a2-4', hint: 'Middle of the Expo Hall' },
  ],
  defaultStart: 'entrance',
  labels: [
    { text: 'Lobby', x: 250, y: 625 },
    { text: 'North corridor', x: 480, y: 265 },
  ],
};
