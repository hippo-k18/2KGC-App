import { memo, useMemo, useState } from 'react';
import { Image, View, type ImageSourcePropType } from 'react-native';

import { announced, DECORATIVE } from '@/components/a11y';
import { Edge, Node } from '@/components/graph/primitives';
import { Text } from '@/components/text';
import { AVATAR_SIZE, AvatarTints, GraphAvatarTints } from '@/constants/theme';
import { DEMO_LOGOS } from '@/data/demo/logos';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { useAvatarLookup } from '@/lib/avatar/avatar-lookup';
import { resolveAvatar, type AvatarSource } from '@/lib/avatar/avatar-source-core';
import { cachedGraphAvatar, type Tone } from '@/lib/avatar/graph-avatar-core';
import { hasSamplePhoto, samplePhoto } from '@/lib/avatar/sample-photos';
import { storageEmulatorOrigin } from '@/lib/firebase/client';
import { displayUrl } from '@/lib/photo/photo-core';

/** How strong a `soft` mark is against the tint's background. */
const SOFT = 0.42;

/**
 * The most recognisable picture we have of a person (T496): their photo, a
 * stock portrait for a sample person, their speaker headshot, their company's
 * logo inside their colour ring, and only then a small graph. The order lives
 * in `lib/avatar/avatar-source-core.ts`; headshots and logos come from
 * `AvatarLookupProvider`. Never initials.
 *
 * The graph path is not a placeholder to be removed later: most attendees
 * never upload a photo. A photo that fails to load falls back to the next
 * choice rather than leaving an empty grey circle.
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
  a.company === b.company &&
  a.graphOnly === b.graphOnly &&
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
  /** Their company, for the logo fallback. */
  company?: string;
  /** Always the graph: the concept previews on Edit profile. */
  graphOnly?: boolean;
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
  company,
  graphOnly,
}: AvatarProps) {
  const colors = useTheme();
  const scheme = useScheme();
  const lookup = useAvatarLookup();
  // The URL that failed to load, so a broken photo drops to the next choice.
  const [failed, setFailed] = useState<string | null>(null);

  const a11y = label ? announced(label) : DECORATIVE;

  const source: AvatarSource = useMemo(() => {
    if (graphOnly) return { kind: 'graph' };
    const picked = resolveAvatar(
      { id: seed, photoURL: photoURL && photoURL !== failed ? photoURL : undefined, company },
      lookup,
      hasSamplePhoto,
    );
    return picked.kind === 'headshot' && picked.uri === failed ? { kind: 'graph' } : picked;
  }, [graphOnly, seed, photoURL, failed, company, lookup]);

  const geometry = useMemo(
    () => cachedGraphAvatar({ seed: seed || name.trim() || '?', interests, variant, size, name }),
    // `interests` by value: callers pass a fresh array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seed, name, (interests ?? []).join('\u0000'), variant, size],
  );

  const tints = GraphAvatarTints[scheme];
  const tint = self
    ? { bg: colors.accentSoft, fg: scheme === 'dark' ? AvatarTints.dark[0].fg : colors.accent }
    : tints[geometry.colorIndex % tints.length];
  const circle = { width: size, height: size, borderRadius: size / 2 };

  if (source.kind === 'photo' || source.kind === 'headshot' || source.kind === 'sample') {
    const image: ImageSourcePropType =
      source.kind === 'sample'
        ? samplePhoto(source.id)!
        : { uri: displayUrl(source.uri, storageEmulatorOrigin()) };
    return (
      <Image
        source={image}
        style={{ ...circle, backgroundColor: colors.surfacePressed }}
        onError={source.kind === 'sample' ? undefined : () => setFailed(source.uri)}
        accessibilityIgnoresInvertColors
        accessibilityRole="image"
        {...a11y}
      />
    );
  }

  if (source.kind === 'logo') {
    // The logo on its white plate, inside a ring in the person's own colour,
    // so two people from one company are still two different circles.
    const ring = Math.max(2, Math.round(size * 0.06));
    const logo: ImageSourcePropType = source.logo.sample
      ? DEMO_LOGOS[source.logo.sampleId]
      : { uri: source.logo.uri };
    return (
      <View
        style={{
          ...circle,
          borderWidth: ring,
          borderColor: tint.fg,
          backgroundColor: colors.logoPlate,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          padding: Math.round(size * 0.14),
        }}
        {...a11y}>
        <Image
          source={logo}
          style={{ width: '100%', height: '100%' }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      </View>
    );
  }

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
