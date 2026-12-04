import { View } from 'react-native';

import { GraphBackdrop } from '@/components/graph/graph-backdrop';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface EmptyStateProps {
  /** SF Symbol name. Must have an Android pairing in `icon.tsx` — see `IconName`. */
  icon?: IconName;
  title: string;
  message?: string;
}

/** A comfortable measure for two or three lines of explanatory text. */
const MESSAGE_WIDTH = 300;
/** The faint graph the icon sits in, centred on it. */
const GRAPH_W = 200;
const GRAPH_H = 120;

/**
 * Shown when a query returns nothing, or when a record has been removed.
 *
 * The icon used to be wrapped in `Platform.OS === 'ios' &&` around a raw
 * `SymbolView`, which is exactly the failure `AGENTS.md` gotcha 3 describes:
 * every empty state on Android rendered a title with a gap above it and no icon
 * at all. It now goes through `Icon`, which pairs each SF Symbol with a Material
 * glyph and cannot be used without one.
 *
 * It centres itself in whatever space it is given rather than hanging from the
 * top of it. Top-anchoring with a fixed `Spacing.xxl` pad put "No matches" a
 * third of the way down the screen with 286pt of empty white under it, which
 * reads as a half-loaded screen rather than an answer. `flexGrow` is the growth
 * rule, not `flex`, so it still measures naturally inside a `ScrollView` whose
 * content container has no `flexGrow: 1` of its own.
 */
export function EmptyState({ icon = 'square.dashed', title, message }: EmptyStateProps) {
  const colors = useTheme();

  return (
    <View
      style={{
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: Spacing.sm,
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.xl,
      }}>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        <GraphBackdrop
          seed={title}
          width={GRAPH_W}
          height={GRAPH_H}
          count={8}
          opacity={0.3}
          style={{ left: -GRAPH_W / 2 + 28, top: -GRAPH_H / 2 + 28 }}
        />
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: colors.accentTint,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: Spacing.xs,
        }}>
        <Icon name={icon} size={26} color={colors.tint} weight="regular" />
      </View>
      </View>
      <Text variant="heading" style={{ textAlign: 'center', fontSize: 17, lineHeight: 22 }}>
        {title}
      </Text>
      {message ? (
        <Text variant="paragraph" tone="secondary" style={{ textAlign: 'center', maxWidth: MESSAGE_WIDTH }}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
