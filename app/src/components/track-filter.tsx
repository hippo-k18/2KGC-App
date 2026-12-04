import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface TrackOption {
  id: string;
  name: string;
  color?: string;
}

const BUTTON_HEIGHT = 34;
const SLOP_Y = (HIT_TARGET - BUTTON_HEIGHT) / 2;
const DOT = 8;
const BOX = 22;

/**
 * The agenda's track filter: one button that opens a sheet of tracks.
 *
 * It replaced a sideways-scrolling row of one chip per track, which allowed
 * one track at a time and hid most of the tracks off the right edge. The sheet
 * shows them all, takes several at once, and gives each a session count so a
 * track with nothing today is visible before it is ticked.
 *
 * Ticking filters the list behind the sheet straight away; there is no Apply.
 * Done only closes.
 */
export function TrackFilter({
  tracks,
  selected,
  counts,
  countScope,
  onChange,
}: {
  tracks: TrackOption[];
  selected: string[];
  /** Sessions per track id in the current scope. */
  counts: Map<string, number>;
  /** What the counts cover, for the sheet's subtitle: "Wednesday 5 May", "Search results". */
  countScope: string;
  onChange: (next: string[]) => void;
}) {
  const colors = useTheme();
  const [open, setOpen] = useState(false);
  const active = selected.length > 0;
  const names = tracks.filter((t) => selected.includes(t.id)).map((t) => t.name);
  const label = !active ? 'All tracks' : names.length === 1 ? names[0] : 'Tracks';

  return (
    <View
      style={{
        flexDirection: 'row',
        paddingHorizontal: Layout.cardGutter,
        paddingTop: 12,
        paddingBottom: 2,
      }}>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={
          active ? `Tracks, ${names.length} selected: ${names.join(', ')}` : 'Tracks, showing all'
        }
        hitSlop={{ top: SLOP_Y, bottom: SLOP_Y }}
        style={webSlop({}, { top: SLOP_Y, bottom: SLOP_Y })}>
        {({ pressed }) => (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              minHeight: BUTTON_HEIGHT,
              maxWidth: 280,
              paddingLeft: 12,
              paddingRight: active && names.length > 1 ? 6 : 12,
              borderRadius: Radius.pill,
              borderWidth: HAIRLINE,
              borderColor: active ? colors.chipSelected : colors.border,
              backgroundColor: active
                ? colors.chipSelected
                : pressed
                  ? colors.surfacePressed
                  : colors.surface,
            }}>
            <Icon
              name="slider.horizontal.3"
              size={15}
              color={active ? colors.onChipSelected : colors.text}
            />
            <Text
              variant="callout"
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 14,
                fontWeight: '500',
                color: active ? colors.onChipSelected : colors.text,
              }}>
              {label}
            </Text>
            {active && names.length > 1 ? (
              <View
                style={{
                  minWidth: 22,
                  height: 22,
                  paddingHorizontal: 6,
                  borderRadius: 11,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.onChipSelected,
                }}
                {...DECORATIVE}>
                <Text variant="label" style={{ color: colors.chipSelected }}>
                  {names.length}
                </Text>
              </View>
            ) : (
              <Icon
                name="chevron.down"
                size={14}
                color={active ? colors.onChipSelected : colors.textSecondary}
              />
            )}
          </View>
        )}
      </Pressable>

      {open ? (
        <TrackSheet
          tracks={tracks}
          selected={selected}
          counts={counts}
          countScope={countScope}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

function TrackSheet({
  tracks,
  selected,
  counts,
  countScope,
  onChange,
  onClose,
}: {
  tracks: TrackOption[];
  selected: string[];
  counts: Map<string, number>;
  countScope: string;
  onChange: (next: string[]) => void;
  onClose: () => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <Animated.View
          entering={SlideInDown.springify().damping(20).stiffness(180)}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{
            maxHeight: height * 0.75,
            backgroundColor: colors.surface,
            borderTopLeftRadius: Radius.xl,
            borderTopRightRadius: Radius.xl,
            paddingBottom: Math.max(insets.bottom, Spacing.md),
          }}>
          <View
            style={{
              alignSelf: 'center',
              width: 36,
              height: 5,
              borderRadius: 3,
              marginTop: Spacing.sm,
              backgroundColor: colors.border,
            }}
            {...DECORATIVE}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: Spacing.sm,
              paddingTop: Spacing.xs,
            }}>
            <SheetAction
              label="Clear"
              disabled={selected.length === 0}
              onPress={() => onChange([])}
              a11y="Clear track filter"
            />
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text variant="heading" accessibilityRole="header">
                Tracks
              </Text>
              <Text variant="caption" tone="tertiary" style={{ fontWeight: '400' }}>
                {countScope}
              </Text>
            </View>
            <SheetAction label="Done" bold onPress={onClose} a11y="Done" />
          </View>

          <ScrollView keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.sm }}>
            {tracks.map((t, i) => {
              const on = selected.includes(t.id);
              const count = counts.get(t.id) ?? 0;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => toggle(t.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${t.name}, ${count} ${count === 1 ? 'session' : 'sessions'}`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: HIT_TARGET + 4,
                    paddingHorizontal: 4,
                    borderTopWidth: i === 0 ? 0 : HAIRLINE,
                    borderTopColor: colors.hairline,
                    opacity: pressed ? 0.6 : 1,
                  })}>
                  <View
                    style={{
                      width: BOX,
                      height: BOX,
                      borderRadius: 6,
                      borderWidth: on ? 0 : 1.5,
                      borderColor: colors.border,
                      backgroundColor: on ? colors.accent : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    {...DECORATIVE}>
                    {on ? <Icon name="checkmark" size={14} color={colors.onAccent} /> : null}
                  </View>
                  <View
                    style={{
                      width: DOT,
                      height: DOT,
                      borderRadius: DOT / 2,
                      backgroundColor: t.color ?? colors.teal,
                    }}
                    {...DECORATIVE}
                  />
                  <Text variant="body" style={{ flex: 1 }} numberOfLines={2}>
                    {t.name}
                    <Text variant="body" tone="tertiary">
                      {` (${count})`}
                    </Text>
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SheetAction({
  label,
  onPress,
  a11y,
  bold,
  disabled,
}: {
  label: string;
  onPress: () => void;
  a11y: string;
  bold?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => ({
        minWidth: 72,
        minHeight: HIT_TARGET,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: Spacing.sm,
        opacity: disabled ? 0.35 : pressed ? 0.5 : 1,
      })}>
      <Text variant="callout" tone="tint" style={{ fontWeight: bold ? '600' : '400' }}>
        {label}
      </Text>
    </Pressable>
  );
}
