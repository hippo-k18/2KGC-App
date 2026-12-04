import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { DECORATIVE, webSlop } from '@/components/a11y';
import {
  buttonLabel,
  countSuffix,
  panelPlacement,
  toggleOption,
  type DropdownMode,
  type DropdownOption,
  type Rect,
} from '@/components/dropdown-core';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type { DropdownOption } from '@/components/dropdown-core';

const BUTTON_HEIGHT = 34;
const SLOP_Y = (HIT_TARGET - BUTTON_HEIGHT) / 2;
const DOT = 8;
const BOX = 20;
/** Show a search field in the panel once the list is this long. */
const SEARCH_FROM = 9;

/** Quick and a little springy: the panel lands in about 250 ms. */
export const DROPDOWN_SPRING = { damping: 19, stiffness: 420, mass: 0.7 } as const;
const CLOSE_MS = 120;

/**
 * A filter button that unfolds a panel straight down from itself.
 *
 * It replaced the bottom sheets and sideways chip rows the app used for
 * filters: the owner's words were that the sheet's animation was "so bad"
 * and that it "should come down from All tracks". The panel is anchored to
 * the button (measured in window coordinates), unfolds from its top edge on a
 * short spring, does not dim the screen, and closes on any tap outside it.
 * Near the foot of the screen it opens upward instead.
 *
 * `multi` ticks several options at once and filters as you tick; `single`
 * picks one and closes. Every option can carry a count, drawn as "(12)", and
 * a colour dot. Past `SEARCH_FROM` options a search field appears at the top
 * of the panel, so a long list (Community topics, interests) stays usable.
 *
 * Reduce Motion: the panel appears and disappears without moving.
 */
export function DropdownFilter({
  options,
  selected,
  onChange,
  mode = 'multi',
  allLabel,
  noun,
  title,
  subtitle,
  icon = 'line.3.horizontal.decrease',
  panelWidth = 300,
  accessibilityNoun,
  footer,
  countNoun = ['item', 'items'],
  testID,
}: {
  options: DropdownOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  mode?: DropdownMode;
  /** The button's text with nothing ticked: "All tracks". */
  allLabel: string;
  /** The button's text with several ticked, beside the count: "Tracks". */
  noun: string;
  /** The panel's heading. Defaults to `noun`. */
  title?: string;
  /** A line under the heading: what the counts cover. */
  subtitle?: string;
  icon?: IconName;
  panelWidth?: number;
  /** Spoken name of the filter: "Tracks". Defaults to `noun`. */
  accessibilityNoun?: string;
  /** Anything to draw under the options (a link to a fuller list). */
  footer?: (close: () => void) => ReactNode;
  /** What a count counts, for screen readers: ['session', 'sessions']. */
  countNoun?: [string, string];
  testID?: string;
}) {
  const colors = useTheme();
  const anchorRef = useRef<View>(null);
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const active = selected.length > 0;
  const { text, badge } = buttonLabel(options, selected, allLabel, noun);
  const spoken = accessibilityNoun ?? noun;
  const names = options.filter((o) => selected.includes(o.id)).map((o) => o.label);

  const open = () => {
    anchorRef.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  };

  return (
    <>
      <Pressable
        ref={anchorRef}
        testID={testID}
        onPress={open}
        accessibilityRole="button"
        accessibilityState={{ expanded: anchor !== null }}
        accessibilityLabel={
          active ? `${spoken}, ${names.length} selected: ${names.join(', ')}` : `${spoken}, ${allLabel}`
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
              maxWidth: 260,
              paddingLeft: 12,
              paddingRight: badge ? 6 : 10,
              borderRadius: Radius.pill,
              borderWidth: HAIRLINE,
              borderColor: active ? colors.chipSelected : colors.border,
              backgroundColor: active
                ? colors.chipSelected
                : pressed || anchor
                  ? colors.surfacePressed
                  : colors.surface,
            }}>
            <Icon name={icon} size={15} color={active ? colors.onChipSelected : colors.text} />
            <Text
              variant="callout"
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 14,
                fontWeight: '500',
                color: active ? colors.onChipSelected : colors.text,
              }}>
              {text}
            </Text>
            {badge ? (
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
                  {badge}
                </Text>
              </View>
            ) : (
              <Chevron open={anchor !== null} color={active ? colors.onChipSelected : colors.textSecondary} />
            )}
          </View>
        )}
      </Pressable>

      {anchor ? (
        <DropdownPanel
          anchor={anchor}
          options={options}
          selected={selected}
          onChange={onChange}
          mode={mode}
          title={title ?? noun}
          subtitle={subtitle}
          width={panelWidth}
          spoken={spoken}
          footer={footer}
          countNoun={countNoun}
          onClosed={() => setAnchor(null)}
        />
      ) : null}
    </>
  );
}

function Chevron({ open, color }: { open: boolean; color: string }) {
  const reduce = useReducedMotion();
  const turn = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turn.value = reduce ? (open ? 1 : 0) : withSpring(open ? 1 : 0, DROPDOWN_SPRING);
  }, [open, reduce, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));
  return (
    <Animated.View style={style} {...DECORATIVE}>
      <Icon name="chevron.down" size={14} color={color} />
    </Animated.View>
  );
}

function DropdownPanel({
  anchor,
  options,
  selected,
  onChange,
  mode,
  title,
  subtitle,
  width,
  spoken,
  footer,
  countNoun,
  onClosed,
}: {
  anchor: Rect;
  options: DropdownOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  mode: DropdownMode;
  title: string;
  subtitle?: string;
  width: number;
  spoken: string;
  footer?: (close: () => void) => ReactNode;
  countNoun: [string, string];
  onClosed: () => void;
}) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [query, setQuery] = useState('');
  const progress = useSharedValue(reduce ? 1 : 0);
  const closing = useRef(false);

  const place = panelPlacement({ anchor, screen, insets, width });

  useEffect(() => {
    if (!reduce) progress.value = withSpring(1, DROPDOWN_SPRING);
  }, [progress, reduce]);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    if (reduce) {
      onClosed();
      return;
    }
    progress.value = withTiming(0, { duration: CLOSE_MS }, (done) => {
      if (done) scheduleOnRN(onClosed);
    });
  };

  const up = place.direction === 'up';
  const panelStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.35], [0, 1], 'clamp'),
      transform: [
        { translateY: interpolate(p, [0, 1], [up ? 10 : -10, 0]) },
        { scaleY: interpolate(p, [0, 1], [0.55, 1]) },
        { scaleX: interpolate(p, [0, 1], [0.94, 1]) },
      ],
    };
  });

  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options;
  const order = options.map((o) => o.id);

  const pick = (id: string) => {
    onChange(toggleOption(selected, id, mode, order));
    if (mode === 'single') close();
  };

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}>
      <Pressable
        onPress={close}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        accessibilityViewIsModal
        onAccessibilityEscape={close}
        style={[
          {
            position: 'absolute',
            left: place.left,
            top: place.top,
            bottom: place.bottom,
            width: place.width,
            maxHeight: place.maxHeight,
            borderRadius: Radius.lg,
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            backgroundColor: colors.surface,
            transformOrigin: up ? 'bottom left' : 'top left',
            shadowColor: colors.shadow,
            shadowOpacity: 0.16,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 8 },
            elevation: 10,
            overflow: Platform.OS === 'android' ? 'hidden' : 'visible',
          },
          panelStyle,
        ]}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingLeft: 14,
            paddingRight: 4,
            paddingTop: 8,
          }}>
          <View style={{ flex: 1 }}>
            <Text variant="heading" accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? (
              <Text variant="caption" tone="tertiary" style={{ fontWeight: '400' }}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          <PanelAction
            label="Clear"
            disabled={selected.length === 0}
            onPress={() => onChange([])}
            a11y={`Clear ${spoken.toLowerCase()} filter`}
          />
          <PanelAction label="Done" bold onPress={close} a11y="Done" />
        </View>

        {options.length >= SEARCH_FROM ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              marginHorizontal: 12,
              marginTop: 6,
              paddingHorizontal: 10,
              minHeight: 36,
              borderRadius: Radius.md,
              backgroundColor: colors.fill,
            }}>
            <Icon name="magnifyingglass" size={14} color={colors.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={`Find ${spoken.toLowerCase()}`}
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel={`Find ${spoken.toLowerCase()}`}
              autoCorrect={false}
              style={{ flex: 1, color: colors.text, fontSize: 15, paddingVertical: 6 }}
            />
          </View>
        ) : null}

        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 6 }}>
          {shown.map((o, i) => {
            const on = selected.includes(o.id);
            return (
              <Pressable
                key={o.id}
                onPress={() => pick(o.id)}
                accessibilityRole={mode === 'multi' ? 'checkbox' : 'radio'}
                accessibilityState={mode === 'multi' ? { checked: on } : { selected: on }}
                accessibilityLabel={
                  o.label +
                  (typeof o.count === 'number'
                    ? `, ${o.count} ${o.count === 1 ? countNoun[0] : countNoun[1]}`
                    : '')
                }
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: HIT_TARGET,
                  paddingHorizontal: 8,
                  borderRadius: Radius.sm,
                  borderTopWidth: i === 0 ? 0 : HAIRLINE,
                  borderTopColor: colors.hairline,
                  backgroundColor: pressed ? colors.surfacePressed : 'transparent',
                })}>
                <View
                  style={{
                    width: BOX,
                    height: BOX,
                    borderRadius: mode === 'multi' ? 6 : BOX / 2,
                    borderWidth: on ? 0 : 1.5,
                    borderColor: colors.border,
                    backgroundColor: on ? colors.accent : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  {...DECORATIVE}>
                  {on ? <Icon name="checkmark" size={13} color={colors.onAccent} /> : null}
                </View>
                {o.color ? (
                  <View
                    style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: o.color }}
                    {...DECORATIVE}
                  />
                ) : null}
                <Text variant="body" style={{ flex: 1, fontSize: 16 }} numberOfLines={2}>
                  {o.label}
                  <Text variant="body" tone="tertiary" style={{ fontSize: 16 }}>
                    {countSuffix(o.count)}
                  </Text>
                </Text>
              </Pressable>
            );
          })}
          {shown.length === 0 ? (
            <Text variant="subhead" tone="secondary" style={{ padding: 12 }}>
              No match for “{query.trim()}”
            </Text>
          ) : null}
          {footer ? footer(close) : null}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

function PanelAction({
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
        minWidth: 56,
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
