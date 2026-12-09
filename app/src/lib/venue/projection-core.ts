/**
 * The arithmetic behind the 3D venue map: an orbit camera over the floor plan,
 * drawn with plain Views.
 *
 * There is no SVG, GL or 3D library in this app, so every room and booth is a
 * box whose roof and front walls are flat rectangles, each moved into place by
 * a 2D affine transform. The camera is orthographic: yaw turns the plan about
 * its centre (positive is clockwise on screen, like RN's `rotate`) and tilt
 * leans it back, so height shows as an upward shift. Orthographic keeps every
 * face a parallelogram, which is exactly what an affine transform can draw.
 *
 * Coordinates:
 * - plan: the floor plan's own units (x right, y down, z up), as in `venue.ts`.
 * - u-space: the projected plan, same units. At yaw 0 and tilt 0 it equals the
 *   plan, so the map screen's pan and zoom (translate + scale on one container)
 *   work as they always did. Screen pixels are `t + u * scaleE`.
 *
 * Android cannot draw a sheared View: React Native decomposes a transform
 * into translate, rotate and scale and drops the skew. So a face's affine is
 * split by `svd2` into rotate * scale * rotate and drawn as two nested Views,
 * neither of which needs a skew. The inner rotation is the same for every face
 * of one orientation, so one animated style serves all of them.
 *
 * Every function here is a worklet and pure, so the map can run it on the UI
 * thread during a gesture and Vitest can run it in Node.
 */
import type { Rect } from '@/data/demo/venue';

export interface Vec {
  x: number;
  y: number;
}

/** Yaw and tilt in radians. Tilt 0 is straight down. */
export interface Camera {
  yaw: number;
  tilt: number;
}

/** The point the camera turns about: the plan's centre. */
export interface Pivot {
  x: number;
  y: number;
}

/** A box on the plan: a footprint, a base height and a height above it. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Base, in plan units above the ground floor. */
  z0: number;
  height: number;
}

export const DEFAULT_YAW = -0.3;
export const DEFAULT_TILT = 0.85;
export const MAX_TILT = 1.05;
/** Straight down: the flattest the map goes. */
export const MIN_TILT = 0;
/**
 * Radians of tilt per point of two-finger vertical drag (T498). A drag of
 * about 190 pt runs the whole range, so a thumb-length swipe on any phone
 * takes the map from top-down to the steepest view.
 */
export const TILT_PER_POINT = MAX_TILT / 190;

/**
 * The tilt after a two-finger vertical drag of `dy` points. Up (negative
 * `dy`) tips the far edge away, as in Maps; down flattens it. Clamped to the
 * range the faces are drawn for.
 */
export function tiltAfterDrag(tilt: number, dy: number): number {
  'worklet';
  const next = tilt - dy * TILT_PER_POINT;
  return next < MIN_TILT ? MIN_TILT : next > MAX_TILT ? MAX_TILT : next;
}

/** Plan point to u-space. */
export function project(x: number, y: number, z: number, cam: Camera, pivot: Pivot): Vec {
  'worklet';
  const c = Math.cos(cam.yaw);
  const s = Math.sin(cam.yaw);
  const dx = x - pivot.x;
  const dy = y - pivot.y;
  const rx = dx * c - dy * s;
  const ry = dx * s + dy * c;
  return { x: rx + pivot.x, y: ry * Math.cos(cam.tilt) - z * Math.sin(cam.tilt) + pivot.y };
}

/** A plan direction to u-space (no pivot). */
export function projectDir(x: number, y: number, z: number, cam: Camera): Vec {
  'worklet';
  const c = Math.cos(cam.yaw);
  const s = Math.sin(cam.yaw);
  return { x: x * c - y * s, y: (x * s + y * c) * Math.cos(cam.tilt) - z * Math.sin(cam.tilt) };
}

/** u-space back to the plan, on the horizontal plane at height `z`. */
export function unproject(ux: number, uy: number, z: number, cam: Camera, pivot: Pivot): Vec {
  'worklet';
  const c = Math.cos(cam.yaw);
  const s = Math.sin(cam.yaw);
  const rx = ux - pivot.x;
  const ry = (uy - pivot.y + z * Math.sin(cam.tilt)) / Math.cos(cam.tilt);
  return { x: rx * c + ry * s + pivot.x, y: -rx * s + ry * c + pivot.y };
}

/** Which way the viewer looks from, on the plan: the side that is in front. */
export function towardViewer(yaw: number): Vec {
  'worklet';
  return { x: Math.sin(yaw), y: Math.cos(yaw) };
}

// ── Affine faces ───────────────────────────────────────────────────────────

/**
 * A 2x2 matrix [[a, c], [b, d]] (columns (a, b) and (c, d)) as
 * rotate(alpha) * scale(sx, sy) * rotate(beta). `sy` is negative for a mirror.
 */
export interface Rsr {
  alpha: number;
  sx: number;
  sy: number;
  beta: number;
}

export function svd2(a: number, b: number, c: number, d: number): Rsr {
  'worklet';
  // Closed form for 2x2: M = [[a, c], [b, d]].
  const e = (a + d) / 2;
  const f = (a - d) / 2;
  const g = (b + c) / 2;
  const h = (b - c) / 2;
  const q = Math.sqrt(e * e + h * h);
  const r = Math.sqrt(f * f + g * g);
  const a1 = Math.atan2(g, f);
  const a2 = Math.atan2(h, e);
  return { alpha: (a2 + a1) / 2, sx: q + r, sy: q - r, beta: (a2 - a1) / 2 };
}

/** Rebuild [a, b, c, d] from an Rsr, for tests and the static map. */
export function rsrMatrix(m: Rsr): [number, number, number, number] {
  'worklet';
  const ca = Math.cos(m.alpha);
  const sa = Math.sin(m.alpha);
  const cb = Math.cos(m.beta);
  const sb = Math.sin(m.beta);
  // R(alpha) * S
  const p00 = ca * m.sx;
  const p01 = -sa * m.sy;
  const p10 = sa * m.sx;
  const p11 = ca * m.sy;
  // * R(beta)
  return [p00 * cb + p01 * sb, p10 * cb + p11 * sb, -p00 * sb + p01 * cb, -p10 * sb + p11 * cb];
}

export type FaceKind = 'roof' | 'ns' | 'ew';

/** One orientation's shared transform for the current camera. */
export interface FaceBasis {
  /** Columns: where one plan unit along the face's width and height lands. */
  a: number;
  b: number;
  c: number;
  d: number;
  rsr: Rsr;
  /** False when the face is edge-on or turned away. */
  visible: boolean;
}

/** Everything a face needs from the camera, computed once per frame. */
export interface CameraFrame {
  cam: Camera;
  roof: FaceBasis;
  ns: FaceBasis;
  ew: FaceBasis;
  /** The north-south slot shows the south wall (else the north one). */
  south: boolean;
  /** The east-west slot shows the east wall (else the west one). */
  east: boolean;
}

function basis(u: Vec, v: Vec, visible: boolean): FaceBasis {
  'worklet';
  const rsr = svd2(u.x, u.y, v.x, v.y);
  return { a: u.x, b: u.y, c: v.x, d: v.y, rsr, visible: visible && rsr.sy > 0.02 };
}

/**
 * The walls a box shows: the one of north and south that faces the viewer,
 * and the one of east and west. Each wall's width runs left to right as seen,
 * so its matrix never mirrors (Android decomposes a mirror badly).
 */
export function cameraFrame(cam: Camera): CameraFrame {
  'worklet';
  const v = towardViewer(cam.yaw);
  const south = v.y >= 0;
  const east = v.x >= 0;
  const down = projectDir(0, 0, -1, cam);
  return {
    cam,
    roof: basis(projectDir(1, 0, 0, cam), projectDir(0, 1, 0, cam), true),
    ns: basis(projectDir(south ? 1 : -1, 0, 0, cam), down, Math.abs(v.y) > 0.01),
    ew: basis(projectDir(0, east ? -1 : 1, 0, cam), down, Math.abs(v.x) > 0.01),
    south,
    east,
  };
}

/** Width and height, in plan units, of a box's face of this kind. */
export function faceSize(kind: FaceKind, box: Box): Vec {
  'worklet';
  if (kind === 'roof') return { x: box.w, y: box.h };
  if (kind === 'ns') return { x: box.w, y: box.height };
  return { x: box.h, y: box.height };
}

/** The plan point at the face's local top-left. */
export function faceOrigin(kind: FaceKind, box: Box, f: CameraFrame): [number, number, number] {
  'worklet';
  const top = box.z0 + box.height;
  if (kind === 'roof') return [box.x, box.y, top];
  if (kind === 'ns') return f.south ? [box.x, box.y + box.h, top] : [box.x + box.w, box.y, top];
  return f.east ? [box.x + box.w, box.y + box.h, top] : [box.x, box.y, top];
}

/**
 * The outer View's transform for one face, laid out at left 0, top 0 with
 * size `faceSize * k` and an inner child rotated by `basis.rsr.beta` about its
 * centre. Both Views keep RN's default centre transform origin; the
 * translation here makes up for it, so nothing depends on `transformOrigin`.
 */
export interface FaceTransform {
  tx: number;
  ty: number;
  alpha: number;
  sx: number;
  sy: number;
  visible: boolean;
}

export function faceTransform(
  kind: FaceKind,
  box: Box,
  f: CameraFrame,
  pivot: Pivot,
  k: number,
): FaceTransform {
  'worklet';
  const bs = f[kind];
  const size = faceSize(kind, box);
  const o = faceOrigin(kind, box, f);
  const p = project(o[0], o[1], o[2], f.cam, pivot);
  const cx = (size.x * k) / 2;
  const cy = (size.y * k) / 2;
  // Wanted: px = A * local + k * P(origin). The two centred transforms give
  // A * local + c + t - A * c, so t = k * P(origin) - c + A * c.
  return {
    tx: k * p.x - cx + bs.a * cx + bs.c * cy,
    ty: k * p.y - cy + bs.b * cx + bs.d * cy,
    alpha: bs.rsr.alpha,
    sx: bs.rsr.sx,
    sy: bs.rsr.sy,
    visible: bs.visible,
  };
}

/** Where a face's local point lands, composing both Views as RN would. */
export function applyFace(t: FaceTransform, beta: number, w: number, h: number, lx: number, ly: number): Vec {
  'worklet';
  const cx = w / 2;
  const cy = h / 2;
  // Inner: rotate beta about its centre.
  const cb = Math.cos(beta);
  const sb = Math.sin(beta);
  const ix = cx + (lx - cx) * cb - (ly - cy) * sb;
  const iy = cy + (lx - cx) * sb + (ly - cy) * cb;
  // Outer: translate, rotate alpha, scale, about its centre.
  const qx = (ix - cx) * t.sx;
  const qy = (iy - cy) * t.sy;
  const ca = Math.cos(t.alpha);
  const sa = Math.sin(t.alpha);
  return { x: cx + t.tx + qx * ca - qy * sa, y: cy + t.ty + qx * sa + qy * ca };
}

// ── Painter's order ────────────────────────────────────────────────────────

/** How far toward the viewer a box's centre is. Larger is nearer. */
export function depthOf(box: Box, yaw: number): number {
  'worklet';
  const v = towardViewer(yaw);
  return (box.x + box.w / 2) * v.x + (box.y + box.h / 2) * v.y + (box.z0 + box.height) * 0.001;
}

const EPS = 0.02;

/**
 * -1 when `a` must be drawn before `b`, 1 when after, 0 when either will do.
 * Footprints that overlap (a booth on the hall floor) go lowest first. Boxes
 * apart along one axis go far side first. Boxes apart along both are left to
 * centre depth.
 */
export function compareBoxes(a: Box, b: Box, yaw: number): number {
  const v = towardViewer(yaw);
  const sepX = a.x + a.w <= b.x ? 1 : b.x + b.w <= a.x ? -1 : 0;
  const sepY = a.y + a.h <= b.y ? 1 : b.y + b.h <= a.y ? -1 : 0;
  if (!sepX && !sepY) {
    const ta = a.z0 + a.height;
    const tb = b.z0 + b.height;
    return ta === tb ? 0 : ta < tb ? -1 : 1;
  }
  if (sepX && sepY) return 0;
  // b lies toward +x (sepX 1) or +y (sepY 1) of a.
  const along = sepX ? sepX * v.x : sepY * v.y;
  if (Math.abs(along) < EPS) return 0;
  return along > 0 ? -1 : 1;
}

/**
 * Indices of `boxes`, far to near. A topological sort of `compareBoxes`, taking
 * the farthest ready box first; when the constraints loop (four boxes in a
 * pinwheel can), centre depth breaks the loop.
 */
export function paintOrder(boxes: Box[], yaw: number): number[] {
  const n = boxes.length;
  const after: number[][] = boxes.map(() => []);
  const indeg = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const c = compareBoxes(boxes[i], boxes[j], yaw);
      if (c < 0) {
        after[i].push(j);
        indeg[j]++;
      } else if (c > 0) {
        after[j].push(i);
        indeg[i]++;
      }
    }
  }
  const depth = boxes.map((b) => depthOf(b, yaw));
  const done = new Array<boolean>(n).fill(false);
  const out: number[] = [];
  while (out.length < n) {
    let pick = -1;
    for (let i = 0; i < n; i++) {
      if (done[i] || indeg[i] > 0) continue;
      if (pick < 0 || depth[i] < depth[pick]) pick = i;
    }
    if (pick < 0) {
      // A loop: take the farthest remaining box regardless.
      for (let i = 0; i < n; i++) if (!done[i] && (pick < 0 || depth[i] < depth[pick])) pick = i;
    }
    done[pick] = true;
    out.push(pick);
    for (const j of after[pick]) indeg[j]--;
  }
  return out;
}

/** Yaw buckets for re-sorting: edges at every 15 degrees, so each quarter turn is whole buckets. */
export const ORDER_BUCKET = Math.PI / 12;

export function orderBucket(yaw: number): number {
  'worklet';
  return Math.floor(yaw / ORDER_BUCKET);
}

/** A yaw inside the bucket, away from its edges, for sorting. */
export function bucketYaw(bucket: number): number {
  return (bucket + 0.5) * ORDER_BUCKET;
}

// ── Hit testing ────────────────────────────────────────────────────────────

/**
 * Does the plan segment p0 -> p1 cross the rect? Returns the point halfway
 * along the part inside, or null. Liang-Barsky clipping.
 */
export function clipSegment(p0: Vec, p1: Vec, r: Rect): Vec | null {
  let t0 = 0;
  let t1 = 1;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const edges: [number, number][] = [
    [-dx, p0.x - r.x],
    [dx, r.x + r.w - p0.x],
    [-dy, p0.y - r.y],
    [dy, r.y + r.h - p0.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  const t = (t0 + t1) / 2;
  return { x: p0.x + dx * t, y: p0.y + dy * t };
}

export interface Hit {
  /** Index into `boxes`, or -1 for the bare floor. */
  index: number;
  /** A plan point inside the box hit, or on the floor. */
  point: Vec;
}

/**
 * What is under a u-space point. Under an orthographic camera a box covers
 * the screen points whose line of sight, between the box's base and roof
 * heights, passes through its footprint; that line of sight is a plan segment.
 * Boxes are tried nearest first, so a room in front wins over the floor
 * behind it.
 */
export function hitTest(u: Vec, cam: Camera, pivot: Pivot, boxes: Box[], order: number[], floorZ = 0): Hit {
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    const b = boxes[i];
    const p0 = unproject(u.x, u.y, b.z0, cam, pivot);
    const p1 = unproject(u.x, u.y, b.z0 + b.height, cam, pivot);
    const hit = clipSegment(p0, p1, b);
    if (hit) return { index: i, point: hit };
  }
  return { index: -1, point: unproject(u.x, u.y, floorZ, cam, pivot) };
}

// ── Framing ────────────────────────────────────────────────────────────────

/** The u-space bounds of a rect raised from z0 to z1. */
export function projectedBounds(r: Rect, z0: number, z1: number, cam: Camera, pivot: Pivot): Rect {
  'worklet';
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const xs = [r.x, r.x + r.w];
  const ys = [r.y, r.y + r.h];
  const zs = [z0, z1];
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      for (let m = 0; m < 2; m++) {
        const p = project(xs[i], ys[j], zs[m], cam, pivot);
        if (p.x < x0) x0 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.x > x1) x1 = p.x;
        if (p.y > y1) y1 = p.y;
      }
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Keep the view's centre over the content: content spans [lo, lo + size] in
 * u-space, the screen shows it at `t + u * scaleE`.
 */
export function clampAxis(t: number, scaleE: number, view: number, lo: number, size: number): number {
  'worklet';
  // The content's near edge on screen may sit anywhere that keeps the view's
  // middle over it. When the content is no bigger than the view, anywhere
  // that keeps all of it on screen is fine too: without that, a framed
  // overview centred below the map buttons was pulled up by this clamp.
  const extent = size * scaleE;
  let nearMin = view / 2 - extent;
  let nearMax = view / 2;
  if (extent <= view) {
    nearMin = Math.min(nearMin, 0);
    nearMax = Math.max(nearMax, view - extent);
  }
  return Math.min(nearMax, Math.max(nearMin, t + lo * scaleE)) - lo * scaleE;
}

export interface Framing {
  scale: number;
  x: number;
  y: number;
}

/** Scale and offset that fit u-space bounds (plus `pad`) in the view, centred. */
export function frameBounds(
  b: Rect,
  viewW: number,
  viewH: number,
  pad: number,
  minScale: number,
  maxScale: number,
): Framing {
  const scale = Math.min(maxScale, Math.max(minScale, Math.min(viewW / (b.w + pad * 2), viewH / (b.h + pad * 2))));
  return { scale, x: viewW / 2 - (b.x + b.w / 2) * scale, y: viewH / 2 - (b.y + b.h / 2) * scale };
}

/** A rectangle in view points. */
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Scale and offset that fit u-space bounds `b` inside `area`, centred, `margin` points clear of its edges. */
export function fitInArea(b: Rect, area: ScreenRect, margin: number): Framing {
  const w = Math.max(1, area.w - margin * 2);
  const h = Math.max(1, area.h - margin * 2);
  const scale = Math.min(w / b.w, h / b.h);
  return {
    scale,
    x: area.x + area.w / 2 - (b.x + b.w / 2) * scale,
    y: area.y + area.h / 2 - (b.y + b.h / 2) * scale,
  };
}

/**
 * The opening view of the whole venue, clear of the map's button column in
 * the top right (`controls`: the column's left and bottom edges in view
 * points, gap included). Two free areas are tried, the full width under the
 * column and the full height left of it; the venue goes, centred and
 * `margin` points from every edge, in whichever fits it bigger. A wide venue
 * on a portrait phone goes under the buttons; a tall one beside them.
 * T495 and T496 found it touching the screen edge, half under the buttons
 * or pulled off centre; `fitInArea` margins are in points, not plan units.
 */
export function frameClearOf(
  b: Rect,
  viewW: number,
  viewH: number,
  controls: { left: number; bottom: number },
  margin: number,
): Framing {
  const below = fitInArea(b, { x: 0, y: controls.bottom, w: viewW, h: viewH - controls.bottom }, margin);
  const beside = fitInArea(b, { x: 0, y: 0, w: controls.left, h: viewH }, margin);
  return below.scale >= beside.scale ? below : beside;
}

/**
 * The offset that keeps the plan point under screen point (fx, fy) in place
 * when the camera changes from `from` to `to` (a two-finger turn).
 */
export function keepAnchor(
  fx: number,
  fy: number,
  tx: number,
  ty: number,
  scaleE: number,
  from: Camera,
  to: Camera,
  pivot: Pivot,
): Vec {
  'worklet';
  const w = unproject((fx - tx) / scaleE, (fy - ty) / scaleE, 0, from, pivot);
  const u = project(w.x, w.y, 0, to, pivot);
  return { x: fx - u.x * scaleE, y: fy - u.y * scaleE };
}

/** An angle folded into (-pi, pi]. */
export function wrapAngle(a: number): number {
  'worklet';
  const t = Math.PI * 2;
  let r = a % t;
  if (r <= -Math.PI) r += t;
  if (r > Math.PI) r -= t;
  return r;
}

// ── The walker ─────────────────────────────────────────────────────────────

/** Running lengths along a polyline: [0, |p0p1|, |p0p1| + |p1p2|, ...]. */
export function cumulativeLengths(points: Vec[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  return out;
}

export interface WalkerPose {
  x: number;
  y: number;
  /** Direction of travel on the plan, radians from +x toward +y. */
  heading: number;
}

/**
 * Where somebody walking the polyline at constant speed is at fraction `t`.
 * Points and lengths are flat arrays so a worklet can take them by copy.
 */
export function walkerAt(xs: number[], ys: number[], lens: number[], t: number): WalkerPose {
  'worklet';
  const n = xs.length;
  if (n === 0) return { x: 0, y: 0, heading: 0 };
  if (n === 1) return { x: xs[0], y: ys[0], heading: 0 };
  const total = lens[n - 1];
  const at = Math.min(1, Math.max(0, t)) * total;
  let i = 1;
  while (i < n - 1 && lens[i] < at) i++;
  // Skip zero-length legs so the heading is always a real direction.
  let j = i;
  while (j < n - 1 && lens[j] - lens[j - 1] === 0) j++;
  const seg = lens[i] - lens[i - 1];
  const f = seg > 0 ? (at - lens[i - 1]) / seg : 0;
  return {
    x: xs[i - 1] + (xs[i] - xs[i - 1]) * f,
    y: ys[i - 1] + (ys[i] - ys[i - 1]) * f,
    heading: Math.atan2(ys[j] - ys[j - 1], xs[j] - xs[j - 1]),
  };
}

/** A few seconds whatever the distance: about 22 m a second, 2 to 6 s. */
export function walkDurationMs(metres: number): number {
  return Math.round(Math.min(6000, Math.max(2000, metres * 45)));
}

// ── Colour ─────────────────────────────────────────────────────────────────

/** A theme colour darkened toward black by `f` (0 none, 1 black). Hex only. */
export function shade(color: string, f: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!m) return color;
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const k = 1 - Math.min(1, Math.max(0, f));
  const out = [0, 2, 4]
    .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0'))
    .join('');
  return `#${out}${m[2] ?? ''}`;
}
