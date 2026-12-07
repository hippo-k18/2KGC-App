import { describe, expect, it } from 'vitest';

import { FIXTURE_ROOMS, FIXTURE_SESSIONS } from '@/data/demo/agenda';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { VENUE, type VenuePlan } from '@/data/demo/venue';
import {
  boundsOf,
  buildGraph,
  clampOffset,
  classifyTurn,
  distance,
  frameFor,
  unionRect,
  occupantIndex,
  placeById,
  placeIdForBooth,
  placeIdForRoom,
  planGraph,
  resolveStart,
  routeTo,
  searchPlaces,
  sessionInRoom,
  shortestPath,
  turnAngle,
  unitsToMetres,
  walkingMinutes,
} from '@/lib/venue/route-core';

/**
 * A square with one diagonal, plus an island:
 *
 *   a ---- b
 *   |    / |
 *   |  /   |
 *   d ---- c        e (no edges)
 */
const TINY = buildGraph(
  [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 10, y: 0 },
    { id: 'c', x: 10, y: 10 },
    { id: 'd', x: 0, y: 10 },
    { id: 'e', x: 50, y: 50 },
  ],
  [
    ['a', 'b'],
    ['b', 'c'],
    ['c', 'd'],
    ['d', 'a'],
    ['b', 'd'],
  ],
);

describe('shortestPath on a tiny graph', () => {
  it('takes the diagonal when it is shorter', () => {
    const r = shortestPath(TINY, ['a'], ['c'])!;
    expect(r.length).toBe(20);
    const viaDiagonal = shortestPath(TINY, ['b'], ['d'])!;
    expect(viaDiagonal.nodes).toEqual(['b', 'd']);
    expect(viaDiagonal.length).toBeCloseTo(Math.hypot(10, 10));
  });

  it('picks the nearest of several targets and sources', () => {
    expect(shortestPath(TINY, ['a'], ['c', 'b'])!.nodes).toEqual(['a', 'b']);
    expect(shortestPath(TINY, ['c', 'a'], ['b'])!.length).toBe(10);
  });

  it('returns a zero-length path when already there', () => {
    expect(shortestPath(TINY, ['a'], ['a'])).toEqual({ nodes: ['a'], length: 0 });
  });

  it('returns null when the target cannot be reached or does not exist', () => {
    expect(shortestPath(TINY, ['a'], ['e'])).toBeNull();
    expect(shortestPath(TINY, ['a'], ['nope'])).toBeNull();
    expect(shortestPath(TINY, ['nope'], ['a'])).toBeNull();
  });

  it('refuses an edge to a node that does not exist', () => {
    expect(() => buildGraph([{ id: 'a', x: 0, y: 0 }], [['a', 'z']])).toThrow();
  });
});

describe('the floor plan', () => {
  const graph = planGraph();

  it('has unique place and node ids, and every door is a node', () => {
    const placeIds = VENUE.places.map((p) => p.id);
    expect(new Set(placeIds).size).toBe(placeIds.length);
    const nodeIds = VENUE.nodes.map((n) => n.id);
    expect(new Set(nodeIds).size).toBe(nodeIds.length);
    for (const p of VENUE.places) {
      expect(p.doors.length).toBeGreaterThan(0);
      for (const d of p.doors) expect(graph.nodes.has(d)).toBe(true);
    }
  });

  it('reaches every place from the main entrance', () => {
    for (const p of VENUE.places) {
      expect(routeTo('entrance', p.id), p.id).not.toBeNull();
    }
  });

  it('starts every start point on a real node', () => {
    for (const s of VENUE.startPoints) {
      expect(graph.nodes.has(s.node), s.id).toBe(true);
      expect(resolveStart(s.id)).not.toBeNull();
    }
  });

  it('has every sample room on it', () => {
    for (const room of FIXTURE_ROOMS) {
      expect(placeById(room.id)?.name, room.id).toBe(room.name);
    }
  });

  it('has every sample sponsor and exhibitor booth on it', () => {
    for (const s of FIXTURE_SPONSORS.filter((x) => x.exhibitor)) {
      expect(placeIdForBooth(s.boothLocation), s.id).not.toBeNull();
    }
    for (const e of FIXTURE_EXHIBITORS) expect(placeIdForBooth(e.boothNumber), e.id).not.toBeNull();
    const booths = VENUE.places.filter((p) => p.kind === 'booth').map((p) => p.id);
    expect(booths).toEqual(Array.from({ length: 18 }, (_, i) => `booth-${i + 1}`));
  });

  it('puts every booth inside the Expo Hall', () => {
    const hall = placeById('demo-room-expo')!.rect;
    for (const b of VENUE.places.filter((p) => p.kind === 'booth')) {
      expect(b.rect.x).toBeGreaterThan(hall.x);
      expect(b.rect.x + b.rect.w).toBeLessThan(hall.x + hall.w);
      expect(b.rect.y).toBeGreaterThan(hall.y);
      expect(b.rect.y + b.rect.h).toBeLessThan(hall.y + hall.h);
    }
  });

  it('maps every sample session to a place', () => {
    for (const s of FIXTURE_SESSIONS) expect(placeIdForRoom(s.roomId, s.roomName), s.id).not.toBeNull();
  });
});

describe('routes on the floor plan', () => {
  const graph = planGraph();

  it('is a connected walk from the start door to a door of the destination', () => {
    const r = routeTo('entrance', 'booth-12')!;
    expect(r.nodes[0]).toBe('d-entrance');
    expect(r.nodes[r.nodes.length - 1]).toBe('d-booth-12');
    for (let i = 1; i < r.nodes.length; i++) {
      const linked = graph.adj.get(r.nodes[i - 1])!.some((e) => e.to === r.nodes[i]);
      expect(linked, `${r.nodes[i - 1]} -> ${r.nodes[i]}`).toBe(true);
    }
    const sum = r.points.slice(1).reduce((t, p, i) => t + distance(r.points[i], p), 0);
    expect(r.lengthUnits).toBeCloseTo(sum);
  });

  it('uses the nearer of the Main Stage doors', () => {
    // From the east end of the corridor the east door is 180 units closer.
    expect(routeTo('demo-room-bryant', 'demo-room-main')!.nodes.at(-1)).toBe('d-main-e');
    expect(routeTo('restrooms-west', 'demo-room-main')!.nodes).toContain('d-expo-s');
  });

  it('goes through the hall, not round it, from the lobby to booth 15', () => {
    // Hand-checked: lobby door (315,560), up to the south aisle, one column
    // west, then booth 15's front at (251,525): 30 + 18 + 64 + 17. Any route
    // by the north or east doors is several times longer.
    const r = routeTo('sign-c', 'booth-15')!;
    expect(r.nodes).toEqual(['l-expo', 'd-expo-s', 'a3-4', 'a3-3', 'd-booth-15']);
    expect(r.lengthUnits).toBeCloseTo(30 + 18 + 64 + 17);
  });

  it('converts to metres and minutes', () => {
    expect(unitsToMetres(500)).toBe(50);
    expect(walkingMinutes(10)).toBe(1);
    expect(walkingMinutes(72)).toBe(1);
    expect(walkingMinutes(73)).toBe(2);
    const r = routeTo('entrance', 'demo-room-library')!;
    expect(r.metres).toBeCloseTo(r.lengthUnits / 10);
    expect(r.minutes).toBe(walkingMinutes(r.metres));
  });

  it('returns null for an unknown start or place', () => {
    expect(routeTo('nowhere', 'booth-1')).toBeNull();
    expect(routeTo('entrance', 'nowhere')).toBeNull();
  });

  it('returns null when a plan cannot reach the place', () => {
    const island: VenuePlan = {
      ...VENUE,
      nodes: [...VENUE.nodes, { id: 'island', x: 990, y: 670 }],
      places: [
        ...VENUE.places,
        { id: 'shed', name: 'Shed', kind: 'service', rect: { x: 980, y: 660, w: 10, h: 10 }, description: '', doors: ['island'] },
      ],
    };
    expect(routeTo('entrance', 'shed', island)).toBeNull();
  });

  it('starts from the default entrance when no start is given', () => {
    expect(routeTo(undefined, 'booth-1')!.from.id).toBe('entrance');
    expect(routeTo('node:a2-4', 'booth-1')!.from.name).toBe('Your spot');
  });
});

describe('directions text', () => {
  it('names turns by the side, with y growing downwards', () => {
    const east = { x: 1, y: 0 };
    expect(classifyTurn(turnAngle(east, { x: 0, y: 1 }))).toBe('right');
    expect(classifyTurn(turnAngle(east, { x: 0, y: -1 }))).toBe('left');
    expect(classifyTurn(turnAngle(east, { x: 1, y: 0.1 }))).toBe('straight');
    expect(classifyTurn(turnAngle(east, { x: 1, y: 1 }))).toBe('slight-right');
  });

  it('walks from the entrance to the Main Stage', () => {
    const r = routeTo('entrance', 'demo-room-main')!;
    expect(r.steps.map((s) => s.text)).toEqual([
      'From Main entrance, walk 35 m.',
      'Turn left and walk 35 m, past Bryant Room on your right.',
      'Main Stage is on your right.',
    ]);
  });

  it('folds leaving a room into the first turn and mentions booths passed', () => {
    const r = routeTo('demo-room-bryant', 'booth-3')!;
    expect(r.steps[0].text).toBe('Leave Bryant Room, turn right and walk 15 m.');
    expect(r.steps[1].text).toBe('Turn left into the Expo Hall and walk 10 m.');
    expect(r.steps.at(-1)!.text).toBe('Booth 3 is on your right.');
  });

  it('uses the labeller for booths', () => {
    const occ = occupantIndex(FIXTURE_SPONSORS, FIXTURE_EXHIBITORS);
    const label = (p: { id: string; name: string }) =>
      occ[p.id]?.length ? `${p.name} (${occ[p.id][0].name})` : p.name;
    const r = routeTo('entrance', 'booth-12', VENUE, label)!;
    expect(r.steps.at(-1)!.text).toBe('Booth 12 (Graphwell Systems) is on your right.');
  });

  it('mentions places passed on the correct side', () => {
    const r = routeTo('registration', 'restrooms-east')!;
    expect(r.steps[0].text).toBe(
      'Leave Registration desk, turn right and walk 40 m, past Main entrance and Info desk on your right.',
    );
  });

  it('says you are there when you are', () => {
    const r = routeTo('entrance', 'entrance')!;
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0].turn).toBe('arrive');
  });

  it('ends every route with an arrival line and has no dashes', () => {
    for (const s of VENUE.startPoints) {
      for (const p of VENUE.places) {
        const r = routeTo(s.id, p.id)!;
        expect(r.steps.at(-1)!.turn).toBe('arrive');
        for (const step of r.steps) expect(step.text).not.toMatch(/[–—]/);
      }
    }
  });
});

describe('booths and rooms', () => {
  it('reads a booth in the ways people write it', () => {
    expect(placeIdForBooth('12')).toBe('booth-12');
    expect(placeIdForBooth('Booth 12')).toBe('booth-12');
    expect(placeIdForBooth('booth12')).toBe('booth-12');
    expect(placeIdForBooth('B12')).toBe('booth-12');
    expect(placeIdForBooth('#7')).toBe('booth-7');
    expect(placeIdForBooth(' 03 ')).toBe('booth-3');
  });

  it('refuses booths that are not on the plan', () => {
    expect(placeIdForBooth('19')).toBeNull();
    expect(placeIdForBooth('Hall B')).toBeNull();
    expect(placeIdForBooth('')).toBeNull();
    expect(placeIdForBooth(undefined)).toBeNull();
  });

  it('resolves a room by id, then by name, else null', () => {
    expect(placeIdForRoom('demo-room-bryant', 'Anything')).toBe('demo-room-bryant');
    expect(placeIdForRoom('real-room-id', '  main   STAGE ')).toBe('demo-room-main');
    expect(placeIdForRoom(undefined, 'VEEC Classroom 3')).toBeNull();
    expect(placeIdForRoom(undefined, undefined)).toBeNull();
    // A booth is not a room, even when a room is named like one.
    expect(placeIdForRoom(undefined, 'Booth 4')).toBeNull();
  });

  it('indexes who is at each booth', () => {
    const occ = occupantIndex(FIXTURE_SPONSORS, FIXTURE_EXHIBITORS);
    expect(occ['booth-12']).toEqual([{ kind: 'sponsor', id: 'demo-spn-graphwell', name: 'Graphwell Systems' }]);
    expect(occ['booth-3'][0].kind).toBe('exhibitor');
    // Two sample sponsors have no stand (T523), so two booths stand empty.
    expect(Object.keys(occ)).toHaveLength(16);
  });
});

describe('searchPlaces', () => {
  const occ = occupantIndex(FIXTURE_SPONSORS, FIXTURE_EXHIBITORS);
  const ids = (q: string) => searchPlaces(q, occ).map((h) => h.place.id);

  it('finds a booth by number first', () => {
    expect(ids('12')[0]).toBe('booth-12');
    expect(ids('booth 12')[0]).toBe('booth-12');
    expect(ids('B12')[0]).toBe('booth-12');
  });

  it('finds by name, keyword and kind', () => {
    expect(ids('main')[0]).toBe('demo-room-main');
    expect(ids('library')[0]).toBe('demo-room-library');
    expect(ids('toilet')).toEqual(expect.arrayContaining(['restrooms-west', 'restrooms-east']));
    expect(ids('coffee')[0]).toBe('coffee-bar');
  });

  it('finds a booth by who is there', () => {
    const hit = searchPlaces('graphwell', occ)[0];
    expect(hit.place.id).toBe('booth-12');
    expect(hit.via).toBe('Graphwell Systems');
  });

  it('returns nothing for an empty query', () => {
    expect(searchPlaces('  ', occ)).toEqual([]);
  });
});

describe('sessionInRoom', () => {
  const at = (ms: number) => ({ toMillis: () => ms });
  const sessions = [
    { id: 'a', title: 'A', roomId: 'demo-room-bryant', startsAt: at(100), endsAt: at(200) },
    { id: 'b', title: 'B', roomName: 'Bryant Room', startsAt: at(300), endsAt: at(400) },
    { id: 'c', title: 'C', roomId: 'demo-room-bryant', startsAt: at(250), endsAt: at(260), status: 'cancelled' },
    { id: 'd', title: 'D', roomId: 'demo-room-main', startsAt: at(150), endsAt: at(500) },
  ];

  it('prefers what is on now, then the next one', () => {
    expect(sessionInRoom(sessions, 'demo-room-bryant', 150)).toEqual({ session: sessions[0], live: true });
    expect(sessionInRoom(sessions, 'demo-room-bryant', 220)).toEqual({ session: sessions[1], live: false });
    expect(sessionInRoom(sessions, 'demo-room-bryant', 500)).toBeNull();
  });
});

describe('framing a long route above the directions panel', () => {
  // An iPhone map view with the directions panel over its lower half: only
  // the top strip shows the floor.
  const viewW = 402;
  const viewH = 660;
  const visibleH = viewH - 400;
  const fit = Math.min(viewW / VENUE.width, viewH / VENUE.height);
  const route = routeTo('entrance', 'demo-room-bryant');

  const frameAndClamp = (clampH: number) => {
    if (!route) throw new Error('no route from the entrance to the Bryant Room');
    const f = frameFor(unionRect(boundsOf(route.points), route.to.rect), viewW, visibleH, 50, VENUE, fit * 3);
    return {
      scale: f.scale,
      x: clampOffset(f.x, f.scale, viewW, VENUE.width),
      y: clampOffset(f.y, f.scale, clampH, VENUE.height),
    };
  };
  const allVisible = (f: { scale: number; x: number; y: number }) =>
    [
      ...route!.points,
      { x: route!.to.rect.x, y: route!.to.rect.y },
      { x: route!.to.rect.x + route!.to.rect.w, y: route!.to.rect.y + route!.to.rect.h },
    ].every((p) => {
      const sx = f.x + p.x * f.scale;
      const sy = f.y + p.y * f.scale;
      return sx >= 0 && sx <= viewW && sy >= 0 && sy <= visibleH;
    });

  it('runs most of the floor north to south', () => {
    expect(route).not.toBeNull();
    expect(boundsOf(route!.points).h).toBeGreaterThan(VENUE.height / 2);
  });

  it('unionRect holds both rects', () => {
    expect(unionRect({ x: 0, y: 10, w: 5, h: 5 }, { x: 3, y: 0, w: 10, h: 4 })).toEqual({ x: 0, y: 0, w: 13, h: 15 });
  });

  it('shows the whole route and the Bryant Room when the clamp uses the uncovered strip', () => {
    expect(allVisible(frameAndClamp(visibleH))).toBe(true);
  });

  it('loses part of them under the panel when the clamp uses the whole view (the old bug)', () => {
    expect(allVisible(frameAndClamp(viewH))).toBe(false);
  });

  it('leaves an offset alone when the middle of the view is already over the floor', () => {
    expect(clampOffset(-20, 0.4, 310, 680)).toBe(-20);
    expect(clampOffset(500, 0.4, 310, 680)).toBe(155);
    expect(clampOffset(-500, 0.4, 310, 680)).toBeCloseTo(155 - 272);
  });
});
