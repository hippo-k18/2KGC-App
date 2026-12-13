import type { ReactNode, Ref } from 'react';
import { Platform, ScrollView, View, type ScrollViewProps, type ViewStyle } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { keyboardScrollProps } from '@/lib/keyboard/keyboard-scroll-core';

interface ScreenProps {
  children: ReactNode;
  /**
   * Wrap the content in a ScrollView. Turn this off for screens that host their
   * own FlatList, which must not be nested inside a scroll view.
   */
  scroll?: boolean;
  /** No longer changes anything: every screen sits on `background`. Kept for callers. */
  grouped?: boolean;
  /** Horizontal gutter. Set false for edge-to-edge lists. */
  padded?: boolean;
  contentStyle?: ViewStyle;
  /**
   * For a screen with a text field below the fold. iOS then insets the scroll
   * view by the keyboard and scrolls the focused field clear of it, which is
   * what a `KeyboardAvoidingView` would do with one more wrapper. Off by
   * default, because a screen that already has that wrapper would move twice.
   * Android resizes the window itself and web has no keyboard to avoid.
   */
  avoidKeyboard?: boolean;
  /**
   * No longer changes anything: every screen now lets a tap on a button reach
   * it while the keyboard is up, and a tap on empty space closes the keyboard
   * (`DismissKeyboard`, T480 round 4). Kept for callers.
   */
  persistTaps?: boolean;
  /**
   * For a screen that runs `useKeyboardScroll()` (T539): its `ref` and
   * `scrollProps`, so a field can be revealed with its button above the keys
   * and a drag pulls the keyboard down.
   */
  scrollRef?: Ref<ScrollView>;
  scrollProps?: Partial<ScrollViewProps>;
}

/**
 * Standard screen container. `contentInsetAdjustmentBehavior="automatic"` is
 * what makes iOS large titles collapse correctly on scroll, and it keeps
 * content clear of the native tab bar.
 */
export function Screen({
  children,
  scroll = true,
  grouped = false,
  padded = true,
  contentStyle,
  avoidKeyboard = false,
  scrollRef,
  scrollProps,
}: ScreenProps) {
  const colors = useTheme();
  const background = colors.background;
  const inner: ViewStyle = {
    padding: padded ? Spacing.md : 0,
    gap: Spacing.md,
    ...contentStyle,
  };

  if (!scroll) {
    return (
      <View style={[{ flex: 1, backgroundColor: background }, inner]}>{children}</View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: background }}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={avoidKeyboard}
      // A tap on a control works first time with the keyboard up; a tap on
      // empty space falls through to the app-wide `DismissKeyboard`.
      keyboardShouldPersistTaps="handled"
      // A screen with a field can be dragged to pull the keyboard down (T574).
      keyboardDismissMode={avoidKeyboard ? keyboardScrollProps(Platform.OS).keyboardDismissMode : undefined}
      {...scrollProps}
      contentContainerStyle={inner}>
      {children}
    </ScrollView>
  );
}
