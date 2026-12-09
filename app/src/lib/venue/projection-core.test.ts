import { describe, expect, it } from 'vitest';

import { VENUE } from '@/data/demo/venue';
import {
  MAX_TILT,
  MIN_TILT,
  TILT_PER_POINT,
  tiltAfterDrag,
  applyFace,
  cameraFrame,
  clampAxis,
  DEFAULT_TILT,
  DEFAULT_YAW,
  fitInArea,
  clipSegment,
  compareBoxes,
  cumulativeLengths,
  faceSize,
  faceTransform,
  frameBounds,
  frameClearOf,
  hitTest,
  keepAnchor,
  paintOrder,
  project,
  projectedBounds,
  rsrMatrix,
  shade,
  svd2,
  unproject,
  walkDurationMs,
  walkerAt,
  wrapAngle,
  type Box,
  type Camera,
  type FaceKind,
} from '@/lib/venue/projection-core';
import { placeAt } from '@/lib/venue/route-core';
import { boxesOf, pivotOf, SLAB, topOf } from '@/lib/venue/scene-core';

const PIVOT = { x: 500, y: 340 };
const CAMS: Camera[] = [
  { yaw: 0, tilt: 0 },
  { yaw: -0.3, tilt: 0.85 },
  { yaw: 1.2, tilt: 0.5 },
  { yaw: 2.7, tilt: 1 },
  { yaw: -2.2, tilt: 0.3 },
];

describe('project / unproject', () => {
  it('is the identity at yaw 0, tilt 0', () => {
    expect(project(120, 80, 0, { yaw: 0, tilt: 0 }, PIVOT)).toEqual({ x: 120, y: 80 });
  });

  it('round-trips on any height plane', () => {
    for (const cam of CAMS) {
      for (const z of [0, 12, 40]) {
        const u = project(733, 211, z, cam, PIVOT);
        const p = unproject(u.x, u.y, z, cam, PIVOT);
        expect(p.x).toBeCloseTo(733, 6);
        expect(p.y).toBeCloseTo(211, 6);
      }
    }
  });

  it('shows height as an upward shift', () => {
    const cam = { yaw: 0.4, tilt: 0.8 };
    const a = project(300, 300, 0, cam, PIVOT);
    const b = project(300, 300, 30, cam, PIVOT);
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.y).toBeCloseTo(a.y - 30 * Math.sin(0.8), 9);
  });
});

describe('svd2', () => {
  it('rebuilds the matrix it was given', () => {
    const cases: [number, number, number, number][] = [
      [1, 0, 0, 1],
      [0.9, 0.2, -0.3, 0.6],
      [Math.cos(1), Math.sin(1) * 0.6, -Math.sin(1), Math.cos(1) * 0.6],
      [0.95, 0.1, 0, 0.7],
      [2, 0, 0, 0.5],
    ];
    for (const m of cases) {
      const back = rsrMatrix(svd2(...m));
      back.forEach((v, i) => expect(v).toBeCloseTo(m[i], 9));
    }
  });
});

describe('faces', () => {
  const box: Box = { x: 100, y: 60, w: 80, h: 50, z0: 0, height: 30 };
  const k = 1.7;
  const corners = (w: number, h: number) => [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ];

  it('two nested Views put each corner where the camera projects it', () => {
    for (const cam of CAMS.slice(1)) {
      const f = cameraFrame(cam);
      for (const kind of ['roof', 'ns', 'ew'] as FaceKind[]) {
        if (!f[kind].visible) continue;
        const t = faceTransform(kind, box, f, PIVOT, k);
        const size = faceSize(kind, box);
        const W = size.x * k;
        const H = size.y * k;
        // The face's corners in the plan, matching faceOrigin and the slot rules.
        const top = box.z0 + box.height;
        let world: [number, number, number][];
        if (kind === 'roof') {
          world = [
            [box.x, box.y, top],
            [box.x + box.w, box.y, top],
            [box.x, box.y + box.h, top],
            [box.x + box.w, box.y + box.h, top],
          ];
        } else if (kind === 'ns') {
          const y = f.south ? box.y + box.h : box.y;
          const [x0, x1] = f.south ? [box.x, box.x + box.w] : [box.x + box.w, box.x];
          world = [
            [x0, y, top],
            [x1, y, top],
            [x0, y, box.z0],
            [x1, y, box.z0],
          ];
        } else {
          const x = f.east ? box.x + box.w : box.x;
          const [y0, y1] = f.east ? [box.y + box.h, box.y] : [box.y, box.y + box.h];
          world = [
            [x, y0, top],
            [x, y1, top],
            [x, y0, box.z0],
            [x, y1, box.z0],
          ];
        }
        corners(W, H).forEach(([lx, ly], i) => {
          const got = applyFace(t, f[kind].rsr.beta, W, H, lx, ly);
          const want = project(world[i][0], world[i][1], world[i][2], cam, PIVOT);
          expect(got.x).toBeCloseTo(want.x * k, 6);
          expect(got.y).toBeCloseTo(want.y * k, 6);
        });
      }
    }
  });

  it('never mirrors a visible face', () => {
    for (let yaw = -3.1; yaw < 3.2; yaw += 0.25) {
      const f = cameraFrame({ yaw, tilt: 0.7 });
      for (const kind of ['roof', 'ns', 'ew'] as FaceKind[]) {
        if (f[kind].visible) expect(f[kind].rsr.sy).toBeGreaterThan(0);
      }
    }
  });

  it('hides the walls when looking straight down', () => {
    const f = cameraFrame({ yaw: 0.5, tilt: 0 });
    expect(f.ns.visible).toBe(false);
    expect(f.ew.visible).toBe(false);
    expect(f.roof.visible).toBe(true);
  });

  it('shows the south and west walls at the default camera', () => {
    const f = cameraFrame({ yaw: -0.3, tilt: 0.85 });
    expect(f.south).toBe(true);
    expect(f.east).toBe(false);
  });
});

describe('painter order', () => {
  const a: Box = { x: 0, y: 0, w: 10, h: 10, z0: 0, height: 10 };
  const south: Box = { x: 0, y: 20, w: 10, h: 10, z0: 0, height: 10 };
  const east: Box = { x: 20, y: 0, w: 10, h: 10, z0: 0, height: 10 };

  it('draws the far box first', () => {
    // Looking from the south: the south box is nearer.
    expect(compareBoxes(a, south, 0)).toBe(-1);
    expect(compareBoxes(south, a, 0)).toBe(1);
    // Turned half way round, north is nearer.
    expect(compareBoxes(a, south, Math.PI)).toBe(1);
    // From the east (yaw +90 deg), the east box is nearer.
    expect(compareBoxes(a, east, Math.PI / 2)).toBe(-1);
    expect(compareBoxes(a, east, -Math.PI / 2)).toBe(1);
  });

  it('draws a slab before what stands on it', () => {
    const slab: Box = { x: -5, y: -5, w: 50, h: 50, z0: 0, height: 2 };
    expect(compareBoxes(slab, a, 0.3)).toBe(-1);
    const order = paintOrder([a, slab], 0.3);
    expect(order).toEqual([1, 0]);
  });

  it('orders a row of boxes from the far end, for both directions', () => {
    const row: Box[] = [0, 1, 2, 3].map((i) => ({ x: i * 20, y: 0, w: 10, h: 10, z0: 0, height: 5 }));
    expect(paintOrder(row, 0.5)).toEqual([0, 1, 2, 3]);
    expect(paintOrder(row, -0.5)).toEqual([3, 2, 1, 0]);
  });

  it('settles a pinwheel without looping forever', () => {
    const pin: Box[] = [
      { x: 0, y: 0, w: 20, h: 10, z0: 0, height: 5 },
      { x: 20, y: 0, w: 10, h: 20, z0: 0, height: 5 },
      { x: 10, y: 20, w: 20, h: 10, z0: 0, height: 5 },
      { x: 0, y: 10, w: 10, h: 20, z0: 0, height: 5 },
    ];
    const order = paintOrder(pin, 0.7);
    expect([...order].sort()).toEqual([0, 1, 2, 3]);
  });

  it('sorts the whole venue', () => {
    const boxes = boxesOf(VENUE);
    for (const yaw of [-2.5, -0.3, 0.1, 1.6, 3]) {
      const order = paintOrder(boxes, yaw);
      expect(new Set(order).size).toBe(boxes.length);
      // Every booth after the hall it stands in.
      const hall = VENUE.places.findIndex((p) => p.kind === 'hall');
      const booth = VENUE.places.findIndex((p) => p.kind === 'booth');
      expect(order.indexOf(hall)).toBeLessThan(order.indexOf(booth));
    }
  });
});

describe('hit testing', () => {
  it('clips a segment to a rect', () => {
    const r = { x: 0, y: 0, w: 10, h: 10 };
    expect(clipSegment({ x: -5, y: 5 }, { x: 5, y: 5 }, r)).toEqual({ x: 2.5, y: 5 });
    expect(clipSegment({ x: -5, y: 20 }, { x: 5, y: 20 }, r)).toBeNull();
    expect(clipSegment({ x: 3, y: 3 }, { x: 3, y: 3 }, r)).toEqual({ x: 3, y: 3 });
  });

  it('finds the booth under its projected roof centre, then placeAt agrees', () => {
    const boxes = boxesOf(VENUE);
    for (const cam of CAMS) {
      const order = paintOrder(boxes, cam.yaw);
      for (const id of ['booth-7', 'demo-room-bryant', 'coffee-bar']) {
        const i = VENUE.places.findIndex((p) => p.id === id);
        const b = boxes[i];
        const u = project(b.x + b.w / 2, b.y + b.h / 2, b.z0 + b.height, cam, PIVOT);
        const hit = hitTest(u, cam, PIVOT, boxes, order);
        expect(hit.index).toBe(i);
        expect(placeAt(hit.point)?.id).toBe(id);
      }
    }
  });

  it('hits the front wall of a tall room before the floor behind it', () => {
    const boxes = boxesOf(VENUE);
    const cam = { yaw: 0, tilt: 0.9 };
    const i = VENUE.places.findIndex((p) => p.id === 'demo-room-bryant');
    const b = boxes[i];
    // Half way down the south wall.
    const u = project(b.x + b.w / 2, b.y + b.h, b.z0 + b.height / 2, cam, PIVOT);
    expect(hitTest(u, cam, PIVOT, boxes, paintOrder(boxes, 0)).index).toBe(i);
  });

  it('falls through to the floor', () => {
    const cam = { yaw: 0.4, tilt: 0.6 };
    const u = project(480, 265, 0, cam, PIVOT); // the north corridor
    const hit = hitTest(u, cam, PIVOT, boxesOf(VENUE), paintOrder(boxesOf(VENUE), 0.4));
    expect(hit.index).toBe(-1);
    expect(hit.point.x).toBeCloseTo(480, 6);
    expect(hit.point.y).toBeCloseTo(265, 6);
  });
});

describe('framing', () => {
  it('bounds a raised rect', () => {
    const b = projectedBounds({ x: 0, y: 0, w: 10, h: 10 }, 0, 0, { yaw: 0, tilt: 0 }, PIVOT);
    expect(b).toEqual({ x: 0, y: 0, w: 10, h: 10 });
    const tall = projectedBounds({ x: 0, y: 0, w: 10, h: 10 }, 0, 20, { yaw: 0, tilt: Math.PI / 6 }, PIVOT);
    expect(tall.h).toBeCloseTo(10 * Math.cos(Math.PI / 6) + 20 * 0.5, 9);
  });

  it('fits and centres', () => {
    const f = frameBounds({ x: 100, y: 100, w: 100, h: 50 }, 400, 400, 0, 0, 10);
    expect(f.scale).toBe(4);
    expect(f.x + 150 * f.scale).toBe(200);
    expect(f.y + 125 * f.scale).toBe(200);
  });

  it('clamps so the view centre stays over the content', () => {
    expect(clampAxis(500, 1, 400, 0, 1000)).toBe(200);
    expect(clampAxis(-2000, 1, 400, 0, 1000)).toBe(-800);
    expect(clampAxis(-100, 1, 400, 0, 1000)).toBe(-100);
  });

  it('keeps the anchor point still through a turn', () => {
    const from = { yaw: 0.2, tilt: 0.7 };
    const to = { yaw: 0.9, tilt: 0.7 };
    const s = 2;
    const t = keepAnchor(150, 220, 10, -30, s, from, to, PIVOT);
    const before = unproject((150 - 10) / s, (220 + 30) / s, 0, from, PIVOT);
    const after = unproject((150 - t.x) / s, (220 - t.y) / s, 0, to, PIVOT);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('wraps angles', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 9);
    expect(wrapAngle(-Math.PI * 2.5)).toBeCloseTo(-Math.PI / 2, 9);
    expect(wrapAngle(0.3)).toBe(0.3);
  });
});

describe('the walker', () => {
  const xs = [0, 100, 100];
  const ys = [0, 0, 50];
  const lens = cumulativeLengths(xs.map((x, i) => ({ x, y: ys[i] })));

  it('measures the polyline', () => {
    expect(lens).toEqual([0, 100, 150]);
  });

  it('walks at constant speed', () => {
    expect(walkerAt(xs, ys, lens, 0)).toMatchObject({ x: 0, y: 0 });
    expect(walkerAt(xs, ys, lens, 0.5)).toMatchObject({ x: 75, y: 0 });
    const end = walkerAt(xs, ys, lens, 1);
    expect(end.x).toBe(100);
    expect(end.y).toBe(50);
    const late = walkerAt(xs, ys, lens, 0.9);
    expect(late.x).toBe(100);
    expect(late.y).toBeCloseTo(35, 9);
  });

  it('faces the way it is going', () => {
    expect(walkerAt(xs, ys, lens, 0.2).heading).toBe(0);
    expect(walkerAt(xs, ys, lens, 0.9).heading).toBeCloseTo(Math.PI / 2, 9);
    // Past the end and before the start, it holds the first or last heading.
    expect(walkerAt(xs, ys, lens, 2).heading).toBeCloseTo(Math.PI / 2, 9);
    expect(walkerAt(xs, ys, lens, -1).heading).toBe(0);
  });

  it('skips zero-length legs for its heading', () => {
    const zx = [0, 0, 0, 10];
    const zy = [0, 10, 10, 10];
    const zl = cumulativeLengths(zx.map((x, i) => ({ x, y: zy[i] })));
    expect(walkerAt(zx, zy, zl, 0.5).heading).toBeCloseTo(Math.PI / 2, 9);
    expect(walkerAt(zx, zy, zl, 0.75).heading).toBe(0);
  });

  it('takes a few seconds whatever the distance', () => {
    expect(walkDurationMs(5)).toBe(2000);
    expect(walkDurationMs(80)).toBe(3600);
    expect(walkDurationMs(500)).toBe(6000);
  });
});

describe('shade', () => {
  it('darkens hex colours and leaves others alone', () => {
    expect(shade('#ffffff', 0.5)).toBe('#808080');
    expect(shade('#fff', 0)).toBe('#ffffff');
    expect(shade('#20406080', 0.5)).toBe('#10203080');
    expect(shade('rgb(1,2,3)', 0.5)).toBe('rgb(1,2,3)');
  });
});

describe('map opening view: the whole venue clear of the buttons (T496 addendum)', () => {
  // The real venue at the opening camera, as floorBounds() in app/map frames it.
  const b = projectedBounds(VENUE.floor, -SLAB, topOf(VENUE), { yaw: DEFAULT_YAW, tilt: DEFAULT_TILT }, pivotOf(VENUE));
  const MARGIN = 16;
  // The button column: 16 in from the top and right, four 44 buttons 8 apart,
  // plus the 8 gap the screen adds when it measures it.
  const controlsFor = (viewW: number) => ({ left: viewW - 16 - 44 - 8, bottom: 16 + 4 * 44 + 3 * 8 + 8 });
  // The map view on each screen: the screen less the status bar, header,
  // search row, places filter and home indicator.
  const screens = [
    { name: 'iPhone SE 375x667', w: 375, h: 667 - 20 - 44 - 96 },
    { name: 'iPhone 393x852', w: 393, h: 852 - 59 - 44 - 96 - 34 },
    { name: 'iPhone Pro Max 430x932', w: 430, h: 932 - 59 - 44 - 96 - 34 },
    { name: 'Android 412x915', w: 412, h: 915 - 24 - 56 - 96 - 24 },
  ];

  for (const sc of screens) {
    it(`fits, centred and clear of the buttons, on ${sc.name}`, () => {
      const controls = controlsFor(sc.w);
      const f = frameClearOf(b, sc.w, sc.h, controls, MARGIN);
      const box = { left: f.x + b.x * f.scale, top: f.y + b.y * f.scale, w: b.w * f.scale, h: b.h * f.scale };
      const right = box.left + box.w;
      const bottom = box.top + box.h;
      // On screen with the margin all round.
      expect(box.left).toBeGreaterThanOrEqual(MARGIN - 0.01);
      expect(right).toBeLessThanOrEqual(sc.w - MARGIN + 0.01);
      expect(box.top).toBeGreaterThanOrEqual(MARGIN - 0.01);
      expect(bottom).toBeLessThanOrEqual(sc.h - MARGIN + 0.01);
      // Never under the buttons.
      expect(box.top >= controls.bottom + MARGIN - 0.01 || right <= controls.left - MARGIN + 0.01).toBe(true);
      // Centred in its free area, and as big as that area allows.
      const area = box.top >= controls.bottom
        ? { x: 0, y: controls.bottom, w: sc.w, h: sc.h - controls.bottom }
        : { x: 0, y: 0, w: controls.left, h: sc.h };
      expect(box.left + box.w / 2).toBeCloseTo(area.x + area.w / 2, 6);
      expect(box.top + box.h / 2).toBeCloseTo(area.y + area.h / 2, 6);
      const fillsWidth = Math.abs(box.w - (area.w - 2 * MARGIN)) < 0.01;
      const fillsHeight = Math.abs(box.h - (area.h - 2 * MARGIN)) < 0.01;
      expect(fillsWidth || fillsHeight).toBe(true);
      // The pan clamp leaves the framing where it is.
      expect(clampAxis(f.x, f.scale, sc.w, b.x, b.w)).toBeCloseTo(f.x, 6);
      expect(clampAxis(f.y, f.scale, sc.h, b.y, b.h)).toBeCloseTo(f.y, 6);
    });
  }

  it('puts a tall floor beside the buttons when that fits it bigger', () => {
    const tall = { x: 0, y: 0, w: 100, h: 400 };
    const f = frameClearOf(tall, 375, 560, { left: 307, bottom: 224 }, MARGIN);
    expect(f.x + tall.w * f.scale).toBeLessThanOrEqual(307 - MARGIN + 0.01);
    expect(f.scale).toBeCloseTo((560 - 2 * MARGIN) / 400);
  });

  it('fitInArea keeps the margin in points at any scale', () => {
    const f = fitInArea({ x: 1000, y: 1000, w: 2000, h: 1000 }, { x: 0, y: 100, w: 400, h: 600 }, 20);
    expect(f.scale).toBeCloseTo(360 / 2000);
    expect(f.x + 1000 * f.scale).toBeCloseTo(20);
  });
});

describe('clampAxis with content smaller than the view', () => {
  it('lets small content sit anywhere fully on screen, not only over the middle', () => {
    // 100 wide content in a 400 view: its left edge may go from 0 to 300.
    expect(clampAxis(250, 1, 400, 0, 100)).toBe(250);
    expect(clampAxis(350, 1, 400, 0, 100)).toBe(300);
    expect(clampAxis(-50, 1, 400, 0, 100)).toBe(0);
  });
  it('is unchanged for content bigger than the view', () => {
    expect(clampAxis(500, 1, 400, 0, 1000)).toBe(200);
    expect(clampAxis(-2000, 1, 400, 0, 1000)).toBe(-800);
  });
  it('has no jump where content and view are the same size', () => {
    expect(clampAxis(150, 1, 400, 0, 400)).toBe(150);
    expect(clampAxis(150, 1, 400, 0, 400.001)).toBeCloseTo(150, 2);
  });
});

describe('tiltAfterDrag (two-finger look around, T498)', () => {
  it('tips the map back as two fingers move up, and flattens it as they move down', () => {
    expect(tiltAfterDrag(0.5, -10)).toBeCloseTo(0.5 + 10 * TILT_PER_POINT);
    expect(tiltAfterDrag(0.5, 10)).toBeCloseTo(0.5 - 10 * TILT_PER_POINT);
  });

  it('stops at straight down and at the steepest view the faces are drawn for', () => {
    expect(tiltAfterDrag(0.05, 500)).toBe(MIN_TILT);
    expect(tiltAfterDrag(1, -500)).toBe(MAX_TILT);
  });

  it('covers the whole range in a thumb-length drag', () => {
    let t = MIN_TILT;
    for (let i = 0; i < 19; i++) t = tiltAfterDrag(t, -10);
    expect(t).toBeCloseTo(MAX_TILT);
  });

  it('keeps the point between the fingers in place as it tilts', () => {
    const pivot = pivotOf(VENUE);
    const from = { yaw: DEFAULT_YAW, tilt: DEFAULT_TILT };
    const to = { yaw: DEFAULT_YAW, tilt: tiltAfterDrag(DEFAULT_TILT, -40) };
    const scaleE = 2;
    const t = keepAnchor(200, 300, 10, 20, scaleE, from, to, pivot);
    // The plan point under (200, 300) before is still under it after.
    const before = unproject((200 - 10) / scaleE, (300 - 20) / scaleE, 0, from, pivot);
    const after = unproject((200 - t.x) / scaleE, (300 - t.y) / scaleE, 0, to, pivot);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
});
