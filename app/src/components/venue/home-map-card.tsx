import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Chevron } from '@/components/icon';
import { SampleTag } from '@/components/sample-tag';
import { Text } from '@/components/text';
import { StaticFloorPlan } from '@/components/venue/floor-plan';
import { frameStill, STILL_CAMERA } from '@/components/venue/mini-map';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { VENUE } from '@/data/demo/venue';
import { useTheme } from '@/hooks/use-theme';
import { useVenueMapAvailable } from '@/lib/data/app-content';

const HEIGHT = 112;

/**
 * A card for Home: the whole floor in still 3D beside "Venue map", opening the
 * map. Hidden when the venue section reads real data, like every other way
 * into the map, because there is no real floor plan to draw.
 */
export function VenueMapCard() {
  const colors = useTheme();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const available = useVenueMapAvailable();
  if (!available) return null;
  const frame = box.w ? frameStill(null, box.w, box.h) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Venue map. ${VENUE.sample ? 'Sample floor plan. ' : ''}Find rooms, booths and food`}
      onPress={() => router.push('/map')}
      style={({ pressed }) => ({
        height: HEIGHT,
        marginHorizontal: Layout.cardGutter,
        marginTop: Spacing.lg,
        flexDirection: 'row',
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        overflow: 'hidden',
      })}>
      <View style={{ flex: 1, justifyContent: 'center', gap: 2, paddingLeft: Spacing.md }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
          <Text variant="heading">Venue map</Text>
          {VENUE.sample ? <SampleTag testID="home-map-sample" /> : null}
        </View>
        <Text variant="subhead" tone="secondary" numberOfLines={2}>
          Find rooms, booths and food
        </Text>
      </View>
      <View
        pointerEvents="none"
        onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        style={{ flex: 1.3, marginVertical: Spacing.sm }}>
        {frame ? (
          <View style={{ position: 'absolute', left: frame.x, top: frame.y }}>
            <StaticFloorPlan plan={VENUE} k={frame.scale} camera={STILL_CAMERA} labels={false} />
          </View>
        ) : null}
      </View>
      <View style={{ justifyContent: 'center', paddingHorizontal: Spacing.sm }}>
        <Chevron />
      </View>
    </Pressable>
  );
}
