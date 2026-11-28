import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { ROUND_BUTTON } from '@/components/round-button';
import { SearchField, type SearchFieldProps } from '@/components/search-field';
import { SegmentedControl } from '@/components/segmented-control';
import { Text } from '@/components/text';
import { HIT_TARGET, Layout } from '@/constants/theme';
import { useScheme, useTheme } from '@/hooks/use-theme';

export interface HeaderSegments {
  options: readonly string[];
  /** Index into `options`. */
  value: number;
  onChange: (next: number) => void;
  /** Spoken name of the control. */
  label?: string;
}

/**
 * The top of every tab root: no bar and no fill, an iOS large title on the
 * page background, and 40pt round buttons on the right (Messages, your
 * avatar, New topic). Optional rows below it: a search field, a segmented
 * control, and anything else the screen passes as `children` (a chip row).
 *
 * The title is drawn in a plain view on both platforms rather than through
 * the native stack's `headerLargeTitle`: tab roots carry their search and
 * segment rows in the same block, and a native large title would put those in
 * the scroll view, under a translucent bar, on iOS only. The block sits at the
 * safe-area top, so the title clears the clock on every phone.
 *
 * Only the focused screen sets the status bar. Tab roots stay mounted behind
 * other tabs and pushed screens, and a mounted <StatusBar> keeps its style.
 */
export function TabHeader({
  title,
  eyebrow,
  trailing,
  search,
  segments,
  children,
}: {
  title: string;
  /** A short line above the title: Home's date. */
  eyebrow?: string;
  /** Round buttons, right of the title. */
  trailing?: ReactNode;
  search?: SearchFieldProps;
  segments?: HeaderSegments;
  children?: ReactNode;
}) {
  const colors = useTheme();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();

  return (
    <View style={{ backgroundColor: colors.background, paddingTop: insets.top + 8 }}>
      {focused ? <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} /> : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 12,
          paddingHorizontal: Layout.titleGutter,
        }}>
        <View style={{ flex: 1, gap: 2 }}>
          {eyebrow ? (
            <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
              {eyebrow}
            </Text>
          ) : null}
          <Text variant="largeTitle" accessibilityRole="header">
            {title}
          </Text>
        </View>
        {trailing ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 4 }}>
            {trailing}
          </View>
        ) : null}
      </View>
      {segments ? (
        <SegmentedControl
          options={segments.options}
          value={segments.value}
          onChange={segments.onChange}
          label={segments.label}
          style={{ marginHorizontal: Layout.cardGutter, marginTop: 14 }}
        />
      ) : null}
      {search ? (
        <SearchField {...search} style={{ marginHorizontal: Layout.cardGutter, marginTop: 12 }} />
      ) : null}
      {children}
      <View style={{ height: 8 }} />
    </View>
  );
}

/**
 * Your avatar as a 40pt round button: Home's link to the profile.
 */
export function ProfileButton({
  name,
  photoURL,
  onPress,
}: {
  name: string;
  photoURL?: string;
  onPress: () => void;
}) {
  const slop = (HIT_TARGET - ROUND_BUTTON) / 2;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, profile`}
      accessibilityHint="Opens your profile"
      hitSlop={slop}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Avatar name={name} photoURL={photoURL} size={ROUND_BUTTON} self />
    </Pressable>
  );
}
