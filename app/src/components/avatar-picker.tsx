import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { Avatar } from '@/components/avatar';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { AVATAR_VARIANTS, normaliseVariant } from '@/lib/avatar/graph-avatar-core';

const OPTION = 56;
/** The selection ring and the gap inside it. */
const RING = 2;
const RING_GAP = 3;

/**
 * The four graph avatar concepts on Edit profile, each drawn for this person
 * at 56 pt, as one radio group. Used only while there is no photo, and says so
 * when there is one.
 */
export function AvatarPicker({
  name,
  seed,
  interests,
  value,
  onChange,
  hasPhoto,
}: {
  name: string;
  seed: string;
  interests: readonly string[];
  value: number | undefined;
  onChange: (variant: number) => void;
  hasPhoto?: boolean;
}) {
  const selected = normaliseVariant(value);
  return (
    <View style={{ gap: Spacing.sm }}>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Avatar"
        style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {AVATAR_VARIANTS.map((v) => (
          <Option
            key={v.id}
            label={v.name}
            checked={selected === v.id}
            onPress={() => onChange(v.id)}>
            <Avatar name={name} seed={seed} interests={interests} variant={v.id} size={OPTION} self graphOnly />
          </Option>
        ))}
      </View>
      {hasPhoto ? (
        <Text variant="subhead" tone="tertiary">
          Your photo shows instead while you have one.
        </Text>
      ) : null}
    </View>
  );
}

function Option({
  label,
  checked,
  onPress,
  children,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const colors = useTheme();
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (!checked || reduceMotion) return;
    scale.value = withSequence(
      withTiming(0.9, { duration: 70 }),
      withSpring(1, { damping: 11, stiffness: 420, mass: 0.6 }),
    );
  }, [checked, reduceMotion, scale]);

  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      style={({ pressed }) => ({ alignItems: 'center', gap: Spacing.xs, opacity: pressed ? 0.7 : 1 })}>
      <Animated.View
        style={[
          {
            padding: RING_GAP,
            borderRadius: (OPTION + 2 * (RING + RING_GAP)) / 2,
            borderWidth: RING,
            borderColor: checked ? colors.accent : 'transparent',
          },
          style,
        ]}>
        {children}
      </Animated.View>
      <Text variant="caption" tone={checked ? 'tint' : 'secondary'}>
        {label}
      </Text>
    </Pressable>
  );
}
