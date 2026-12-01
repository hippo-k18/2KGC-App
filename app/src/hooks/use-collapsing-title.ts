import { useCallback, useMemo, useRef } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import {
  useAnimatedScrollHandler,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { canCollapse } from '@/hooks/collapsing-title-core';

/**
 * What a tab root hands its `TabHeader` so the large title can collapse.
 *
 * `scrollProps` goes on the screen's Reanimated list or scroll view. The
 * scroll offset is read on the UI thread, so the title follows the finger even
 * while JavaScript is busy rendering rows.
 */
export interface CollapsingTitle {
  offset: SharedValue<number>;
  /** 1 when the list is long enough for the title to collapse; see `canCollapse`. */
  enabled: SharedValue<number>;
  /** How far the title can shrink, set by `TabHeader` once it has measured itself. */
  distance: SharedValue<number>;
  setDistance: (distance: number) => void;
  scrollProps: {
    onScroll: ReturnType<typeof useAnimatedScrollHandler>;
    scrollEventThrottle: number;
    onContentSizeChange: (width: number, height: number) => void;
    onLayout: (event: LayoutChangeEvent) => void;
    onScrollEndDrag: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onMomentumScrollEnd: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  };
}

export function useCollapsingTitle(): CollapsingTitle {
  const offset = useSharedValue(0);
  const enabled = useSharedValue(0);
  const distance = useSharedValue(0);
  const sizes = useRef({ content: 0, viewport: 0, distance: 0 });

  const decide = useCallback(() => {
    const s = sizes.current;
    if (!s.content || !s.viewport) return;
    const was = enabled.value === 1;
    const next = canCollapse(was, s.content - s.viewport, s.distance);
    if (next !== was) enabled.value = next ? 1 : 0;
  }, [enabled]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      offset.value = event.contentOffset.y;
      // Every scroll event carries the sizes too, so the decision is checked
      // again here rather than trusted from the last layout callback, which
      // can be stale after the screen has sat behind a pushed one.
      const range = event.contentSize.height - event.layoutMeasurement.height;
      const on = canCollapse(enabled.value === 1, range, distance.value);
      enabled.value = on ? 1 : 0;
    },
  });

  // The same update from JavaScript when a drag or a fling ends. In the T469
  // tour, Me came back from four pushed screens with its title open over a
  // scrolled list, and further swipes did not close it; the UI-thread values
  // had gone stale. These ordinary callbacks set the offset and the decision
  // again from the event itself.
  const settle = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const e = event.nativeEvent;
      offset.value = e.contentOffset.y;
      const range = e.contentSize.height - e.layoutMeasurement.height;
      enabled.value = canCollapse(enabled.value === 1, range, distance.value) ? 1 : 0;
    },
    [offset, enabled, distance],
  );

  const setDistance = useCallback(
    (next: number) => {
      sizes.current.distance = next;
      distance.value = next;
      decide();
    },
    [distance, decide],
  );

  return useMemo(
    () => ({
      offset,
      enabled,
      distance,
      setDistance,
      scrollProps: {
        onScroll,
        scrollEventThrottle: 16,
        onContentSizeChange: (_w: number, h: number) => {
          sizes.current.content = h;
          decide();
        },
        onLayout: (event: LayoutChangeEvent) => {
          sizes.current.viewport = event.nativeEvent.layout.height;
          decide();
        },
        onScrollEndDrag: settle,
        onMomentumScrollEnd: settle,
      },
    }),
    [offset, enabled, distance, setDistance, onScroll, decide, settle],
  );
}
