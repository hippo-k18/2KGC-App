import type { ReactNode } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { webSlop } from '@/components/a11y';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Drawn height of the "See more" link at 1×: a 20pt subhead plus 4pt each side. */
const LINK_HEIGHT = 28;
/** The invisible part of that link's target, restated for the browser by `webSlop`. */
const ACTION_SLOP = {
  top: (HIT_TARGET - LINK_HEIGHT) / 2,
  bottom: (HIT_TARGET - LINK_HEIGHT) / 2,
  left: Spacing.sm,
  right: Spacing.sm,
};

interface SectionCardProps {
  /** Omit for an untitled block — a card that is only content. */
  title?: string;
  /** "See more", "View all". Requires `onActionPress`. */
  actionLabel?: string;
  onActionPress?: () => void;
  children: ReactNode;
  /**
   * Pad the content. Turn it off when the card holds rows that draw their own
   * gutters and full-bleed separators — the title row stays padded either way.
   */
  inset?: boolean;
  style?: ViewStyle;
}

/**
 * A section of a page: a title2 heading on the background ("Up next",
 * "Announcements") with an optional link on the right ("Full agenda"), over a
 * white card with a 1pt hairline, radius 16 and no shadow.
 *
 * The link is a lone accent word at the end of the heading row, standing apart
 * from any running text, which is what identifies it as a control (the design
 * draws it without an underline). It is drawn at 28pt and reaches 44 with
 * `hitSlop`, so it does not drag the heading's baseline down.
 *
 * The title is `accessibilityRole="header"`, so VoiceOver users can jump
 * between sections with the rotor.
 */
export function SectionCard({
  title,
  actionLabel,
  onActionPress,
  children,
  inset = true,
  style,
}: SectionCardProps) {
  const colors = useTheme();

  return (
    <View style={[{ marginHorizontal: Layout.cardGutter }, style]}>
      {title || actionLabel ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: Spacing.sm,
            paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
            paddingTop: 22,
            paddingBottom: Layout.sectionBottom,
          }}>
          {title ? (
            <Text variant="title2" accessibilityRole="header" style={{ flex: 1 }}>
              {title}
            </Text>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {actionLabel && onActionPress ? (
            <Pressable
              onPress={onActionPress}
              accessibilityRole="link"
              accessibilityLabel={title ? `${actionLabel}, ${title}` : actionLabel}
              hitSlop={ACTION_SLOP}
              style={({ pressed }) => ({
                justifyContent: 'center',
                paddingVertical: Spacing.xs,
                minHeight: LINK_HEIGHT,
                opacity: pressed ? 0.4 : 1,
                ...webSlop({ top: Spacing.xs, bottom: Spacing.xs }, ACTION_SLOP),
              })}>
              <Text variant="callout" tone="tint" numberOfLines={1} style={{ fontWeight: '500' }}>
                {actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: Radius.lg,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          overflow: 'hidden',
          ...(inset ? { padding: Spacing.md, gap: Spacing.sm } : null),
        }}>
        {children}
      </View>
    </View>
  );
}
