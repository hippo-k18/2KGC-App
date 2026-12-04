import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, HIT_TARGET, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Variant = 'primary' | 'secondary' | 'text' | 'destructive';

/**
 * The redesign's buttons.
 *
 * - `primary`: accent fill, onAccent text, 48 high (52 with `large`), radius 14.
 * - `secondary`: surface fill, 1pt border, accent text.
 * - `text`: accent text, no fill, 44 high.
 * - `destructive`: like primary, on `dangerFill`.
 *
 * Heights are `minHeight`, so labels wrap and the button grows at accessibility
 * text sizes instead of clipping.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  busy,
  large,
  accessibilityLabel,
  accessibilityHint,
  style,
  children,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: IconName;
  disabled?: boolean;
  /** Shows a spinner in place of the icon and blocks presses. */
  busy?: boolean;
  /** 52pt: sign-in. */
  large?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: ViewStyle;
  children?: ReactNode;
  testID?: string;
}) {
  const colors = useTheme();
  const filled = variant === 'primary' || variant === 'destructive';
  const fill =
    variant === 'primary'
      ? colors.accent
      : variant === 'destructive'
        ? colors.dangerFill
        : variant === 'secondary'
          ? colors.surface
          : 'transparent';
  const fg =
    variant === 'destructive' ? colors.onAlert : filled ? colors.onAccent : colors.tint;
  const inactive = disabled || busy;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      style={({ pressed }) => [
        {
          minHeight: variant === 'text' ? HIT_TARGET : large ? 52 : BUTTON_HEIGHT,
          paddingHorizontal: variant === 'text' ? 8 : 16,
          paddingVertical: 8,
          borderRadius: Radius.button,
          backgroundColor: fill,
          borderWidth: variant === 'secondary' ? 1 : 0,
          borderColor: colors.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: disabled ? 0.45 : pressed ? (filled ? 0.85 : 0.6) : 1,
        },
        style,
      ]}>
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : icon ? (
        <Icon name={icon} size={18} color={fg} />
      ) : null}
      <Text
        variant="heading"
        style={{
          color: fg,
          textAlign: 'center',
          fontWeight: variant === 'text' ? '500' : '600',
          fontSize: variant === 'text' ? 15 : large ? 17 : 16,
          flexShrink: 1,
        }}>
        {label}
      </Text>
      {children}
    </Pressable>
  );
}

/**
 * A 48pt square icon button that sits beside a primary button: Add to
 * calendar on a session.
 */
export function SquareIconButton({
  icon,
  label,
  onPress,
  selected,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  selected?: boolean;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      style={({ pressed }) => ({
        width: BUTTON_HEIGHT,
        minHeight: BUTTON_HEIGHT,
        borderRadius: Radius.button,
        borderWidth: 1,
        borderColor: selected ? colors.accentSoft : colors.border,
        backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfacePressed : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      })}>
      <View>
        <Icon name={icon} size={20} weight="regular" color={colors.tint} />
      </View>
    </Pressable>
  );
}
