import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  EmojiKeyboard,
  emojisByCategory,
  useRecentPicksPersistence,
  type EmojisByCategory,
} from 'rn-emoji-keyboard';
import unicodeGroups from 'unicode-emoji-json/data-by-group.json';

import { COMMUNITY_REACTIONS, QUICK_REACTIONS, reactionIdentity } from '@kgc/shared';

import { webSlop } from '@/components/a11y';
import { BottomSheet } from '@/components/bottom-sheet';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ReactionSummary } from '@/lib/data/reaction-core';
import {
  keywordMap,
  parseRecents,
  pickedReaction,
  pickerCategories,
  RECENT_LIMIT,
  type UnicodeGroup,
} from '@/lib/emoji-data-core';

/**
 * Emoji reactions on the community board (T498), after Slack and Discord:
 * a chip per emoji with its count, filled when it is yours. Tap to toggle,
 * long-press to see who reacted, "+" for the full picker, which since T505
 * offers every emoji.
 */

const CHIP_HEIGHT = 30;
const SLOP_Y = (HIT_TARGET - CHIP_HEIGHT) / 2;
const SLOP = { top: SLOP_Y, bottom: SLOP_Y, left: 2, right: 2 };

const labelFor = (emoji: string) =>
  COMMUNITY_REACTIONS.find((r) => reactionIdentity(r.emoji) === reactionIdentity(emoji))?.label ??
  emoji;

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
          accessibilityLabel="Add reaction"
          testID={`${testIDPrefix}-add`}
          style={webSlop({}, SLOP)}>
          {({ pressed }) => (
            <View
              style={{
                height: CHIP_HEIGHT,
                // 44 pt wide; the slop above and below makes it 44 pt tall.
                minWidth: HIT_TARGET,
                borderRadius: CHIP_HEIGHT / 2,
                borderWidth: HAIRLINE,
                borderColor: colors.hairline,
                backgroundColor: pressed ? colors.surfacePressed : colors.fill,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 8,
              }}>
              <Icon name="plus" size={16} weight="semibold" color={colors.textSecondary} />
            </View>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const RECENTS_KEY = 'kgc.reactionRecents.v1';

const PICKER_DATA = pickerCategories(
  unicodeGroups as UnicodeGroup[],
  keywordMap(emojisByCategory),
);
const NAME_BY_IDENTITY = new Map<string, string>(
  PICKER_DATA.flatMap((c) => c.data.map((e) => [reactionIdentity(e.emoji), e.name] as const)),
);
const CATEGORY_ORDER = [
  'recently_used',
  'smileys_emotion',
  'people_body',
  'animals_nature',
  'food_drink',
  'travel_places',
  'activities',
  'objects',
  'symbols',
  'flags',
  'search',
] as const;

/**
 * The full emoji keyboard (T505), after iMessage and WhatsApp: the quick row
 * on top, then every emoji by category, search, skin tones on long press, and
 * the ones you used recently, kept on this phone. A tap toggles and closes.
 *
 * `mine` holds identities (`reactionIdentity`), so ❤ and ❤️ are the same.
 */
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
  const { height: screenHeight } = useWindowDimensions();
  const keyboard = useSoftKeyboardHeight(visible);

  useRecentPicksPersistence({
    initialization: async () => parseRecents(await AsyncStorage.getItem(RECENTS_KEY)),
    onStateChange: (next) =>
      void AsyncStorage.setItem(RECENTS_KEY, JSON.stringify(next.slice(0, RECENT_LIMIT))).catch(
        () => {},
      ),
  });

  const pick = (emoji: string) => {
    const e = pickedReaction(emoji);
    if (e) onPick(e);
    onClose();
  };

  const selected = [...mine].map((id) => NAME_BY_IDENTITY.get(id)).filter((n): n is string => !!n);
  // With the soft keyboard up (searching) the sheet rides above it and the
  // grid shrinks to what is left; the quick row steps aside.
  const searching = keyboard > 0;
  const gridHeight = searching
    ? Math.max(180, Math.min(320, screenHeight - keyboard - 140))
    : Math.round(Math.min(440, screenHeight * 0.5));

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      testID="reaction-picker"
      style={{ paddingHorizontal: Spacing.sm, paddingBottom: searching ? keyboard : Spacing.lg, gap: Spacing.sm }}>
      {searching ? null : (
        <>
          <Text
            variant="title3"
            accessibilityRole="header"
            style={{ paddingTop: Spacing.xs, paddingHorizontal: Spacing.sm }}>
            Add a reaction
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: Spacing.xs }}>
            {QUICK_REACTIONS.map((r) => {
              const on = mine.has(reactionIdentity(r.emoji));
              return (
                <Pressable
                  key={r.key}
                  onPress={() => pick(r.emoji)}
                  accessibilityRole="button"
                  accessibilityLabel={r.label}
                  accessibilityState={{ selected: on }}
                  testID={`reaction-picker-${r.key}`}
                  style={{ width: HIT_TARGET + 6, height: HIT_TARGET + 6 }}>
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
                      <Text style={{ fontSize: 30, lineHeight: 36 }}>{r.emoji}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        </>
      )}
      <View style={{ height: gridHeight }} testID="reaction-picker-keyboard">
        <EmojiKeyboard
          onEmojiSelected={(e) => pick(e.emoji)}
          emojisByCategory={PICKER_DATA as EmojisByCategory[]}
          categoryOrder={[...CATEGORY_ORDER]}
          categoryPosition="top"
          enableSearchBar
          enableRecentlyUsed
          disableSafeArea
          emojiSize={28}
          selectedEmojis={selected}
          theme={{
            container: colors.surface,
            header: colors.textSecondary,
            knob: colors.hairline,
            skinTonesContainer: colors.fill,
            category: {
              icon: colors.textSecondary,
              iconActive: colors.accent,
              container: colors.fill,
              containerActive: colors.surface,
            },
            search: {
              background: colors.fill,
              text: colors.text,
              placeholder: colors.textTertiary,
              icon: colors.textTertiary,
            },
            emoji: { selected: colors.accentSoft },
          }}
          styles={{
            container: { borderRadius: 0, shadowOpacity: 0, elevation: 0, paddingTop: 0 },
            header: { fontSize: 13, fontWeight: '600' },
          }}
        />
      </View>
    </BottomSheet>
  );
}

/** How tall the on-screen keyboard is while `active`, or 0. */
function useSoftKeyboardHeight(active: boolean): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!active) {
      setHeight(0);
      return;
    }
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [active]);
  return height;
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
      {/* Not the one a status bar tap scrolls: that is the list of names. */}
      <ScrollView
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6 }}>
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
