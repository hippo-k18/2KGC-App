import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { sheetFrame, shouldDismiss } from '@/components/bottom-sheet-core';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const OPEN_SPRING = { damping: 32, stiffness: 320, mass: 1 } as const;
const CLOSE_MS = 200;

/**
 * A sheet from the bottom of the screen, over a dim.
 *
 * Every action menu in the app goes through this (T498). A transparent
 * `Modal` with `animationType="slide"` slides its whole window, so the grey
 * dim used to rise up from the bottom with the sheet. Here the Modal itself
 * does not animate: the dim fades where it is and only the sheet slides.
 * Reduce Motion: both crossfade in place.
 *
 * Drag the grabber (or the sheet's top edge) down to close it. The Modal
 * stays mounted until the closing animation has finished, so the parent just
 * flips `visible`.
 */
export function BottomSheet({
  visible,
  onClose,
  children,
  style,
  grabber = true,
  backdropLabel = 'Close',
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Applied to the sheet surface (background, padding, gap). */
  style?: StyleProp<ViewStyle>;
  /** Show the small grab handle at the top. */
  grabber?: boolean;
  /** What the dim says to a screen reader. */
  backdropLabel?: string;
  testID?: string;
}) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const height = useSharedValue(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.value = 0;
      progress.value = reduce
        ? withTiming(1, { duration: 160 })
        : withSpring(1, OPEN_SPRING);
    } else if (mounted) {
      progress.value = withTiming(
        0,
        { duration: reduce ? 140 : CLOSE_MS, easing: Easing.in(Easing.quad) },
        (done) => {
          if (done) scheduleOnRN(setMounted, false);
        },
      );
    }
    // `mounted` is read, not reacted to: only `visible` drives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduce]);

  const requestClose = () => closeRef.current();

  const pan = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-24, 24])
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (shouldDismiss(drag.value, e.velocityY, height.value)) {
        scheduleOnRN(requestClose);
      } else {
        drag.value = withSpring(0, OPEN_SPRING);
      }
    });

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: sheetFrame(progress.value, height.value, drag.value, reduce).backdrop,
  }));
  const sheetStyle = useAnimatedStyle(() => {
    const f = sheetFrame(progress.value, height.value, drag.value, reduce);
    // Hidden until measured: the first frame assumes 480 pt, so a taller sheet
    // showed its top edge, then jumped (T574).
    return { opacity: height.value > 0 ? f.opacity : 0, transform: [{ translateY: f.translateY }] };
  });

  if (!mounted) return null;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}>
      {/* A Modal is its own native window: Android needs a gesture root inside it. */}
      <GestureHandlerRootView style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, backdropStyle]}>
          <Pressable
            testID={testID ? `${testID}-backdrop` : undefined}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={backdropLabel}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          onLayout={(e) => {
            height.value = e.nativeEvent.layout.height;
          }}
          style={[
            {
              backgroundColor: colors.surface,
              borderTopLeftRadius: Radius.xl,
              borderTopRightRadius: Radius.xl,
              overflow: 'hidden',
            },
            style,
            sheetStyle,
          ]}>
          <GestureDetector gesture={pan}>
            <View
              accessible={false}
              style={{ alignItems: 'center', paddingTop: grabber ? 8 : 0, paddingBottom: grabber ? 4 : 0, minHeight: grabber ? 20 : 12 }}>
              {grabber ? (
                <View
                  style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: colors.hairline }}
                />
              ) : null}
            </View>
          </GestureDetector>
          {children}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}
