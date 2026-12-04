import { memo, useEffect, useMemo } from 'react';
import { View, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { useMotionAllowed } from '@/hooks/use-motion-allowed';
import { useTheme } from '@/hooks/use-theme';

import { backdropLayout, drift, type BackdropNode } from './backdrop-core';

/** One full drift cycle. Slow enough to read as alive, not as moving. */
const CYCLE_MS = 14000;
/**
 * Cycles drawn each time the screen comes into view, then the graph settles
 * where it started (a whole cycle ends where it began). It used to loop for
 * as long as the screen was open, so Home, Agenda and Me redrew every frame
 * while idle (T495 frame stats): bad for the battery and for UI tests.
 */
const CYCLES_PER_VISIT = 1;
const AMP = 3.5;

/**
 * A small knowledge graph drawn faintly behind a header or an empty state:
 * the motif from Home's hero card, made the app's identity (T491).
 *
 * Each screen passes its own `seed`, so Agenda, People, Community and Me each
 * have their own constellation, the same on every visit. The nodes drift on
 * the UI thread for one slow cycle when the screen comes into view, then rest.
 * Not while the screen is hidden or the app is in the background; under
 * Reduce Motion they hold still. Decorative and untouchable.
 *
 * About twenty views, each a plain circle or a hairline bar.
 */
export const GraphBackdrop = memo(function GraphBackdrop({
  seed,
  width,
  height,
  count = 9,
  opacity = 0.22,
  style,
}: {
  seed: string;
  width: number;
  height: number;
  count?: number;
  opacity?: number;
  style?: ViewStyle;
}) {
  const colors = useTheme();
  const motion = useMotionAllowed();
  const layout = useMemo(() => backdropLayout(seed, width, height, count), [seed, width, height, count]);
  const t = useSharedValue(0);

  useEffect(() => {
    if (!motion) {
      cancelAnimation(t);
      return;
    }
    // On to the next whole cycle from wherever it stopped, then rest there.
    const end = Math.floor(t.value) + CYCLES_PER_VISIT;
    const ms = Math.max(0, (end - t.value) * CYCLE_MS);
    t.value = withTiming(end, { duration: ms, easing: Easing.inOut(Easing.sin) });
    return () => cancelAnimation(t);
  }, [motion, t]);

  return (
    <View
      pointerEvents="none"
      style={[{ position: 'absolute', width, height, opacity }, style]}
      {...DECORATIVE}>
      {layout.edges.map(([a, b]) => (
        <DriftEdge
          key={`${a}-${b}`}
          a={layout.nodes[a]}
          b={layout.nodes[b]}
          t={t}
          color={colors.accent}
        />
      ))}
      {layout.nodes.map((n, i) => (
        <DriftNode key={i} node={n} t={t} color={colors.accent} ring={colors.background} />
      ))}
    </View>
  );
});

function DriftNode({
  node,
  t,
  color,
  ring,
}: {
  node: BackdropNode;
  t: SharedValue<number>;
  color: string;
  ring: string;
}) {
  const size = node.r * 2;
  const style = useAnimatedStyle(() => {
    const p = drift(node, t.value % 1, AMP);
    return { transform: [{ translateX: p.x - node.x }, { translateY: p.y - node.y }] };
  });
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: node.x - size / 2,
          top: node.y - size / 2,
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: node.hub ? color : ring,
          borderWidth: node.hub ? 0 : 1.2,
          borderColor: color,
        },
        style,
      ]}
    />
  );
}

function DriftEdge({
  a,
  b,
  t,
  color,
}: {
  a: BackdropNode;
  b: BackdropNode;
  t: SharedValue<number>;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    const p = drift(a, t.value % 1, AMP);
    const q = drift(b, t.value % 1, AMP);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const length = Math.sqrt(dx * dx + dy * dy);
    return {
      width: length,
      transform: [
        { translateX: (p.x + q.x) / 2 - length / 2 },
        { translateY: (p.y + q.y) / 2 },
        { rotate: `${Math.atan2(dy, dx)}rad` },
      ],
    };
  });
  return (
    <Animated.View
      style={[{ position: 'absolute', left: 0, top: -0.5, height: 1, backgroundColor: color }, style]}
    />
  );
}
