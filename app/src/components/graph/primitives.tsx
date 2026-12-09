import { View, type ViewStyle } from 'react-native';

/**
 * The two marks the knowledge-graph motif is drawn with: a node (a filled
 * circle) and an edge (a thin straight line between two points).
 *
 * There is no react-native-svg in this app, so an edge is a plain View one
 * hairline tall, as long as the distance between its ends, placed at their
 * midpoint and rotated to their angle. That renders crisply at any size on
 * both platforms, and Reanimated can animate its opacity and scale like any
 * other view.
 */

export interface Point {
  x: number;
  y: number;
}

/** Where to put and how to turn a View so it runs from `a` to `b`. */
export function edgeGeometry(a: Point, b: Point, thickness: number) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.sqrt(dx * dx + dy * dy);
  return {
    left: (a.x + b.x) / 2 - length / 2,
    top: (a.y + b.y) / 2 - thickness / 2,
    width: length,
    height: thickness,
    angle: Math.atan2(dy, dx),
  };
}

export function Edge({
  from,
  to,
  color,
  thickness = 1,
  style,
}: {
  from: Point;
  to: Point;
  color: string;
  thickness?: number;
  style?: ViewStyle;
}) {
  const g = edgeGeometry(from, to, thickness);
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: g.left,
          top: g.top,
          width: g.width,
          height: g.height,
          borderRadius: thickness / 2,
          backgroundColor: color,
          transform: [{ rotate: `${g.angle}rad` }],
        },
        style,
      ]}
    />
  );
}

export function Node({
  at,
  size,
  color,
  ring,
  style,
}: {
  at: Point;
  size: number;
  color: string;
  /** A border colour, for a node drawn over other marks. */
  ring?: string;
  style?: ViewStyle;
}) {
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: at.x - size / 2,
          top: at.y - size / 2,
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          borderWidth: ring ? Math.max(1, size * 0.12) : 0,
          borderColor: ring,
        },
        style,
      ]}
    />
  );
}

export { hashString, seededRandom } from './seed-core';
