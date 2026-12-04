import { memo, useMemo } from 'react';
import { Image, View } from 'react-native';

import { announced, DECORATIVE } from '@/components/a11y';
import { Edge, Node } from '@/components/graph/primitives';
import { Text } from '@/components/text';
import { AVATAR_SIZE, AvatarTints, GraphAvatarTints } from '@/constants/theme';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { cachedGraphAvatar, type Tone } from '@/lib/avatar/graph-avatar-core';

/** How strong a `soft` mark is against the tint's background. */
const SOFT = 0.42;

/**
 * Photo when there is one, a small graph when there is not.
 *
 * The graph path is not a placeholder to be removed later: Storage may not be
 * provisioned, most attendees never upload a photo, and speaker headshots come
 * from an import that may be incomplete. It is the common case.
 *
 * The drawing comes from `lib/avatar/graph-avatar-core.ts`: the seed (a uid,
 * else the name) picks the colour and the layout, the interests shape the
 * graph, and `variant` is the concept the person chose on Edit profile
 * (constellation, orbit, lattice or monogram). So the same person is the same
 * drawing everywhere, which keeps a list scannable instead of uniform. The six
 * pairs live in `theme.ts` as `GraphAvatarTints`, one set per colour scheme.
 *
 * Cheap in long lists: the geometry is cached by input, the component is
 * memoised on its props (interests compared by value), and nothing animates.
 *
 * ## Accessibility
 *
 * An avatar is decorative in every place this app uses it: it is the `leading`
 * slot of a `ListRow` whose title is the person's name, or it sits directly
 * above that name on a profile. Announcing it would make VoiceOver read the name
 * twice, and the photo branch previously announced nothing useful at all — an
 * unlabelled `Image` is read as "image" by both platforms, and the `View` branch
 * was hidden only on iOS because `accessibilityElementsHidden` is iOS-only. In
 * the People list that meant every row was announced as "AS Ada Silva, Chief
 * Data Officer…", with the initials read out as letters before the name they
 * abbreviate.
 *
 * Both branches now use `DECORATIVE`, which covers iOS, Android and web.
 * `label` is the escape hatch for a future placement where no name is adjacent.
 */
export const Avatar = memo(AvatarImpl, (a, b) =>
  a.name === b.name &&
  a.photoURL === b.photoURL &&
  a.size === b.size &&
  a.label === b.label &&
  a.self === b.self &&
  a.seed === b.seed &&
  a.variant === b.variant &&
  (a.interests ?? []).join('\u0000') === (b.interests ?? []).join('\u0000'),
);

export interface AvatarProps {
  name: string;
  photoURL?: string;
  size?: number;
  /** Announce the avatar with this label instead of hiding it. */
  label?: string;
  /** The signed-in person: always the navy tint, as on Home and Me. */
  self?: boolean;
  /** The uid (a speaker's id for speakers). Falls back to the name. */
  seed?: string;
  /** The person's interests; they shape the graph. */
  interests?: readonly string[];
  /** The concept they picked, 0 to 3. Anything else draws the default. */
  variant?: number;
}

function AvatarImpl({
  name,
  photoURL,
  size = AVATAR_SIZE,
  label,
  self,
  seed,
  interests,
  variant,
}: AvatarProps) {
  const colors = useTheme();
  const scheme = useScheme();

  const a11y = label ? announced(label) : DECORATIVE;

  const geometry = useMemo(
    () =>
      photoURL
        ? null
        : cachedGraphAvatar({ seed: seed || name.trim() || '?', interests, variant, size, name }),
    // `interests` by value: callers pass a fresh array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [photoURL, seed, name, (interests ?? []).join('\u0000'), variant, size],
  );

  if (photoURL || !geometry) {
    return (
      <Image
        source={{ uri: photoURL }}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: colors.surfacePressed,
        }}
        accessibilityIgnoresInvertColors
        accessibilityRole="image"
        {...a11y}
      />
    );
  }

  const tints = GraphAvatarTints[scheme];
  const tint = self
    ? { bg: colors.accentSoft, fg: scheme === 'dark' ? AvatarTints.dark[0].fg : colors.accent }
    : tints[geometry.colorIndex % tints.length];
  const opacity = (tone: Tone) => (tone === 'soft' ? SOFT : 1);

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tint.bg,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
      {...a11y}>
      {geometry.rings.map((r, i) => (
        <View
          key={`r${i}`}
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: r.x - r.r,
            top: r.y - r.r,
            width: r.r * 2,
            height: r.r * 2,
            borderRadius: r.r,
            borderWidth: r.width,
            borderColor: tint.fg,
            opacity: opacity(r.tone),
          }}
        />
      ))}
      {geometry.edges.map((e, i) => (
        <Edge
          key={`e${i}`}
          from={e.from}
          to={e.to}
          thickness={e.width}
          color={tint.fg}
          style={{ opacity: opacity(e.tone) }}
        />
      ))}
      {geometry.nodes.map((n, i) => (
        <Node
          key={`n${i}`}
          at={n}
          size={n.r * 2}
          color={n.hollow ? tint.bg : tint.fg}
          ring={n.hollow ? tint.fg : undefined}
          style={{ opacity: opacity(n.tone) }}
        />
      ))}
      {geometry.letter ? (
        <Text
          variant="heading"
          // The circle is a fixed geometric size that cannot grow with Dynamic
          // Type without breaking every row it sits in, so the letter must not
          // grow either. Nothing is lost: it restates the name beside it, which
          // does scale.
          allowFontScaling={false}
          style={{
            fontSize: geometry.letter.fontSize,
            lineHeight: geometry.letter.fontSize * 1.25,
            color: tint.fg,
            fontWeight: '700',
          }}>
          {geometry.letter.char}
        </Text>
      ) : null}
    </View>
  );
}
