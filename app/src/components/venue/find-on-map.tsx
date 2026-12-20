import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { Icon } from '@/components/icon';
import { SampleTag } from '@/components/sample-tag';
import { Text } from '@/components/text';
import { HIT_TARGET } from '@/constants/theme';
import { VENUE } from '@/data/demo/venue';
import { useTheme } from '@/hooks/use-theme';
import { useVenueMapAvailable } from '@/lib/data/app-content';
import { placeIdForRoom } from '@/lib/venue/route-core';

/** The venue map can be opened at all: off when the venue section is real-only. */
export { useVenueMapAvailable };

/**
 * "Find room on map" under a session's room line. Sample sessions always
 * resolve (their room ids are places on the plan); a real session resolves
 * only when its room name matches one, and otherwise the link is not drawn.
 */
export function FindRoomLink({ roomId, roomName }: { roomId?: string; roomName?: string }) {
  const colors = useTheme();
  const available = useVenueMapAvailable();
  const placeId = available ? placeIdForRoom(roomId, roomName) : null;
  if (!placeId) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Find ${roomName ?? 'the room'} on the ${VENUE.sample ? 'sample ' : ''}map`}
      onPress={() => router.push({ pathname: '/map', params: { to: placeId } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: HIT_TARGET,
        marginVertical: -8,
        opacity: pressed ? 0.5 : 1,
        alignSelf: 'flex-start',
      })}>
      <Icon name="mappin.and.ellipse" size={18} weight="regular" color={colors.tint} />
      <Text variant="callout" tone="tint" style={{ fontWeight: '600' }}>
        Find room on map
      </Text>
      {VENUE.sample ? <SampleTag testID="find-room-sample" /> : null}
    </Pressable>
  );
}
