import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { AvatarTints } from '@/constants/theme';
import type { PlaceKind, VenuePlace, VenuePlan } from '@/data/demo/venue';
import { useScheme, useTheme } from '@/hooks/use-theme';
import {
  bucketYaw,
  cameraFrame,
  DEFAULT_YAW,
  cumulativeLengths,
  faceSize,
  faceTransform,
  orderBucket,
  paintOrder,
  project,
  projectDir,
  shade,
  walkerAt,
  type Box,
  type Camera,
  type CameraFrame,
  type FaceKind,
  type Pivot,
} from '@/lib/venue/projection-core';
import type { Occupant, Point } from '@/lib/venue/route-core';
import { boxesOf, pivotOf, slabsOf } from '@/lib/venue/scene-core';

/** Legend groups. Every kind belongs to exactly one. */
export type PlaceGroup = 'rooms' | 'booths' | 'food' | 'restrooms' | 'services';

export function groupOf(kind: PlaceKind): PlaceGroup {
  switch (kind) {
    case 'stage':
    case 'room':
    case 'hall':
      return 'rooms';
    case 'booth':
      return 'booths';
    case 'food':
      return 'food';
    case 'restroom':
      return 'restrooms';
    default:
      return 'services';
  }
}

export interface Swatch {
  fill: string;
  border: string;
  text: string;
}

/**
 * Fills per legend group, from the theme in both schemes. The avatar tints are
 * reused because they are the app's only pale/deep pairs that already clear
 * 4.5:1 in light and dark.
 */
export function usePlaceSwatches(): Record<PlaceGroup, Swatch> & { hall: Swatch; floor: string } {
  const colors = useTheme();
  const scheme = useScheme();
  return useMemo(() => {
    const t = AvatarTints[scheme];
    return {
      rooms: { fill: colors.accentSoft, border: colors.accentSoft, text: colors.tint },
      hall: { fill: colors.surface, border: colors.border, text: colors.textSecondary },
      booths: { fill: t[3].bg, border: colors.border, text: t[3].fg },
      food: { fill: t[2].bg, border: t[2].bg, text: t[2].fg },
      restrooms: { fill: t[1].bg, border: t[1].bg, text: t[1].fg },
      services: { fill: colors.tagFill, border: colors.border, text: colors.textSecondary },
      floor: colors.fill,
    };
  }, [colors, scheme]);
}

/*
 * ── How the 3D map is drawn ─────────────────────────────────────────────────
 *
 * Every room and booth is a box: a roof and the two walls that face the
 * viewer, each a plain View pair (see `projection-core.ts` for why a pair).
 * Boxes are drawn far to near; the order is re-sorted on the JS thread only
 * when the yaw crosses a 15 degree bucket, never per frame. Labels are upright
 * billboards over each roof. The route is drawn on the floor's plane, above the
 * boxes so it is never hidden. Pan and zoom move one container outside this
 * component; only turning and tilting touch the faces.
 *
 * View count for the sample venue (34 places, 1 floor slab):
 *   boxes 35 x 3 faces x 2 Views = 210; labels 36 plus one Text each, two
 *   for a booth with an exhibitor name (72 to 90); with a route, the route
 *   layer 2 + 2 per leg + start dot, pin 2, walker 7, pulse 3.
 * About 300 without a route, about 330 with a typical one. Animated styles
 * that run while turning or tilting: 105 faces, 3 shared inner rotations, 36
 * labels, the pulse, route layer, pin and walker, about 150. While panning or
 * pinching: only the start dot, pin and walker (they keep a constant size).
 */

interface Painted {
  key: string;
  box: Box;
  roof: string;
  edge: string;
  ns: string;
  ew: string;
  dim: number;
}

function useBoxes(
  plan: VenuePlan,
  highlightId: string | null | undefined,
  focusGroup: PlaceGroup | null | undefined,
): { places: Painted[]; slabs: Painted[] } {
  const sw = usePlaceSwatches();
  const colors = useTheme();
  return useMemo(() => {
    const boxes = boxesOf(plan);
    const paint = (key: string, box: Box, fill: string, dim: number): Painted => ({
      key,
      box,
      roof: fill,
      edge: shade(fill, 0.14),
      ns: shade(fill, 0.26),
      ew: shade(fill, 0.14),
      dim,
    });
    const places = plan.places.map((p, i) => {
      const lit = p.id === highlightId;
      const fill = lit ? colors.accent : p.kind === 'hall' ? sw.hall.fill : sw[groupOf(p.kind)].fill;
      const dimmed = Boolean(focusGroup && groupOf(p.kind) !== focusGroup && p.kind !== 'hall');
      return paint(p.id, boxes[i], fill, dimmed ? 0.3 : 1);
    });
    const slabs = slabsOf(plan).map((b, i) => paint(`slab-${i}`, b, sw.floor, 1));
    return { places, slabs };
  }, [plan, highlightId, focusGroup, sw, colors]);
}

// ── Faces ──────────────────────────────────────────────────────────────────

const FACE_KINDS: FaceKind[] = ['ns', 'ew', 'roof'];

function faceColor(p: Painted, kind: FaceKind): string {
  return kind === 'roof' ? p.roof : kind === 'ns' ? p.ns : p.ew;
}

/**
 * An angle as RN wants it. Fixed decimals, because a tiny angle would
 * otherwise print as "1e-17rad".
 */
export function rad(a: number): string {
  'worklet';
  return `${a.toFixed(6)}rad`;
}

function outerTransform(t: { tx: number; ty: number; alpha: number; sx: number; sy: number }) {
  'worklet';
  // A hidden, edge-on face has a near-zero scale; keep it invertible so no
  // platform has to decompose a singular matrix.
  return [
    { translateX: t.tx },
    { translateY: t.ty },
    { rotate: rad(t.alpha) },
    { scaleX: Math.max(0.01, t.sx) },
    { scaleY: Math.max(0.01, t.sy) },
  ];
}

function LiveFace({
  kind,
  box,
  frame,
  inner,
  pivot,
  k,
  color,
  edge,
  dim,
  children,
}: {
  kind: FaceKind;
  box: Box;
  frame: SharedValue<CameraFrame>;
  inner: ReturnType<typeof useAnimatedStyle>;
  pivot: Pivot;
  k: number;
  color?: string;
  edge?: string;
  dim: number;
  children?: ReactNode;
}) {
  const size = faceSize(kind, box);
  const style = useAnimatedStyle(() => {
    const t = faceTransform(kind, box, frame.value, pivot, k);
    return { opacity: t.visible ? dim : 0, transform: outerTransform(t) };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, top: 0, width: size.x * k, height: size.y * k }, style]}>
      <Animated.View
        style={[
          {
            width: size.x * k,
            height: size.y * k,
            backgroundColor: color,
            borderWidth: edge ? Math.max(0.5, 1.2 * k) : 0,
            borderColor: edge,
          },
          inner,
        ]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

function StaticFace({
  kind,
  box,
  frame,
  pivot,
  k,
  color,
  edge,
  dim,
}: {
  kind: FaceKind;
  box: Box;
  frame: CameraFrame;
  pivot: Pivot;
  k: number;
  color: string;
  edge?: string;
  dim: number;
}) {
  const t = faceTransform(kind, box, frame, pivot, k);
  if (!t.visible) return null;
  const size = faceSize(kind, box);
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: size.x * k,
        height: size.y * k,
        opacity: dim,
        transform: outerTransform(t),
      }}>
      <View
        style={{
          width: size.x * k,
          height: size.y * k,
          backgroundColor: color,
          borderWidth: edge ? Math.max(0.5, 1.2 * k) : 0,
          borderColor: edge,
          transform: [{ rotate: rad(frame[kind].rsr.beta) }],
        }}
      />
    </View>
  );
}

// ── Labels ─────────────────────────────────────────────────────────────────

interface LabelSpec {
  key: string;
  x: number;
  y: number;
  z: number;
  /** Width in plan units. */
  w: number;
  lines: { text: string; size: number; weight: '600' | '700' | '400'; caps?: boolean; max?: number }[];
  color: string;
  dim: number;
}

function useLabels(
  plan: VenuePlan,
  highlightId: string | null | undefined,
  focusGroup: PlaceGroup | null | undefined,
  occupants: Record<string, Occupant[]> | undefined,
  still: boolean,
): LabelSpec[] {
  const sw = usePlaceSwatches();
  const colors = useTheme();
  return useMemo(() => {
    const boxes = boxesOf(plan);
    const out: LabelSpec[] = plan.labels.map((l) => ({
      key: `floor-${l.text}`,
      x: l.x,
      y: l.y,
      z: (plan.floors[0]?.elevation ?? 0) + 0.5,
      w: 200,
      lines: [{ text: l.text, size: 12, weight: '600', caps: true }],
      color: colors.textTertiary,
      dim: 1,
    }));
    plan.places.forEach((p: VenuePlace, i) => {
      const b = boxes[i];
      const lit = p.id === highlightId;
      const sws = p.kind === 'hall' ? sw.hall : sw[groupOf(p.kind)];
      const color = lit ? colors.onAccent : sws.text;
      const dim = focusGroup && groupOf(p.kind) !== focusGroup && p.kind !== 'hall' ? 0.3 : 1;
      const top = b.z0 + b.height;
      if (p.kind === 'booth') {
        const who = occupants?.[p.id]?.[0]?.name;
        out.push({
          key: p.id,
          x: b.x + b.w / 2,
          y: b.y + b.h / 2,
          z: top,
          w: b.w,
          lines: [
            { text: String(p.booth ?? ''), size: 15, weight: '700' },
            ...(who && !still ? [{ text: who, size: 7, weight: '400' as const, max: 2 }] : []),
          ],
          color,
          dim,
        });
        return;
      }
      const small = b.w < 110 || b.h < 45;
      out.push({
        key: p.id,
        x: b.x + b.w / 2,
        // The hall's name sits by its south wall, clear of the booths.
        y: p.kind === 'hall' ? b.y + b.h - 14 : b.y + b.h / 2,
        z: top,
        w: Math.min(b.w, 220),
        lines: [{ text: p.name, size: small ? 12 : 19, weight: '600', max: 2 }],
        color,
        dim,
      });
    });
    return out;
  }, [plan, highlightId, focusGroup, occupants, still, sw, colors]);
}

function labelHeight(l: LabelSpec): number {
  return l.lines.reduce((h, line) => h + line.size * 1.2 * (line.max ?? 1), 0);
}

function LabelBody({ l, k }: { l: LabelSpec; k: number }) {
  return (
    <>
      {l.lines.map((line, i) => (
        <Text
          key={i}
          allowFontScaling={false}
          numberOfLines={line.max ?? 1}
          style={{
            fontSize: line.size * k,
            lineHeight: line.size * 1.2 * k,
            fontWeight: line.weight,
            textAlign: 'center',
            color: l.color,
            letterSpacing: line.caps ? 1 * k : 0,
            textTransform: line.caps ? 'uppercase' : 'none',
          }}>
          {line.text}
        </Text>
      ))}
    </>
  );
}

function LiveLabel({ l, k, frame, pivot }: { l: LabelSpec; k: number; frame: SharedValue<CameraFrame>; pivot: Pivot }) {
  const w = l.w * k;
  const h = labelHeight(l) * k;
  const style = useAnimatedStyle(() => {
    const p = project(l.x, l.y, l.z, frame.value.cam, pivot);
    return { transform: [{ translateX: p.x * k - w / 2 }, { translateY: p.y * k - h / 2 }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: 0, top: 0, width: w, height: h, justifyContent: 'center', opacity: l.dim },
        style,
      ]}>
      <LabelBody l={l} k={k} />
    </Animated.View>
  );
}

function StaticLabel({ l, k, cam, pivot }: { l: LabelSpec; k: number; cam: Camera; pivot: Pivot }) {
  const w = l.w * k;
  const h = labelHeight(l) * k;
  const p = project(l.x, l.y, l.z, cam, pivot);
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: p.x * k - w / 2,
        top: p.y * k - h / 2,
        width: w,
        height: h,
        justifyContent: 'center',
        opacity: l.dim,
      }}>
      <LabelBody l={l} k={k} />
    </View>
  );
}

// ── The live map ───────────────────────────────────────────────────────────

interface FloorPlanProps {
  plan: VenuePlan;
  /** Pixels per plan unit. */
  k: number;
  /** Camera turn and tilt, in radians. */
  yaw: SharedValue<number>;
  tilt: SharedValue<number>;
  /** The map screen's current zoom, so pins keep a constant size. */
  zoom: SharedValue<number>;
  /** Highlighted (and pulsing) place. */
  highlightId?: string | null;
  /** Fade everything outside this group. */
  focusGroup?: PlaceGroup | null;
  occupants?: Record<string, Occupant[]>;
  route?: Point[] | null;
  /** 0 to 1, how much of the route is drawn. */
  routeProgress?: SharedValue<number>;
  /** 0 to 1, how far along the route the walker is. */
  walk?: SharedValue<number>;
}

/**
 * The floor in 3D at `k` pixels per plan unit, turned and tilted by `yaw` and
 * `tilt` on the UI thread. The caller pans and zooms it as one layer.
 */
export function FloorPlan({
  plan,
  k,
  yaw,
  tilt,
  zoom,
  highlightId,
  focusGroup,
  occupants,
  route,
  routeProgress,
  walk,
}: FloorPlanProps) {
  const pivot = useMemo(() => pivotOf(plan), [plan]);
  const { places, slabs } = useBoxes(plan, highlightId, focusGroup);
  const labels = useLabels(plan, highlightId, focusGroup, occupants, false);
  const frame = useDerivedValue(() => cameraFrame({ yaw: yaw.value, tilt: tilt.value }));
  const innerRoof = useAnimatedStyle(() => ({ transform: [{ rotate: rad(frame.value.roof.rsr.beta) }] }));
  const innerNs = useAnimatedStyle(() => ({ transform: [{ rotate: rad(frame.value.ns.rsr.beta) }] }));
  const innerEw = useAnimatedStyle(() => ({ transform: [{ rotate: rad(frame.value.ew.rsr.beta) }] }));
  const inner = { roof: innerRoof, ns: innerNs, ew: innerEw };

  // Painter's order, re-sorted only when the yaw crosses a bucket edge.
  // Starts at the default camera's bucket; the reaction's first run corrects it.
  const [bucket, setBucket] = useState(() => orderBucket(DEFAULT_YAW));
  useAnimatedReaction(
    () => orderBucket(yaw.value),
    (b, prev) => {
      if (b !== prev) scheduleOnRN(setBucket, b);
    },
  );
  const order = useMemo(() => paintOrder(boxesOf(plan), bucketYaw(bucket)), [plan, bucket]);
  const highlight = highlightId ? plan.places.findIndex((p) => p.id === highlightId) : -1;
  const floorZ = (plan.floors[0]?.elevation ?? 0) + 0.5;

  const face = (p: Painted, kind: FaceKind) => (
    <LiveFace
      key={kind}
      kind={kind}
      box={p.box}
      frame={frame}
      inner={inner[kind]}
      pivot={pivot}
      k={k}
      color={faceColor(p, kind)}
      edge={kind === 'roof' ? p.edge : undefined}
      dim={p.dim}
    />
  );

  return (
    <View style={{ width: plan.width * k, height: plan.height * k }} {...DECORATIVE}>
      {slabs.map((p) => (
        <Fragment key={p.key}>{FACE_KINDS.map((kind) => face(p, kind))}</Fragment>
      ))}
      {order.map((i) => (
        <Fragment key={places[i].key}>
          {FACE_KINDS.map((kind) => face(places[i], kind))}
          {i === highlight ? (
            <Pulse box={places[i].box} frame={frame} inner={innerRoof} pivot={pivot} k={k} />
          ) : null}
        </Fragment>
      ))}
      {labels.map((l) => (
        <LiveLabel key={l.key} l={l} k={k} frame={frame} pivot={pivot} />
      ))}
      {route && route.length > 1 ? (
        <>
          <LiveFace
            kind="roof"
            box={{ x: 0, y: 0, w: plan.width, h: plan.height, z0: floorZ, height: 0 }}
            frame={frame}
            inner={innerRoof}
            pivot={pivot}
            k={k}
            dim={1}>
            <RouteLine points={route} k={k} progress={routeProgress} zoom={zoom} />
          </LiveFace>
          <Pin p={route[route.length - 1]} z={floorZ} k={k} frame={frame} pivot={pivot} zoom={zoom} progress={routeProgress} />
          {walk ? <Walker points={route} z={floorZ} k={k} frame={frame} pivot={pivot} zoom={zoom} walk={walk} /> : null}
        </>
      ) : null}
    </View>
  );
}

/** A soft ring that breathes on the destination's roof. Still under Reduce Motion. */
function Pulse({
  box,
  frame,
  inner,
  pivot,
  k,
}: {
  box: Box;
  frame: SharedValue<CameraFrame>;
  inner: ReturnType<typeof useAnimatedStyle>;
  pivot: Pivot;
  k: number;
}) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = 0;
    if (!reduce) t.value = withRepeat(withTiming(1, { duration: 1100 }), -1, true);
  }, [box, reduce, t]);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 1], [0.9, 0.25]),
    transform: [{ scale: interpolate(t.value, [0, 1], [1, 1.06]) }],
  }));
  const pad = 8;
  const ring: Box = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2, z0: box.z0, height: box.height + 0.5 };
  return (
    <LiveFace kind="roof" box={ring} frame={frame} inner={inner} pivot={pivot} k={k} dim={1}>
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            borderRadius: 14 * k,
            borderWidth: Math.max(2, 4 * k),
            borderColor: colors.accent,
          },
          style,
        ]}
      />
    </LiveFace>
  );
}

const ROUTE_WIDTH = 9;

/** The walk, as bars on the floor that draw themselves in from the start. */
function RouteLine({
  points,
  k,
  progress,
  zoom,
}: {
  points: Point[];
  k: number;
  progress?: SharedValue<number>;
  zoom?: SharedValue<number>;
}) {
  const colors = useTheme();
  const segs = useMemo(() => {
    const lens = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
    const total = lens.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return lens.map((len, i) => {
      const a = points[i];
      const b = points[i + 1];
      const f0 = acc / total;
      acc += len;
      return { a, len, angle: Math.atan2(b.y - a.y, b.x - a.x), f0, f1: acc / total };
    });
  }, [points]);
  const t = ROUTE_WIDTH * k;
  return (
    <>
      {segs.map((s, i) => (
        <Segment key={i} {...s} k={k} t={t} color={colors.accent} progress={progress} />
      ))}
      {/* Round the joints so turns do not show a notch. */}
      {points.slice(1, -1).map((p, i) => (
        <Joint key={i} p={p} t={t} k={k} color={colors.accent} at={segs[i].f1} progress={progress} />
      ))}
      <StartDot p={points[0]} k={k} zoom={zoom} />
    </>
  );
}

function Segment({
  a,
  len,
  angle,
  f0,
  f1,
  k,
  t,
  color,
  progress,
}: {
  a: Point;
  len: number;
  angle: number;
  f0: number;
  f1: number;
  k: number;
  t: number;
  color: string;
  progress?: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const p = progress ? progress.value : 1;
    const span = f1 - f0 || 1;
    const shown = Math.min(1, Math.max(0, (p - f0) / span));
    return { transform: [{ rotate: `${angle}rad` }, { scaleX: shown }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: a.x * k,
          top: a.y * k - t / 2,
          width: len * k,
          height: t,
          borderRadius: t / 2,
          backgroundColor: color,
          transformOrigin: 'left center',
        },
        style,
      ]}
    />
  );
}

function Joint({
  p,
  t,
  k,
  color,
  at,
  progress,
}: {
  p: Point;
  t: number;
  k: number;
  color: string;
  at: number;
  progress?: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => ({ opacity: !progress || progress.value >= at ? 1 : 0 }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: p.x * k - t / 2, top: p.y * k - t / 2, width: t, height: t, borderRadius: t / 2, backgroundColor: color },
        style,
      ]}
    />
  );
}

/** The start, painted on the floor. Counter-scaled so it stays a finger's size. */
function StartDot({ p, k, zoom }: { p: Point; k: number; zoom?: SharedValue<number> }) {
  const colors = useTheme();
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 / (zoom ? zoom.value : 1) }] }));
  const d = 18;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: p.x * k - d / 2,
          top: p.y * k - d / 2,
          width: d,
          height: d,
          borderRadius: d / 2,
          backgroundColor: colors.surface,
          borderWidth: 5,
          borderColor: colors.accent,
        },
        style,
      ]}
    />
  );
}

const MARKER = 30;

/** The destination pin, upright, shown once the route has drawn in. */
function Pin({
  p,
  z,
  k,
  frame,
  pivot,
  zoom,
  progress,
}: {
  p: Point;
  z: number;
  k: number;
  frame: SharedValue<CameraFrame>;
  pivot: Pivot;
  zoom: SharedValue<number>;
  progress?: SharedValue<number>;
}) {
  const colors = useTheme();
  const style = useAnimatedStyle(() => {
    const u = project(p.x, p.y, z, frame.value.cam, pivot);
    const shown = !progress || progress.value >= 0.98 ? 1 : 0;
    return {
      opacity: shown,
      transform: [
        { translateX: u.x * k - MARKER / 2 },
        { translateY: u.y * k - MARKER - 4 },
        { scale: 1 / zoom.value },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: 0,
          top: 0,
          width: MARKER,
          height: MARKER,
          borderRadius: MARKER / 2,
          backgroundColor: colors.accent,
          borderWidth: 2,
          borderColor: colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
          transformOrigin: 'center bottom',
        },
        style,
      ]}>
      <Icon name="mappin" size={16} color={colors.onAccent} />
    </Animated.View>
  );
}

const FIGURE_W = 16;
const FIGURE_H = 34;

/**
 * A small person who walks the route: head, body and two legs, in the accent
 * colour, feet on the floor at their spot on the route. They face the way they
 * are going (mirrored when travel is leftward on screen) and swing their legs
 * while moving.
 */
function Walker({
  points,
  z,
  k,
  frame,
  pivot,
  zoom,
  walk,
}: {
  points: Point[];
  z: number;
  k: number;
  frame: SharedValue<CameraFrame>;
  pivot: Pivot;
  zoom: SharedValue<number>;
  walk: SharedValue<number>;
}) {
  const colors = useTheme();
  const path = useMemo(() => {
    const lens = cumulativeLengths(points);
    return { xs: points.map((p) => p.x), ys: points.map((p) => p.y), lens, total: lens[lens.length - 1] };
  }, [points]);
  const style = useAnimatedStyle(() => {
    const pose = walkerAt(path.xs, path.ys, path.lens, walk.value);
    const cam = frame.value.cam;
    const u = project(pose.x, pose.y, z, cam, pivot);
    const d = projectDir(Math.cos(pose.heading), Math.sin(pose.heading), 0, cam);
    return {
      transform: [
        { translateX: u.x * k - FIGURE_W / 2 },
        { translateY: u.y * k - FIGURE_H },
        { scale: 1 / zoom.value },
        { scaleX: d.x < 0 ? -1 : 1 },
      ],
    };
  });
  // A stride every 12 plan units (1.2 m), legs still once arrived.
  const legA = useAnimatedStyle(() => {
    const moving = walk.value > 0 && walk.value < 1;
    const swing = moving ? Math.sin((walk.value * path.total * Math.PI) / 6) * 28 : 0;
    return { transform: [{ rotate: `${swing}deg` }] };
  });
  const legB = useAnimatedStyle(() => {
    const moving = walk.value > 0 && walk.value < 1;
    const swing = moving ? -Math.sin((walk.value * path.total * Math.PI) / 6) * 28 : 0;
    return { transform: [{ rotate: `${swing}deg` }] };
  });
  const leg = { position: 'absolute' as const, top: 22, left: 5, width: 5, height: 12, borderRadius: 2.5, backgroundColor: colors.accent, transformOrigin: 'center top' };
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, top: 0, width: FIGURE_W, height: FIGURE_H, transformOrigin: 'center bottom' }, style]}>
      <View
        style={{ position: 'absolute', left: 0, right: 0, bottom: -3, height: 6, borderRadius: 3, backgroundColor: colors.scrim }}
      />
      <Animated.View style={[leg, legA]} />
      <Animated.View style={[leg, { left: 7 }, legB]} />
      <View
        style={{
          position: 'absolute',
          left: 2,
          top: 10,
          width: 12,
          height: 15,
          borderRadius: 6,
          backgroundColor: colors.accent,
          borderWidth: 1.5,
          borderColor: colors.surface,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: 3,
          top: 0,
          width: 11,
          height: 11,
          borderRadius: 5.5,
          backgroundColor: colors.accent,
          borderWidth: 1.5,
          borderColor: colors.surface,
        }}
      />
      {/* The face side, so the figure reads as facing its way. */}
      <View style={{ position: 'absolute', left: 10, top: 4, width: 3, height: 3, borderRadius: 1.5, backgroundColor: colors.surface }} />
    </Animated.View>
  );
}

// ── The still map ──────────────────────────────────────────────────────────

/**
 * The same 3D floor as plain Views with fixed styles: no gestures, no
 * animation, no shared values. For the mini maps and the Home card.
 */
export function StaticFloorPlan({
  plan,
  k,
  camera,
  highlightId,
  labels = true,
}: {
  plan: VenuePlan;
  k: number;
  camera: Camera;
  highlightId?: string | null;
  labels?: boolean;
}) {
  const pivot = useMemo(() => pivotOf(plan), [plan]);
  const { places, slabs } = useBoxes(plan, highlightId, null);
  const specs = useLabels(plan, highlightId, null, undefined, true);
  const frame = useMemo(() => cameraFrame(camera), [camera]);
  const order = useMemo(() => paintOrder(boxesOf(plan), camera.yaw), [plan, camera.yaw]);
  const face = (p: Painted, kind: FaceKind) => (
    <StaticFace
      key={kind}
      kind={kind}
      box={p.box}
      frame={frame}
      pivot={pivot}
      k={k}
      color={faceColor(p, kind)}
      edge={kind === 'roof' ? p.edge : undefined}
      dim={p.dim}
    />
  );
  return (
    <View style={{ width: plan.width * k, height: plan.height * k }} {...DECORATIVE}>
      {slabs.map((p) => (
        <Fragment key={p.key}>{FACE_KINDS.map((kind) => face(p, kind))}</Fragment>
      ))}
      {order.map((i) => (
        <Fragment key={places[i].key}>{FACE_KINDS.map((kind) => face(places[i], kind))}</Fragment>
      ))}
      {labels
        ? specs
            .filter((l) => !l.key.startsWith('floor-'))
            .map((l) => <StaticLabel key={l.key} l={l} k={k} cam={camera} pivot={pivot} />)
        : null}
    </View>
  );
}
