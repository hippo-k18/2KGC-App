import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { DECORATIVE } from '@/components/a11y';
import { BottomSheet } from '@/components/bottom-sheet';
import { Button } from '@/components/button';
import { EmptyState } from '@/components/empty-state';
import { DropdownFilter } from '@/components/dropdown-filter';
import { Chevron, Icon, type IconName } from '@/components/icon';
import { PushedHeader } from '@/components/pushed-header';
import { SampleTag } from '@/components/sample-tag';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { FloorPlan, groupOf, rad, usePlaceSwatches, type PlaceGroup } from '@/components/venue/floor-plan';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { placeHeight, VENUE, type Rect, type VenuePlace } from '@/data/demo/venue';
import { useTheme } from '@/hooks/use-theme';
import { entryOccupants } from '@/lib/data/sponsor-list-core';
import { useSponsorList } from '@/lib/data/sponsor-list';
import { useVenueMapAvailable } from '@/lib/data/app-content';
import { formatDayTab, formatTime, useSessions } from '@/lib/data/sessions';
import {
  bucketYaw,
  clampAxis,
  DEFAULT_TILT,
  DEFAULT_YAW,
  frameBounds,
  frameClearOf,
  hitTest,
  keepAnchor,
  orderBucket,
  paintOrder,
  projectedBounds,
  tiltAfterDrag,
  wrapAngle,
  type Camera,
} from '@/lib/venue/projection-core';
import {
  boundsOf,
  unionRect,
  KIND_LABEL,
  isRoomKind,
  nearestNode,
  NODE_START_PREFIX,
  occupantIndex,
  placeAt,
  placeById,
  resolveStart,
  routeTo,
  searchPlaces,
  sessionInRoom,
  type RouteStep,
  type StepTurn,
} from '@/lib/venue/route-core';
import { boxesOf, pivotOf, SLAB, topOf } from '@/lib/venue/scene-core';

/**
 * The plan is laid out at this multiple of "whole floor fits" and scaled down,
 * so zooming in shrinks the scale-down rather than blowing up a small layer:
 * text stays sharp up to this zoom on iOS, which rasterises a scaled view.
 */
const RENDER_ZOOM = 3;
/** Furthest zoom in, as a multiple of "whole floor fits". */
const MAX_ZOOM = 6;
/** Furthest out: a little under "whole floor fits", since a turned floor is wider. */
const MIN_ZOOM = 0.6;
const FRAME_MS = 450;
/** Below this tilt the map counts as flat, for the 2D/3D button. */
const TILT_FLAT = 0.1;
/** Points between the opening view of the venue and the edges of its free area. */
const OVERVIEW_MARGIN = 16;
/** How long the route takes to draw in. */
const DRAW_MS = 900;

const BOXES = boxesOf(VENUE);
const PIVOT = pivotOf(VENUE);
const FLOOR = { ...VENUE.floor };
const TOP = topOf(VENUE);

/** The floor's extent on screen, in u-space, for the current camera. */
function floorBounds(yaw: number, tilt: number): Rect {
  'worklet';
  return projectedBounds(FLOOR, -SLAB, TOP, { yaw, tilt }, PIVOT);
}

/** Keep the middle of the (visible) view over the floor. */
function clampToFloor(x: number, y: number, scaleE: number, vw: number, vh: number, yaw: number, tilt: number) {
  'worklet';
  const b = floorBounds(yaw, tilt);
  return { x: clampAxis(x, scaleE, vw, b.x, b.w), y: clampAxis(y, scaleE, vh, b.y, b.h) };
}

const LEGEND: { group: PlaceGroup; label: string }[] = [
  { group: 'rooms', label: 'Rooms' },
  { group: 'booths', label: 'Booths' },
  { group: 'food', label: 'Food' },
  { group: 'restrooms', label: 'Restrooms' },
];

function clamp(v: number, lo: number, hi: number): number {
  'worklet';
  return Math.min(hi, Math.max(lo, v));
}

export default function VenueMapScreen() {
  const venueMap = useVenueMapAvailable();
  const params = useLocalSearchParams<{ to?: string; from?: string; q?: string }>();
  const header = (
    <PushedHeader
      title="Venue map"
      backTitle="Home"
      backHref="/home"
      headerTitle={() => (
        <Text variant="heading" accessibilityRole="header">
          Venue map
        </Text>
      )}
    />
  );

  // The plan is a bundled sample; there is no real floor plan the app can
  // read. With the venue section switched to real data there is nothing to
  // draw, and every entry point to this screen hides itself the same way.
  if (!venueMap) {
    return (
      <>
        {header}
        <EmptyState icon="mappin.and.ellipse" title="No venue map yet" />
      </>
    );
  }

  return (
    <>
      {header}
      {/* Keyed on the link, so "Show on map" from another screen re-opens the
          map on the new destination instead of keeping the old state. */}
      <MapView
        key={[params.to, params.from, params.q].map((v) => (typeof v === 'string' ? v : '')).join('|')}
        initialTo={typeof params.to === 'string' ? params.to : undefined}
        initialFrom={typeof params.from === 'string' ? params.from : undefined}
        initialQuery={typeof params.q === 'string' ? params.q : ''}
      />
    </>
  );
}

function MapView({
  initialTo,
  initialFrom,
  initialQuery,
}: {
  initialTo?: string;
  initialFrom?: string;
  initialQuery: string;
}) {
  const colors = useTheme();
  const swatches = usePlaceSwatches();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();

  const startTo = placeById(initialTo) ? initialTo! : null;
  const [selectedId, setSelectedId] = useState<string | null>(startTo);
  const [directions, setDirections] = useState(Boolean(startTo));
  const [fromId, setFromId] = useState(
    initialFrom && resolveStart(initialFrom) ? initialFrom : VENUE.defaultStart,
  );
  const [picking, setPicking] = useState(false);
  const [choosingFrom, setChoosingFrom] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [focusGroup, setFocusGroup] = useState<PlaceGroup | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [panelH, setPanelH] = useState(0);

  // The one Sponsors list (T523): a booth is labelled with whoever has the
  // stand, sponsor or not, and a sponsor without one is not on the floor.
  const { entries } = useSponsorList();
  const { sessions } = useSessions();
  const occupants = useMemo(() => {
    const on = entryOccupants(entries ?? []);
    return occupantIndex(on.sponsors, on.exhibitors);
  }, [entries]);
  const label = useCallback(
    (p: VenuePlace) => {
      const who = occupants[p.id]?.[0]?.name;
      return p.kind === 'booth' && who ? `${p.name} (${who})` : p.name;
    },
    [occupants],
  );

  const selected = placeById(selectedId);
  const route = useMemo(
    () => (directions && selectedId ? routeTo(fromId, selectedId, VENUE, label) : null),
    [directions, selectedId, fromId, label],
  );
  const routeKey = route ? `${route.from.id}>${route.to.id}` : '';

  // ── Camera: pan, zoom, turn and tilt ───────────────────────────────────
  // Pan and zoom move one container (translate + scale), so they never touch
  // the faces. Turning and tilting change `yaw` and `tilt`, which the faces
  // read on the UI thread.
  const fit = view.w ? Math.min(view.w / VENUE.width, view.h / VENUE.height) : 1;
  const k = fit * RENDER_ZOOM;
  const minS = MIN_ZOOM / RENDER_ZOOM;
  const maxS = MAX_ZOOM / RENDER_ZOOM;
  const s = useSharedValue(minS);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const yaw = useSharedValue(DEFAULT_YAW);
  const tilt = useSharedValue(DEFAULT_TILT);
  const [threeD, setThreeD] = useState(true);
  const progress = useSharedValue(1);

  // The part of the map the bottom panel leaves showing. Vertical clamping
  // keeps the middle of this strip over the floor, not the middle of the whole
  // view, so a framed route is not pushed down under the panel.
  const visibleH = view.h ? Math.max(120, view.h - panelH) : 0;
  // Where the button column ends, so the overview frames the floor clear of it.
  const [controls, setControls] = useState<{ left: number; bottom: number } | null>(null);

  const currentCam = useCallback((): Camera => ({ yaw: yaw.value, tilt: tilt.value }), [yaw, tilt]);

  const applyFrame = useCallback(
    (scaleE: number, x: number, y: number, cam?: Camera) => {
      const to = cam ?? currentCam();
      const c = clampToFloor(x, y, scaleE, view.w, visibleH, to.yaw, to.tilt);
      const t = { duration: reduceMotion ? 0 : FRAME_MS };
      s.value = withTiming(scaleE / k, t);
      tx.value = withTiming(c.x, t);
      ty.value = withTiming(c.y, t);
      if (cam) {
        yaw.value = withTiming(cam.yaw, t);
        tilt.value = withTiming(cam.tilt, t);
      }
    },
    [k, view.w, visibleH, reduceMotion, s, tx, ty, yaw, tilt, currentCam],
  );

  /** Fit a raised rect into the part of the map the bottom panel does not cover. */
  const frameRect = useCallback(
    (rect: Rect, top: number, pad: number, maxZoom: number, cam?: Camera) => {
      if (!view.w) return;
      const c = cam ?? currentCam();
      const b = projectedBounds(rect, 0, top, c, PIVOT);
      const f = frameBounds(b, view.w, visibleH, pad, minS * k, fit * maxZoom);
      applyFrame(f.scale, f.x, f.y, cam);
    },
    [view.w, visibleH, fit, k, minS, applyFrame, currentCam],
  );

  /** The whole floor, as big as it goes clear of the buttons in the top right. */
  const frameWhole = useCallback(
    (cam?: Camera) => {
      if (!view.w) return;
      const b = floorBounds((cam ?? currentCam()).yaw, (cam ?? currentCam()).tilt);
      const f = controls
        ? frameClearOf(b, view.w, view.h, controls, OVERVIEW_MARGIN)
        : frameBounds(b, view.w, view.h, 8, 0, Infinity);
      applyFrame(f.scale, f.x, f.y, cam);
    },
    [view.w, view.h, controls, applyFrame, currentCam],
  );

  /** Frame what matters now: the route, else the selection, else the floor. */
  const frameFocus = useCallback(
    (cam?: Camera) => {
      // The route and the whole destination, so a room at the edge of the
      // floor is not cut off at the top of the map.
      if (route) frameRect(unionRect(boundsOf(route.points), route.to.rect), placeHeight(route.to), 50, 3, cam);
      else if (selected) frameRect(selected.rect, placeHeight(selected), 150, 3, cam);
      else frameWhole(cam);
    },
    [route, selected, frameRect, frameWhole],
  );

  useEffect(() => {
    if (!selectedId) setPanelH(0);
  }, [selectedId]);

  // The size the overview was last framed for. The first layout can arrive
  // before the search row and legend settle, so a later size reframes it.
  const framedOnce = useRef('');
  useEffect(() => {
    if (!view.w) return;
    const size = `${view.w}x${view.h}:${controls?.left ?? 0},${controls?.bottom ?? 0}`;
    if (route || selected || framedOnce.current !== size) frameFocus();
    framedOnce.current = size;
    // Framing follows the route, the selection and the room left for the map,
    // not every new callback identity.
  }, [routeKey, selectedId, panelH, view.w, view.h, controls]);

  // Draw the route in. Under Reduce Motion the route is simply there.
  useEffect(() => {
    if (!routeKey) return;
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: DRAW_MS });
  }, [routeKey, reduceMotion, progress]);

  const onTap = useCallback(
    (x: number, y: number) => {
      Keyboard.dismiss();
      const scaleE = s.value * k;
      const cam = currentCam();
      // Back through the camera: the nearest box whose line of sight the tap
      // crosses, else the floor.
      const hit = hitTest(
        { x: (x - tx.value) / scaleE, y: (y - ty.value) / scaleE },
        cam,
        PIVOT,
        BOXES,
        paintOrder(BOXES, bucketYaw(orderBucket(cam.yaw))),
      );
      const pt = hit.point;
      const place = placeAt(pt);
      if (picking) {
        setFromId(place && place.kind !== 'hall' ? place.id : `${NODE_START_PREFIX}${nearestNode(pt).id}`);
        setPicking(false);
        return;
      }
      if (place) {
        setSelectedId(place.id);
        setDirections(false);
      } else if (!directions) {
        setSelectedId(null);
      }
    },
    [k, picking, directions, s, tx, ty, currentCam],
  );

  const gesture = useMemo(() => {
    const vw = view.w;
    const vh = visibleH;
    // One finger moves the map. Two fingers pinch, turn and tilt.
    const pan = Gesture.Pan()
      .maxPointers(1)
      .averageTouches(true)
      .onChange((e) => {
        const c = clampToFloor(tx.value + e.changeX, ty.value + e.changeY, s.value * k, vw, vh, yaw.value, tilt.value);
        tx.value = c.x;
        ty.value = c.y;
      });
    const pinch = Gesture.Pinch().onChange((e) => {
      const next = clamp(s.value * e.scaleChange, minS, maxS);
      const f = next / s.value;
      s.value = next;
      const c = clampToFloor(
        e.focalX - (e.focalX - tx.value) * f,
        e.focalY - (e.focalY - ty.value) * f,
        next * k,
        vw,
        vh,
        yaw.value,
        tilt.value,
      );
      tx.value = c.x;
      ty.value = c.y;
    });
    // Two fingers turning turn the map about the point between them.
    const rotate = Gesture.Rotation()
      .onChange((e) => {
        const scaleE = s.value * k;
        const from = { yaw: yaw.value, tilt: tilt.value };
        const to = { yaw: yaw.value + e.rotationChange, tilt: tilt.value };
        const t = keepAnchor(e.anchorX, e.anchorY, tx.value, ty.value, scaleE, from, to, PIVOT);
        const c = clampToFloor(t.x, t.y, scaleE, vw, vh, to.yaw, to.tilt);
        yaw.value = to.yaw;
        tx.value = c.x;
        ty.value = c.y;
      })
      .onEnd(() => {
        yaw.value = wrapAngle(yaw.value);
      });
    // Two fingers dragged up or down together tip the map (T498), keeping the
    // point between them in place. Mostly vertical, so a pinch or a turn
    // does not tilt it by accident.
    const tiltDrag = Gesture.Pan()
      .minPointers(2)
      .maxPointers(2)
      .averageTouches(true)
      .activeOffsetY([-14, 14])
      .failOffsetX([-40, 40])
      .onChange((e) => {
        const scaleE = s.value * k;
        const from = { yaw: yaw.value, tilt: tilt.value };
        const to = { yaw: yaw.value, tilt: tiltAfterDrag(tilt.value, e.changeY) };
        if (to.tilt === from.tilt) return;
        const t = keepAnchor(e.x, e.y, tx.value, ty.value, scaleE, from, to, PIVOT);
        const c = clampToFloor(t.x, t.y, scaleE, vw, vh, to.yaw, to.tilt);
        tilt.value = to.tilt;
        tx.value = c.x;
        ty.value = c.y;
      })
      .onEnd(() => {
        scheduleOnRN(setThreeD, tilt.value > TILT_FLAT);
      });
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((e) => {
        // Zoom in on the spot, or back out once fully in.
        const next = s.value >= maxS * 0.95 ? minS : clamp(s.value * 2, minS, maxS);
        const f = next / s.value;
        const c = clampToFloor(
          e.x - (e.x - tx.value) * f,
          e.y - (e.y - ty.value) * f,
          next * k,
          vw,
          vh,
          yaw.value,
          tilt.value,
        );
        const t = { duration: 300 };
        tx.value = withTiming(c.x, t);
        ty.value = withTiming(c.y, t);
        s.value = withTiming(next, t);
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .onEnd((e) => onTap(e.x, e.y));
    return Gesture.Race(
      Gesture.Simultaneous(pan, pinch, rotate, tiltDrag),
      Gesture.Exclusive(doubleTap, tap),
    );
  }, [view.w, visibleH, k, minS, maxS, s, tx, ty, yaw, tilt, onTap]);

  const zoomBy = (factor: number) => {
    const next = Math.min(maxS, Math.max(minS, s.value * factor));
    const f = next / s.value;
    const cx = view.w / 2;
    const cy = visibleH / 2;
    applyFrame(next * k, cx - (cx - tx.value) * f, cy - (cy - ty.value) * f);
  };

  /** Flat top-down view and back, keeping the middle of the map in place. */
  const toggleTilt = () => {
    const from = currentCam();
    const to = { yaw: from.yaw, tilt: threeD ? 0 : DEFAULT_TILT };
    const scaleE = s.value * k;
    const t = keepAnchor(view.w / 2, visibleH / 2, tx.value, ty.value, scaleE, from, to, PIVOT);
    applyFrame(scaleE, t.x, t.y, to);
    setThreeD(!threeD);
  };

  /** North up, the 3D angle, and the route or place (or whole floor) in view. */
  const resetView = () => {
    // Undo any whole turns first, so the reset does not spin round them.
    yaw.value = wrapAngle(yaw.value);
    setThreeD(true);
    frameFocus({ yaw: DEFAULT_YAW, tilt: DEFAULT_TILT });
  };

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: s.value }],
  }));
  // The arrow turns with the map and lies back as it tilts, so the button
  // shows the view it resets.
  const compassStyle = useAnimatedStyle(() => ({
    transform: [{ perspective: 120 }, { rotateX: `${tilt.value * 0.8}rad` }, { rotate: rad(yaw.value) }],
  }));

  // ── Search ──────────────────────────────────────────────────────────────
  const hits = useMemo(() => searchPlaces(query, occupants).slice(0, 12), [query, occupants]);
  const choose = (id: string) => {
    Keyboard.dismiss();
    setQuery('');
    setSelectedId(id);
    setDirections(false);
  };

  const startName = resolveStart(fromId)?.name ?? 'Main entrance';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingHorizontal: Layout.cardGutter, paddingBottom: Spacing.sm, gap: Spacing.sm }}>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search rooms, booths, sponsors" />
        {/* Wraps, so at the largest text size the Sample label drops below the filter instead of off screen (T615). */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm }}>
          <DropdownFilter
            mode="single"
            options={LEGEND.map((l) => ({ id: l.group, label: l.label, color: swatches[l.group].text }))}
            selected={focusGroup ? [focusGroup] : []}
            onChange={(next) => setFocusGroup((next[0] as PlaceGroup | undefined) ?? null)}
            allLabel="All places"
            noun="Places"
            title="Show on the map"
            icon="mappin.and.ellipse"
          />
          {VENUE.sample ? <SampleTag label="Sample floor plan" testID="map-sample" /> : null}
        </View>
      </View>

      <View
        style={{ flex: 1, overflow: 'hidden', backgroundColor: colors.background }}
        onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {view.w ? (
          <GestureDetector gesture={gesture}>
            <View
              style={{ flex: 1 }}
              accessible
              accessibilityRole="image"
              accessibilityLabel={VENUE.sample ? 'Sample floor plan' : `Floor plan of ${VENUE.name}`}>
              <Animated.View style={[{ position: 'absolute', left: 0, top: 0, transformOrigin: 'left top' }, contentStyle]}>
                <FloorPlan
                  plan={VENUE}
                  k={k}
                  yaw={yaw}
                  tilt={tilt}
                  zoom={s}
                  highlightId={selectedId}
                  focusGroup={focusGroup}
                  occupants={occupants}
                  route={route?.points}
                  routeProgress={progress}
                />
              </Animated.View>
            </View>
          </GestureDetector>
        ) : null}

        {/* Buttons for everything the gestures do: pinch and two-finger turns
            are not available to everyone. */}
        <View
          style={{ position: 'absolute', right: Spacing.md, top: Spacing.md, gap: Spacing.sm }}
          onLayout={(e) => {
            const { x, y, height } = e.nativeEvent.layout;
            const next = { left: Math.round(x - Spacing.sm), bottom: Math.round(y + height + Spacing.sm) };
            setControls((prev) => (prev && prev.left === next.left && prev.bottom === next.bottom ? prev : next));
          }}>
          <MapButton icon="plus" label="Zoom in" onPress={() => zoomBy(1.6)} />
          <MapButton label="Zoom out" onPress={() => zoomBy(1 / 1.6)} />
          <MapButton
            text={threeD ? '2D' : '3D'}
            label={threeD ? 'Show flat map' : 'Show 3D map'}
            onPress={toggleTilt}
          />
          <MapButton label="Reset view" onPress={resetView}>
            <Animated.View style={compassStyle}>
              <Icon name="arrow.up" size={18} color={colors.text} />
            </Animated.View>
          </MapButton>
        </View>

        {picking ? (
          <View
            style={{
              position: 'absolute',
              left: Spacing.md,
              right: Spacing.md,
              top: Spacing.md,
              marginRight: HIT_TARGET + Spacing.sm,
              flexDirection: 'row',
              alignItems: 'center',
              gap: Spacing.sm,
              padding: Spacing.sm,
              paddingLeft: Spacing.md,
              borderRadius: Radius.md,
              backgroundColor: colors.heroCard,
            }}>
            <Text variant="callout" style={{ flex: 1, color: colors.onHero }}>
              Tap where you are on the map
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPicking(false)}
              style={{ minHeight: HIT_TARGET, justifyContent: 'center', paddingHorizontal: Spacing.sm }}>
              <Text variant="callout" style={{ color: colors.onHero, fontWeight: '600' }}>
                Cancel
              </Text>
            </Pressable>
          </View>
        ) : null}

        {query.trim() ? (
          <View
            style={{
              position: 'absolute',
              left: Layout.cardGutter,
              right: Layout.cardGutter,
              top: 0,
              maxHeight: '70%',
              borderRadius: Radius.lg,
              borderWidth: HAIRLINE,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {hits.length ? (
                hits.map((h, i) => (
                  <Pressable
                    key={h.place.id}
                    accessibilityRole="button"
                    accessibilityLabel={[h.place.name, h.via, KIND_LABEL[h.place.kind]].filter(Boolean).join(', ')}
                    onPress={() => choose(h.place.id)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      minHeight: HIT_TARGET + 8,
                      paddingHorizontal: Layout.rowPaddingX,
                      paddingVertical: 8,
                      backgroundColor: pressed ? colors.surfacePressed : colors.surface,
                      borderTopWidth: i ? HAIRLINE : 0,
                      borderTopColor: colors.hairline,
                    })}>
                    <KindDot place={h.place} />
                    <View style={{ flex: 1 }}>
                      <Text variant="heading">{h.place.name}</Text>
                      <Text variant="subhead" tone="secondary">
                        {h.via ?? KIND_LABEL[h.place.kind]}
                      </Text>
                    </View>
                    <Chevron />
                  </Pressable>
                ))
              ) : (
                <Text tone="secondary" style={{ padding: Spacing.md }}>
                  No place matches “{query.trim()}”.
                </Text>
              )}
            </ScrollView>
          </View>
        ) : null}

        {selected ? (
          <View
            onLayout={(e) => setPanelH(e.nativeEvent.layout.height)}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              paddingTop: Spacing.md,
              paddingHorizontal: Layout.titleGutter,
              paddingBottom: Math.max(insets.bottom, Spacing.md),
              borderTopLeftRadius: Radius.xl,
              borderTopRightRadius: Radius.xl,
              borderTopWidth: HAIRLINE,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
              gap: Spacing.sm,
            }}>
            {route ? (
              <DirectionsPanel
                destination={label(selected)}
                startName={startName}
                metres={route.metres}
                minutes={route.minutes}
                steps={route.steps}
                onChooseFrom={() => setChoosingFrom(true)}
                onStep={(step) => frameRect({ x: step.at.x, y: step.at.y, w: 1, h: 1 }, 0, 110, 4)}
                onClose={() => setDirections(false)}
              />
            ) : (
              <PlaceCard
                place={selected}
                occupants={occupants[selected.id] ?? []}
                session={isRoomKind(selected.kind) ? sessionInRoom(sessions, selected.id, Date.now()) : null}
                onDirections={() => setDirections(true)}
                onClose={() => {
                  setSelectedId(null);
                  setPanelH(0);
                }}
              />
            )}
          </View>
        ) : null}
      </View>

      <FromSheet
        visible={choosingFrom}
        current={fromId}
        onClose={() => setChoosingFrom(false)}
        onPick={(id) => {
          setFromId(id);
          setChoosingFrom(false);
        }}
        onPickOnMap={() => {
          setChoosingFrom(false);
          setPicking(true);
        }}
      />
    </View>
  );
}

/** No `icon`, `text` or children draws a minus: the icon table has no minus glyph. */
function MapButton({
  icon,
  text,
  label,
  onPress,
  children,
}: {
  icon?: IconName;
  text?: string;
  label: string;
  onPress: () => void;
  children?: ReactNode;
}) {
  const colors = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: HIT_TARGET,
        height: HIT_TARGET,
        borderRadius: HIT_TARGET / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        borderWidth: HAIRLINE,
        borderColor: colors.border,
      })}>
      {children ? (
        children
      ) : text ? (
        <Text allowFontScaling={false} style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>
          {text}
        </Text>
      ) : icon ? (
        <Icon name={icon} size={18} color={colors.text} />
      ) : (
        <View {...DECORATIVE} style={{ width: 14, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
      )}
    </Pressable>
  );
}

function KindDot({ place }: { place: VenuePlace }) {
  const sw = usePlaceSwatches();
  const s = place.kind === 'hall' ? sw.rooms : sw[groupOf(place.kind)];
  return (
    <View
      {...DECORATIVE}
      style={{
        width: 30,
        height: 30,
        borderRadius: Radius.sm,
        backgroundColor: s.fill,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {place.booth ? (
        <Text allowFontScaling={false} style={{ fontSize: 12, fontWeight: '700', color: s.text }}>
          {place.booth}
        </Text>
      ) : (
        <Icon name="mappin" size={15} color={s.text} />
      )}
    </View>
  );
}

function CloseButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.border : colors.fill,
      })}>
      <Icon name="xmark" size={14} color={colors.textSecondary} />
    </Pressable>
  );
}

function PlaceCard({
  place,
  occupants,
  session,
  onDirections,
  onClose,
}: {
  place: VenuePlace;
  occupants: { kind: 'sponsor' | 'exhibitor'; id: string; name: string }[];
  session: { session: { id: string; title: string; day: string; startsAtLocal: string }; live: boolean } | null;
  onDirections: () => void;
  onClose: () => void;
}) {
  const colors = useTheme();
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title3" accessibilityRole="header">
            {place.name}
          </Text>
          <Text variant="subhead" tone="teal" style={{ fontWeight: '600' }}>
            {KIND_LABEL[place.kind]}
          </Text>
        </View>
        <CloseButton label="Close" onPress={onClose} />
      </View>
      <Text variant="callout" tone="body">
        {place.description}
      </Text>
      {occupants.map((o) => (
        <InfoRow
          key={`${o.kind}-${o.id}`}
          icon="storefront"
          overline={o.kind === 'sponsor' ? 'Sponsor' : 'Exhibitor'}
          title={o.name}
          onPress={() =>
            router.push({
              pathname: o.kind === 'sponsor' ? '/people/sponsor/[id]' : '/people/exhibitor/[id]',
              params: { id: o.id },
            })
          }
        />
      ))}
      {place.kind === 'booth' && !occupants.length ? (
        <Text variant="subhead" tone="secondary">
          No exhibitor listed for this booth yet.
        </Text>
      ) : null}
      {session ? (
        <InfoRow
          icon="calendar"
          overline={
            session.live
              ? 'On now'
              : `Next, ${[formatDayTab(session.session.day), formatTime(session.session.startsAtLocal)]
                  .filter(Boolean)
                  .join(' ')}`
          }
          overlineTone={session.live ? colors.liveText : undefined}
          title={session.session.title}
          onPress={() => router.push({ pathname: '/agenda/[id]', params: { id: session.session.id } })}
        />
      ) : null}
      <Button label="Directions" icon="mappin.and.ellipse" onPress={onDirections} style={{ marginTop: Spacing.xs }} />
    </>
  );
}

function InfoRow({
  icon,
  overline,
  overlineTone,
  title,
  onPress,
}: {
  icon: IconName;
  overline: string;
  overlineTone?: string;
  title: string;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${overline}, ${title}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: HIT_TARGET + 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: Radius.md,
        backgroundColor: pressed ? colors.surfacePressed : colors.accentTint,
      })}>
      <Icon name={icon} size={18} color={colors.tint} />
      <View style={{ flex: 1 }}>
        <Text variant="caption" tone="secondary" style={overlineTone ? { color: overlineTone } : undefined}>
          {overline}
        </Text>
        <Text variant="heading" numberOfLines={2}>
          {title}
        </Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

const TURN_ROTATION: Record<StepTurn, number> = {
  start: 0,
  straight: 0,
  left: -90,
  right: 90,
  'slight-left': -45,
  'slight-right': 45,
  arrive: 0,
};

function DirectionsPanel({
  destination,
  startName,
  metres,
  minutes,
  steps,
  onChooseFrom,
  onStep,
  onClose,
}: {
  destination: string;
  startName: string;
  metres: number;
  minutes: number;
  steps: RouteStep[];
  onChooseFrom: () => void;
  onStep: (step: RouteStep) => void;
  onClose: () => void;
}) {
  const colors = useTheme();
  const here = metres < 1;
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
            <Text variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
              To {destination}
            </Text>
            {VENUE.sample ? <SampleTag testID="directions-sample" /> : null}
          </View>
          <Text variant="title3" accessibilityRole="header">
            {here ? 'You are here' : `${minutes} min walk, ${Math.round(metres)} m`}
          </Text>
        </View>
        <CloseButton label="End directions" onPress={onClose} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Starting from ${startName}. Change`}
        onPress={onChooseFrom}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: HIT_TARGET,
          paddingHorizontal: 12,
          borderRadius: Radius.md,
          backgroundColor: pressed ? colors.surfacePressed : colors.fill,
        })}>
        <View
          {...DECORATIVE}
          style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 3, borderColor: colors.accent }}
        />
        <Text variant="callout" tone="secondary">
          From
        </Text>
        <Text variant="callout" style={{ flex: 1, fontWeight: '600' }} numberOfLines={1}>
          {startName}
        </Text>
        <Icon name="chevron.down" size={14} color={colors.textTertiary} />
      </Pressable>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 210 }} contentContainerStyle={{ paddingVertical: 2 }}>
        {steps.map((step, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={step.text}
            onPress={() => onStep(step)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              minHeight: HIT_TARGET,
              paddingVertical: 6,
              opacity: pressed ? 0.6 : 1,
            })}>
            <View
              {...DECORATIVE}
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: step.turn === 'arrive' ? colors.accent : colors.accentSoft,
              }}>
              {step.turn === 'arrive' ? (
                <Icon name="mappin" size={15} color={colors.onAccent} />
              ) : (
                <View style={{ transform: [{ rotate: `${TURN_ROTATION[step.turn]}deg` }] }}>
                  <Icon name="arrow.up" size={15} color={colors.tint} />
                </View>
              )}
            </View>
            <Text variant="callout" style={{ flex: 1 }}>
              {step.text}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </>
  );
}

function FromSheet({
  visible,
  current,
  onClose,
  onPick,
  onPickOnMap,
}: {
  visible: boolean;
  current: string;
  onClose: () => void;
  onPick: (id: string) => void;
  onPickOnMap: () => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      testID="map-start-sheet"
      style={{ maxHeight: '75%', paddingBottom: Math.max(insets.bottom, Spacing.md) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: Layout.titleGutter, paddingBottom: Spacing.sm }}>
        <Text variant="title3" accessibilityRole="header" style={{ flex: 1 }}>
          Where are you?
        </Text>
        <CloseButton label="Close" onPress={onClose} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled">
        <SheetRow icon="mappin" title="Pick a spot on the map" onPress={onPickOnMap} />
        {VENUE.startPoints.map((sp) => (
          <SheetRow
            key={sp.id}
            icon="mappin.and.ellipse"
            title={sp.name}
            subtitle={sp.hint}
            selected={sp.id === current}
            onPress={() => onPick(sp.id)}
          />
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

function SheetRow({
  icon,
  title,
  subtitle,
  selected,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: HIT_TARGET + 8,
        paddingHorizontal: Layout.titleGutter,
        paddingVertical: 8,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      <Icon name={icon} size={18} color={colors.tint} />
      <View style={{ flex: 1 }}>
        <Text variant="body">{title}</Text>
        {subtitle ? (
          <Text variant="subhead" tone="secondary">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {selected ? <Icon name="checkmark" size={16} color={colors.tint} /> : null}
    </Pressable>
  );
}
