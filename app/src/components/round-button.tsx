import { Pressable, View } from 'react-native';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { HIT_TARGET, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Drawn size of a header icon button. `hitSlop` takes it to HIT_TARGET. */
export const ROUND_BUTTON = 40;
const SLOP = (HIT_TARGET - ROUND_BUTTON) / 2;
const GLYPH = 20;
const BADGE = 18;
const BADGE_RING = 2;

/**
 * A 40pt round icon button for the large-title header: Messages, New topic.
 *
 * `plain` is a surface disc with a hairline, `accent` a filled navy one for the
 * screen's primary action. A badge is drawn in `alert` with a ring of the page
 * background, so it reads as cut out of the disc. The badge is decorative; the
 * count belongs in `label`.
 */
export function RoundIconButton({
  icon,
  label,
  onPress,
  variant = 'plain',
  badge,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  variant?: 'plain' | 'accent';
  badge?: number;
}) {
  const colors = useTheme();
  const accent = variant === 'accent';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={SLOP}
      style={({ pressed }) => ({
        width: ROUND_BUTTON,
        height: ROUND_BUTTON,
        borderRadius: ROUND_BUTTON / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: accent ? colors.accent : pressed ? colors.surfacePressed : colors.surface,
        borderWidth: accent ? 0 : 1,
        borderColor: colors.hairline,
        opacity: accent && pressed ? 0.8 : 1,
        ...webSlop({}, { top: SLOP, bottom: SLOP, left: SLOP, right: SLOP }),
      })}>
      <Icon
        name={icon}
        size={GLYPH}
        weight={accent ? 'semibold' : 'regular'}
        color={accent ? colors.onAccent : colors.text}
      />
      {badge ? <Badge count={badge} /> : null}
    </Pressable>
  );
}

/** The unread count on an icon button. */
export function Badge({ count }: { count: number }) {
  const colors = useTheme();
  return (
    <View
      style={{
        position: 'absolute',
        top: -3,
        right: -3,
        minWidth: BADGE,
        height: BADGE,
        paddingHorizontal: 4,
        borderRadius: Radius.pill,
        backgroundColor: colors.alert,
        borderWidth: BADGE_RING,
        borderColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      {...DECORATIVE}>
      <Text
        variant="label"
        allowFontScaling={false}
        style={{ fontSize: 11, lineHeight: 13, fontWeight: '700', color: colors.onAlert }}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}
