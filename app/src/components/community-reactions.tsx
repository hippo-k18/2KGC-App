import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { COMMUNITY_REACTIONS } from '@kgc/shared';

import { webSlop } from '@/components/a11y';
import { BottomSheet } from '@/components/bottom-sheet';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ReactionSummary } from '@/lib/data/reaction-core';

/**
 * Emoji reactions on the community board (T498), after Slack and Discord:
 * a chip per emoji with its count, filled when it is yours. Tap to toggle,
 * long-press to see who reacted, "+" for the full picker.
 */

const CHIP_HEIGHT = 30;
const SLOP_Y = (HIT_TARGET - CHIP_HEIGHT) / 2;
const SLOP = { top: SLOP_Y, bottom: SLOP_Y, left: 2, right: 2 };

const labelFor = (emoji: string) =>
  COMMUNITY_REACTIONS.find((r) => r.emoji === emoji)?.label ?? emoji;

function Chip({
  emoji,
  count,
  mine,
  disabled,
  onPress,
  onLongPress,
  testID,
}: {
  emoji: string;
  count: number;
  mine: boolean;
  disabled: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  testID?: string;
}) {
  const colors = useTheme();
  const people = count === 1 ? '1 person' : `${count} people`;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      disabled={disabled && !onLongPress}
      hitSlop={SLOP}
      accessibilityRole="button"
      accessibilityLabel={`${labelFor(emoji)}, ${people}`}
      accessibilityHint={onLongPress && count > 0 ? 'Long press to see who reacted' : undefined}
      accessibilityState={{ selected: mine, disabled }}
      accessibilityActions={onLongPress && count > 0 ? [{ name: 'longpress', label: 'See who reacted' }] : undefined}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onLongPress?.();
      }}
      testID={testID}
      style={webSlop({}, SLOP)}>
      {({ pressed }) => (
        <View
          style={{
            minHeight: CHIP_HEIGHT,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 9,
            borderRadius: CHIP_HEIGHT / 2,
            borderWidth: HAIRLINE,
            borderColor: mine ? colors.accent : colors.hairline,
            backgroundColor: mine ? colors.accentSoft : pressed ? colors.surfacePressed : colors.fill,
          }}>
          <Text style={{ fontSize: 15, lineHeight: 20 }}>{emoji}</Text>
          {count > 0 ? (
            <Text
              variant="subhead"
              tone={mine ? 'tint' : 'secondary'}
              style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {count}
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}

/**
 * A row of reaction chips and the "+" that opens the picker.
 *
 * `chips` decides what shows: the post passes the quick row plus anything
 * else used (`chipsWithQuickRow`); a reply passes only what has been used,
 * so a quiet reply is just the "+".
 */
export function ReactionBar({
  chips,
  canReact,
  onToggle,
  onShowWho,
  onAdd,
  testIDPrefix,
}: {
  chips: ReactionSummary[];
  canReact: boolean;
  onToggle: (emoji: string) => void;
  onShowWho: (emoji: string) => void;
  onAdd: () => void;
  /** e.g. `post-reaction` gives `post-reaction-👍` and `post-reaction-add`. */
  testIDPrefix: string;
}) {
  const colors = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      {chips.map((c) => (
        <Chip
          key={c.emoji}
          emoji={c.emoji}
          count={c.count}
          mine={c.mine}
          disabled={!canReact}
          onPress={() => canReact && onToggle(c.emoji)}
          onLongPress={c.count > 0 ? () => onShowWho(c.emoji) : undefined}
          testID={`${testIDPrefix}-${c.emoji}`}
        />
      ))}
      {canReact ? (
        <Pressable
          onPress={onAdd}
          hitSlop={SLOP}
          accessibilityRole="button"
          accessibilityLabel="Add a reaction"
          testID={`${testIDPrefix}-add`}
          style={webSlop({}, SLOP)}>
          {({ pressed }) => (
            <View
              style={{
                height: CHIP_HEIGHT,
                minWidth: CHIP_HEIGHT + 8,
                borderRadius: CHIP_HEIGHT / 2,
                borderWidth: HAIRLINE,
                borderColor: colors.hairline,
                backgroundColor: pressed ? colors.surfacePressed : colors.fill,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
                gap: 2,
                paddingHorizontal: 8,
              }}>
              <Icon name="plus" size={13} weight="semibold" color={colors.textSecondary} />
              <Text style={{ fontSize: 14, lineHeight: 18 }}>🙂</Text>
            </View>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const GRID_COLUMNS = 6;

/** Every allowed emoji in a grid. Yours are filled; a tap toggles and closes. */
export function ReactionPicker({
  visible,
  onClose,
  mine,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  mine: ReadonlySet<string>;
  onPick: (emoji: string) => void;
}) {
  const colors = useTheme();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      testID="reaction-picker"
      style={{ paddingHorizontal: Spacing.md, paddingBottom: Spacing.lg, gap: Spacing.sm }}>
      <Text variant="title3" accessibilityRole="header" style={{ paddingTop: Spacing.xs }}>
        Add a reaction
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {COMMUNITY_REACTIONS.map((r) => {
          const on = mine.has(r.emoji);
          return (
            <Pressable
              key={r.key}
              onPress={() => {
                onPick(r.emoji);
                onClose();
              }}
              accessibilityRole="button"
              accessibilityLabel={r.label}
              accessibilityState={{ selected: on }}
              testID={`reaction-picker-${r.key}`}
              style={{ width: `${100 / GRID_COLUMNS}%`, aspectRatio: 1, padding: 3 }}>
              {({ pressed }) => (
                <View
                  style={{
                    flex: 1,
                    borderRadius: Radius.md,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: on
                      ? colors.accentSoft
                      : pressed
                        ? colors.surfacePressed
                        : 'transparent',
                  }}>
                  <Text style={{ fontSize: 28, lineHeight: 34 }}>{r.emoji}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}

/**
 * Who reacted, one emoji at a time, with a chip per emoji along the top to
 * switch between them.
 */
export function WhoReactedSheet({
  visible,
  onClose,
  summary,
  emoji,
  onSelect,
  person,
}: {
  visible: boolean;
  onClose: () => void;
  summary: ReactionSummary[];
  /** The emoji whose people are listed; the first used one if absent. */
  emoji: string | null;
  onSelect: (emoji: string) => void;
  /** A name and a face for a uid. */
  person: (uid: string) => { name: string; face: ReactNode };
}) {
  const colors = useTheme();
  const used = summary.filter((s) => s.count > 0);
  const shown = used.find((s) => s.emoji === emoji) ?? used[0];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      testID="who-reacted-sheet"
      style={{ paddingHorizontal: Spacing.md, paddingBottom: Spacing.lg, gap: Spacing.sm }}>
      <Text variant="title3" accessibilityRole="header" style={{ paddingTop: Spacing.xs }}>
        Reactions
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {used.map((s) => (
          <Chip
            key={s.emoji}
            emoji={s.emoji}
            count={s.count}
            mine={s.emoji === shown?.emoji}
            disabled={false}
            onPress={() => onSelect(s.emoji)}
            testID={`who-reacted-tab-${s.emoji}`}
          />
        ))}
      </ScrollView>
      <ScrollView style={{ maxHeight: 360 }}>
        {(shown?.uids ?? []).map((uid, i) => {
          const p = person(uid);
          return (
            <View
              key={uid}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: HIT_TARGET + 4,
                borderTopWidth: i === 0 ? 0 : HAIRLINE,
                borderTopColor: colors.hairline,
              }}>
              {p.face}
              <Text variant="body" numberOfLines={1} style={{ flex: 1 }}>
                {p.name}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </BottomSheet>
  );
}
