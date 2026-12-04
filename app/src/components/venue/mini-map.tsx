import { useState } from 'react';
import { View } from 'react-native';

import { FloorPlan } from '@/components/venue/floor-plan';
import { HAIRLINE, Radius } from '@/constants/theme';
import { VENUE } from '@/data/demo/venue';
import { useTheme } from '@/hooks/use-theme';
import { DATA_SOURCE } from '@/lib/data/fixture-fallback-core';
import { frameFor, placeById } from '@/lib/venue/route-core';

/** Plan units of context kept round the place, so a booth shows its aisle. */
const PAD = 70;

/**
 * A still preview of the floor plan centred on `placeId`, with that place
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
  if (!place || DATA_SOURCE.venue === 'real') return null;

  const frame = width ? frameFor(place.rect, width, height, PAD, VENUE) : null;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Map showing ${place.name}`}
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
          <FloorPlan plan={VENUE} k={frame.scale} highlightId={place.id} still />
        </View>
      ) : null}
    </View>
  );
}
