import type { ReactNode } from 'react';
import { Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { DECORATIVE } from '@/components/a11y';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Gap between the leading slot and the text column. */
const GUTTER = 12;
/** The design's row floor: comfortably clear of the 44pt minimum. */
const ROW_MIN_HEIGHT = 48;
/** Side of the icon tile on a settings-style row. */
export const ICON_TILE = 30;
/**
 * Font scale past which the two-line cap comes off. Same threshold
 * `session-card.tsx` uses: past it the reader is no longer scanning, they are
 * reading, and a truncated room change is a wrong answer.
 */
const UNCAP_ABOVE = 1.35;

/**
 * A row in a grouped card: the redesign's list pattern.
 *
 * Rows draw their own share of the card: `first` carries the top edge and
 * rounded top corners, `last` the bottom, and every row the left and right
 * hairlines, so a run of rows reads as one white card with a 1pt border and no
 * wrapper is needed. The separator is inset to the text column.
 *
 * Callers set the side margin (16, the card gutter) through `style`, or by
 * placing rows inside a padded container.
 *
 * Every line allows two lines at ordinary text sizes and is uncapped past
 * `UNCAP_ABOVE`.
 */
export function ListRow({
  leading,
  leadingSize = 44,
  title,
  subtitle,
  meta,
  value,
  valueOneLine,
  trailing,
  chevron,
  onPress,
  first,
  last,
  destructive,
  accent,
  style,
  accessibilityLabel,
  testID,
}: {
  leading?: ReactNode;
  /** Width of `leading`, for the separator inset. 44 for an avatar, ICON_TILE for a tile. */
  leadingSize?: number;
  title: string;
  subtitle?: string;
  meta?: string;
  /** Trailing text in the tertiary tone: "6 sessions", an email. */
  value?: string;
  /**
   * Keep `value` on one line: shrink it a little, then cut the end with an
   * ellipsis. For an email address, which reads wrong broken over two lines
   * (T509).
   */
  valueOneLine?: boolean;
  trailing?: ReactNode;
  /** A disclosure chevron after everything else. */
  chevron?: boolean;
  onPress?: () => void;
  first?: boolean;
  last?: boolean;
  destructive?: boolean;
  /** Accent-coloured title: an action row such as Sign out. */
  accent?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const colors = useTheme();
  const { fontScale } = useWindowDimensions();
  const lines = fontScale > UNCAP_ABOVE ? undefined : 2;
  const inset = leading ? 14 + leadingSize + GUTTER : 14;

  const body = (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: GUTTER,
          paddingLeft: 14,
          paddingRight: 14,
          paddingVertical: subtitle || meta ? 10 : 8,
          minHeight: ROW_MIN_HEIGHT,
        }}>
        {leading}
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            variant="body"
            tone={destructive ? 'danger' : accent ? 'tint' : 'primary'}
            numberOfLines={lines}
            style={subtitle || meta ? { fontWeight: '600', fontSize: 15 } : undefined}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="subhead" tone="secondary" numberOfLines={lines}>
              {subtitle}
            </Text>
          ) : null}
          {meta ? (
            <Text variant="subhead" tone="tertiary" numberOfLines={lines}>
              {meta}
            </Text>
          ) : null}
        </View>
        {value ? (
          <Text
            variant="callout"
            tone="tertiary"
            numberOfLines={valueOneLine ? 1 : lines}
            ellipsizeMode={valueOneLine ? 'tail' : undefined}
            adjustsFontSizeToFit={valueOneLine}
            minimumFontScale={valueOneLine ? 0.8 : undefined}
            style={{ flexShrink: 1, maxWidth: valueOneLine ? '78%' : '55%', textAlign: 'right' }}>
            {value}
          </Text>
        ) : null}
        {trailing}
        {chevron ? <Icon name="chevron.right" size={14} color={colors.chevron} /> : null}
      </View>
      {!last ? (
        <View
          style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: inset }}
          {...DECORATIVE}
        />
      ) : null}
    </>
  );

  const shape: ViewStyle = groupEdge(colors.hairline, first, last);

  if (!onPress) {
    return <View style={[{ backgroundColor: colors.surface }, shape, style]}>{body}</View>;
  }
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        { backgroundColor: pressed ? colors.surfacePressed : colors.surface },
        shape,
        style,
      ]}>
      {body}
    </Pressable>
  );
}

/**
 * The border and corners a row contributes to its card. Shared with
 * `SessionCard`, which draws the same grouped card.
 */
export function groupEdge(color: string, first?: boolean, last?: boolean): ViewStyle {
  return {
    borderColor: color,
    borderLeftWidth: HAIRLINE,
    borderRightWidth: HAIRLINE,
    borderTopWidth: first ? HAIRLINE : 0,
    borderBottomWidth: last ? HAIRLINE : 0,
    borderTopLeftRadius: first ? Radius.lg : 0,
    borderTopRightRadius: first ? Radius.lg : 0,
    borderBottomLeftRadius: last ? Radius.lg : 0,
    borderBottomRightRadius: last ? Radius.lg : 0,
    overflow: 'hidden',
  };
}

/**
 * The 30pt tile at the start of a settings row: an accent glyph on
 * `accentTint`.
 */
export function IconTile({ icon, size = ICON_TILE }: { icon: IconName; size?: number }) {
  const colors = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Radius.sm,
        backgroundColor: colors.accentTint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      {...DECORATIVE}>
      <Icon name={icon} size={Math.round(size * 0.6)} weight="regular" color={colors.tint} />
    </View>
  );
}

/**
 * A section heading above a grouped card: 17pt bold in the primary ink, with
 * more room above than below so it belongs to the card it introduces (T480:
 * the 13pt grey label was too weak to break up a long screen).
 */
export function SectionHeader({ children, style }: { children: string; style?: ViewStyle }) {
  return (
    <Text
      variant="subhead"
      tone="primary"
      accessibilityRole="header"
      style={[
        {
          fontSize: 17,
          lineHeight: 22,
          fontWeight: '700',
          letterSpacing: -0.25,
          paddingHorizontal: Layout.titleGutter,
          paddingBottom: 8,
          paddingTop: 28,
        },
        style,
      ]}>
      {children}
    </Text>
  );
}
