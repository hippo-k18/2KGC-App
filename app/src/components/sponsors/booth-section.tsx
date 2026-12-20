import { useEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { VenueMiniMap } from '@/components/venue/mini-map';
import { VENUE } from '@/data/demo/venue';
import { BUTTON_HEIGHT, HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { usePassport } from '@/lib/data/passport';
import { placeIdForBooth } from '@/lib/venue/route-core';

/**
 * Where the stands are. Every booth on the sample floor plan is in the one hall,
 * and so is every booth the organizers have numbered so far; a booth with a
 * free-text location ("Lobby table") is shown as typed and gets no map.
 */
const EXPO_HALL = 'Expo Hall';

/** A booth number the floor plan can place: digits only. */
function mappable(booth: string | undefined): boolean {
  return !!booth && /^\d+$/.test(booth.trim());
}

/** "Booth 12, Expo Hall", or the free-text location as written. */
export function boothLine(booth: string | undefined): string | null {
  if (!booth?.trim()) return null;
  return mappable(booth) ? `Booth ${booth.trim()}, ${EXPO_HALL}` : booth.trim();
}

/**
 * Booth, mini-map, "Show on map" and the passport stamp, shared by the sponsor
 * and exhibitor cards so the two read the same on the floor.
 */
export function BoothSection({
  id,
  name,
  booth,
}: {
  /** Sponsor or exhibitor id: the passport stamps companies, not numbers. */
  id: string;
  name: string;
  booth: string | undefined;
}) {
  const colors = useTheme();
  const router = useRouter();
  const line = boothLine(booth);
  // Only a booth the floor plan actually has gets a map; anything else is
  // shown as text, rather than a map highlighting nothing.
  const place = placeIdForBooth(booth);
  const number = place ? place.replace(/^booth-/, '') : null;

  return (
    <View style={{ gap: 12, paddingHorizontal: Layout.cardGutter, paddingTop: 24 }}>
      <View style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter, gap: 4 }}>
        <Text variant="title3" accessibilityRole="header">
          Find the booth
        </Text>
        {line ? (
          <Text variant="callout" tone="secondary">
            {line}
          </Text>
        ) : (
          <Text variant="callout" tone="secondary">
            Booth not assigned yet.
          </Text>
        )}
      </View>

      {place && number ? (
        <Pressable
          onPress={() =>
            router.push({ pathname: '/map', params: { to: place } })
          }
          accessibilityRole="button"
          accessibilityLabel={`Show booth ${number} on the ${VENUE.sample ? 'sample ' : ''}map`}
          style={({ pressed }) => ({
            borderRadius: Radius.lg,
            overflow: 'hidden',
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            backgroundColor: colors.surface,
            opacity: pressed ? 0.85 : 1,
          })}>
          <View pointerEvents="none">
            <VenueMiniMap placeId={place} height={160} />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: Spacing.sm,
              paddingHorizontal: Layout.rowPaddingX,
              minHeight: BUTTON_HEIGHT,
              borderTopWidth: HAIRLINE,
              borderTopColor: colors.hairline,
            }}>
            <Icon name="mappin.and.ellipse" size={18} color={colors.tint} />
            <Text variant="heading" tone="tint" style={{ flex: 1 }}>
              Show on map
            </Text>
            <Icon name="chevron.right" size={14} color={colors.chevron} />
          </View>
        </Pressable>
      ) : null}

      <StampButton id={id} name={name} />
    </View>
  );
}

/**
 * The passport stamp for this booth.
 *
 * Since T566 a stamp comes from scanning the booth's printed code, so the
 * button opens the scanner rather than stamping on a tap: the stamp is proof
 * of a visit, which is what the prize draw and the sponsor's booth traffic
 * count. A stamp from a scan has no undo. A booth this phone marked before
 * codes existed reads "Visited" until it is scanned.
 *
 * The Demo Conference keeps the phone-only tap, with a second tap to undo.
 */
export function StampButton({ id, name }: { id: string; name: string }) {
  const colors = useTheme();
  const router = useRouter();
  const { isStamped, isCarried, byScan, stamp } = usePassport();
  const stamped = isStamped(id);
  const carried = !stamped && isCarried(id);
  const scale = useSharedValue(1);
  const was = useRef(stamped);

  // Pop only on the change to stamped, not when the screen opens already
  // stamped (the stored set loads after the first render).
  useEffect(() => {
    if (stamped && !was.current) {
      scale.value = withSequence(
        withSpring(1.12, { damping: 6, stiffness: 400 }),
        withSpring(1, { damping: 10, stiffness: 300 }),
      );
    }
    was.current = stamped;
  }, [stamped, scale]);

  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const label = stamped
    ? 'Stamped'
    : byScan
      ? 'Scan the booth code to stamp'
      : 'Stamp my passport';
  const onPress = () => {
    if (!byScan) stamp(id, !stamped);
    else if (!stamped) router.push({ pathname: '/scan', params: { mode: 'booth', boothId: id } });
  };

  return (
    <View style={{ gap: 6 }}>
      <Animated.View style={pop}>
        <Pressable
          onPress={onPress}
          disabled={byScan && stamped}
          accessibilityRole="button"
          accessibilityState={{ selected: stamped, disabled: byScan && stamped }}
          accessibilityLabel={
            stamped
              ? byScan
                ? `${name} stamped`
                : `${name} stamped. Tap to remove the stamp`
              : byScan
                ? `Scan ${name}'s booth code to stamp your passport`
                : 'Stamp my passport'
          }
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: Spacing.sm,
            minHeight: BUTTON_HEIGHT,
            borderRadius: Radius.button,
            paddingHorizontal: 16,
            backgroundColor: stamped ? colors.accentSoft : colors.surface,
            borderWidth: HAIRLINE,
            borderColor: stamped ? colors.accentSoft : colors.border,
            opacity: pressed ? 0.8 : 1,
          })}>
          <Icon
            name={stamped ? 'checkmark.circle.fill' : byScan ? 'qrcode.viewfinder' : 'ticket'}
            size={20}
            color={colors.tint}
          />
          <Text variant="heading" tone="tint">
            {label}
          </Text>
        </Pressable>
      </Animated.View>
      {carried ? (
        <Text variant="subhead" tone="secondary" style={{ textAlign: 'center' }}>
          You marked this booth before booth codes. Scan its code to count it.
        </Text>
      ) : null}
    </View>
  );
}
