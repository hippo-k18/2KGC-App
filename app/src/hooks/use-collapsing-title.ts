import { useCallback, useMemo, useRef } from 'react';
import type { LayoutChangeEvent } from 'react-native';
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
  };
}

export function useCollapsingTitle(): CollapsingTitle {
  const offset = useSharedValue(0);
  const enabled = useSharedValue(0);
  const distance = useSharedValue(0);
  const sizes = useRef({ content: 0, viewport: 0, distance: 0, enabled: false });

  const decide = useCallback(() => {
    const s = sizes.current;
    if (!s.content || !s.viewport) return;
    const next = canCollapse(s.enabled, s.content - s.viewport, s.distance);
    if (next !== s.enabled) {
      s.enabled = next;
      enabled.value = next ? 1 : 0;
    }
  }, [enabled]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      offset.value = event.contentOffset.y;
    },
  });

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
      },
    }),
    [offset, enabled, distance, setDistance, onScroll, decide],
  );
}
