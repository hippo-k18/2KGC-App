import { useState } from 'react';
import { View } from 'react-native';

import { SampleTag } from '@/components/sample-tag';
import { StaticFloorPlan } from '@/components/venue/floor-plan';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { VENUE, placeElevation, placeHeight, type VenuePlace } from '@/data/demo/venue';
import { useTheme } from '@/hooks/use-theme';
import { useVenueMapAvailable } from '@/lib/data/app-content';
import {
  DEFAULT_TILT,
  DEFAULT_YAW,
  frameBounds,
  projectedBounds,
  type Camera,
  type Framing,
} from '@/lib/venue/projection-core';
import { placeById } from '@/lib/venue/route-core';
import { pivotOf, SLAB, topOf } from '@/lib/venue/scene-core';

/** Plan units of context kept round the place, so a booth shows its aisle. */
const PAD = 70;

/** The still maps look at the venue the way the big map first does. */
export const STILL_CAMERA: Camera = { yaw: DEFAULT_YAW, tilt: DEFAULT_TILT };

/**
 * Scale and offset that fit `place` (or the whole floor) into a w x h box under
 * the still camera. Never further out than the whole floor.
 */
export function frameStill(place: VenuePlace | null, w: number, h: number, pad = PAD): Framing {
  const pivot = pivotOf(VENUE);
  const whole = projectedBounds(VENUE.floor, -SLAB, topOf(VENUE), STILL_CAMERA, pivot);
  const fit = Math.min(w / whole.w, h / whole.h);
  if (!place) return frameBounds(whole, w, h, 0, 0, fit);
  const z0 = placeElevation(place, VENUE);
  const b = projectedBounds(place.rect, z0, z0 + placeHeight(place), STILL_CAMERA, pivot);
  return frameBounds(b, w, h, pad, fit, Infinity);
}

/**
 * A still 3D preview of the floor plan centred on `placeId`, with that place
 * filled in the accent. Tapping it is the caller's business (wrap it in a
 * Pressable that pushes `/map?to=<placeId>`).
 *
 * Renders nothing when the place is not on the plan, or when the venue section
 * is switched to real data: there is no real floor plan for the app to read,
 * so the sample plan must not stand in for it.
 */
export function VenueMiniMap({ placeId, height = 160 }: { placeId: string; height?: number }) {
  const colors = useTheme();
  const [width, setWidth] = useState(0);
  const place = placeById(placeId);
  const available = useVenueMapAvailable();
  if (!place || !available) return null;

  const frame = width ? frameStill(place, width, height) : null;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${VENUE.sample ? 'Sample map' : 'Map'} showing ${place.name}`}
      style={{
        height,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: colors.background,
        overflow: 'hidden',
      }}>
      {frame ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: frame.x, top: frame.y }}>
          <StaticFloorPlan plan={VENUE} k={frame.scale} camera={STILL_CAMERA} highlightId={place.id} />
        </View>
      ) : null}
      {VENUE.sample ? (
        // On its own patch of background, so it reads over the drawing.
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: Spacing.sm,
            top: Spacing.sm,
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: Radius.sm,
            backgroundColor: colors.surface,
          }}>
          <SampleTag testID="mini-map-sample" />
        </View>
      ) : null}
    </View>
  );
}
