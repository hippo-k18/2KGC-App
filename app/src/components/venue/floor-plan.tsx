import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { AvatarTints } from '@/constants/theme';
import type { PlaceKind, VenuePlace, VenuePlan } from '@/data/demo/venue';
import { useScheme, useTheme } from '@/hooks/use-theme';
import type { Occupant, Point } from '@/lib/venue/route-core';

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

interface FloorPlanProps {
  plan: VenuePlan;
  /** Pixels per plan unit. */
  k: number;
  /** Highlighted (and pulsing) place. */
  highlightId?: string | null;
  /** Fade everything outside this group. */
  focusGroup?: PlaceGroup | null;
  occupants?: Record<string, Occupant[]>;
  /** The map screen's current zoom, so pins keep a constant size. */
  zoom?: SharedValue<number>;
  route?: Point[] | null;
  /** 0 to 1, how much of the route is drawn. */
  routeProgress?: SharedValue<number>;
  /** Mini map: no pulse, fewer labels. */
  still?: boolean;
}

/**
 * The floor, drawn with plain Views at `k` pixels per plan unit.
 *
 * No SVG: `react-native-svg` is a native module this app does not ship, so
 * every shape is a rounded rectangle and the route is a chain of thin rotated
 * bars. Labels are sized in plan units so they grow and shrink with the map.
 */
export function FloorPlan({
  plan,
  k,
  highlightId,
  focusGroup,
  occupants,
  zoom,
  route,
  routeProgress,
  still,
}: FloorPlanProps) {
  const sw = usePlaceSwatches();
  const colors = useTheme();
  const highlight = highlightId ? plan.places.find((p) => p.id === highlightId) : null;
  // The hall first so booths sit on top of it.
  const ordered = useMemo(
    () => [...plan.places].sort((a, b) => Number(b.kind === 'hall') - Number(a.kind === 'hall')),
    [plan],
  );

  return (
    <View style={{ width: plan.width * k, height: plan.height * k }} {...DECORATIVE}>
      <View
        style={{
          position: 'absolute',
          left: plan.floor.x * k,
          top: plan.floor.y * k,
          width: plan.floor.w * k,
          height: plan.floor.h * k,
          borderRadius: 18 * k,
          backgroundColor: sw.floor,
        }}
      />
      {plan.labels.map((l) => (
        <Text
          key={l.text}
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            left: (l.x - 100) * k,
            width: 200 * k,
            top: (l.y - 8) * k,
            textAlign: 'center',
            fontSize: 12 * k,
            lineHeight: 16 * k,
            fontWeight: '600',
            letterSpacing: 1 * k,
            color: colors.textTertiary,
            textTransform: 'uppercase',
          }}>
          {l.text}
        </Text>
      ))}
      {ordered.map((p) => (
        <PlaceShape
          key={p.id}
          place={p}
          k={k}
          swatch={p.kind === 'hall' ? sw.hall : sw[groupOf(p.kind)]}
          dimmed={Boolean(focusGroup && groupOf(p.kind) !== focusGroup && p.kind !== 'hall')}
          highlighted={p.id === highlightId}
          occupant={occupants?.[p.id]?.[0]?.name}
          still={still}
        />
      ))}
      {highlight && !still ? <Pulse place={highlight} k={k} /> : null}
      {route && route.length > 1 ? <RouteLine points={route} k={k} progress={routeProgress} zoom={zoom} /> : null}
    </View>
  );
}

function PlaceShape({
  place,
  k,
  swatch,
  dimmed,
  highlighted,
  occupant,
  still,
}: {
  place: VenuePlace;
  k: number;
  swatch: Swatch;
  dimmed: boolean;
  highlighted: boolean;
  occupant?: string;
  still?: boolean;
}) {
  const colors = useTheme();
  const { x, y, w, h } = place.rect;
  const isBooth = place.kind === 'booth';
  const isHall = place.kind === 'hall';
  const small = w < 110 || h < 45;
  const font = isBooth ? 15 : small ? 12 : 19;
  return (
    <View
      style={{
        position: 'absolute',
        left: x * k,
        top: y * k,
        width: w * k,
        height: h * k,
        borderRadius: (isBooth ? 5 : 10) * k,
        backgroundColor: highlighted ? colors.accent : swatch.fill,
        borderWidth: Math.max(1, 1.5 * k),
        borderColor: highlighted ? colors.accent : swatch.border,
        opacity: dimmed ? 0.3 : 1,
        alignItems: 'center',
        justifyContent: isHall ? 'flex-end' : 'center',
        padding: 3 * k,
        overflow: 'hidden',
      }}>
      {isBooth ? (
        <>
          <Text
            allowFontScaling={false}
            style={{
              fontSize: font * k,
              lineHeight: font * 1.2 * k,
              fontWeight: '700',
              color: highlighted ? colors.onAccent : swatch.text,
            }}>
            {place.booth}
          </Text>
          {occupant && !still ? (
            <Text
              allowFontScaling={false}
              numberOfLines={2}
              style={{
                fontSize: 7 * k,
                lineHeight: 8 * k,
                textAlign: 'center',
                color: highlighted ? colors.onAccent : swatch.text,
              }}>
              {occupant}
            </Text>
          ) : null}
        </>
      ) : (
        <Text
          allowFontScaling={false}
          numberOfLines={2}
          style={{
            fontSize: font * k,
            lineHeight: font * 1.2 * k,
            fontWeight: '600',
            textAlign: 'center',
            marginBottom: isHall ? 4 * k : 0,
            color: highlighted ? colors.onAccent : swatch.text,
          }}>
          {place.name}
        </Text>
      )}
    </View>
  );
}

/** A soft ring that breathes around the destination. Still under Reduce Motion. */
function Pulse({ place, k }: { place: VenuePlace; k: number }) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = 0;
    if (!reduce) t.value = withRepeat(withTiming(1, { duration: 1100 }), -1, true);
  }, [place.id, reduce, t]);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 1], [0.9, 0.25]),
    transform: [{ scale: interpolate(t.value, [0, 1], [1, 1.06]) }],
  }));
  const pad = 8;
  const { x, y, w, h } = place.rect;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: (x - pad) * k,
          top: (y - pad) * k,
          width: (w + pad * 2) * k,
          height: (h + pad * 2) * k,
          borderRadius: 14 * k,
          borderWidth: Math.max(2, 4 * k),
          borderColor: colors.accent,
        },
        style,
      ]}
    />
  );
}

const ROUTE_WIDTH = 9;

/** The walk, as bars that draw themselves in from the start. */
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
  const end = points[points.length - 1];
  const start = points[0];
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
      <Marker p={start} k={k} zoom={zoom} kind="start" />
      <Marker p={end} k={k} zoom={zoom} kind="end" progress={progress} />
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

const MARKER = 30;

/**
 * Start dot and destination pin. Counter-scaled against the map's zoom so they
 * stay a finger's size however far in or out the map is.
 */
function Marker({
  p,
  k,
  zoom,
  kind,
  progress,
}: {
  p: Point;
  k: number;
  zoom?: SharedValue<number>;
  kind: 'start' | 'end';
  progress?: SharedValue<number>;
}) {
  const colors = useTheme();
  const style = useAnimatedStyle(() => {
    const z = zoom ? zoom.value : 1;
    const shown = kind === 'start' || !progress ? 1 : progress.value >= 0.98 ? 1 : 0;
    return { opacity: shown, transform: [{ scale: 1 / z }] };
  });
  if (kind === 'start') {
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
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: p.x * k - MARKER / 2,
          top: p.y * k - MARKER - 4,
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
