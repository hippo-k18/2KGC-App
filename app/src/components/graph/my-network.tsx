import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { DECORATIVE } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { networkLayout, networkModel, type NetworkPerson, type Pt } from '@/lib/avatar/network-core';
import { useAuth } from '@/lib/auth/auth-provider';
import { useDirectory, useSavedContacts } from '@/lib/data/directory';
import { otherParticipant, type Thread } from '@/lib/data/messages';
import { useBlocked } from '@/lib/data/safety';
import { useSuggestions } from '@/lib/data/suggestions';

const HEIGHT = 196;
const ME = 36;
const PERSON = 30;
const INTEREST = 12;
const LABEL_WIDTH = 84;

/** Pop: quick, with a little overshoot. */
const POP = { damping: 12, stiffness: 300, mass: 0.7 } as const;

/**
 * "Your network" on Me: you in the middle, your interests around you, and the
 * people you share them with, saved or wrote to on the outside. A tap opens
 * the suggestions, or Edit profile when there is nothing to draw yet.
 *
 * Every input is already on the device: your profile, the directory, your
 * saved contacts, your threads and the suggestions ranking. Nodes pop in with
 * a spring and the links grow out from the middle, all inside ~0.7 s; with
 * Reduce Motion on, the graph is simply there.
 */
export function MyNetwork({ threads }: { threads: Thread[] | null | undefined }) {
  const colors = useTheme();
  const router = useRouter();
  const { user, profile } = useAuth();
  const { people } = useDirectory();
  const { saved } = useSavedContacts();
  const { blocked } = useBlocked();
  const { suggestions } = useSuggestions(12);
  const [width, setWidth] = useState(0);

  const myInterests = useMemo(() => profile?.interests ?? [], [profile?.interests]);

  const { model, byUid } = useMemo(() => {
    const index = new Map((people ?? []).map((p) => [p.uid, p]));
    const close = new Set<string>(saved);
    for (const t of threads ?? []) if (user) close.add(otherParticipant(t, user.uid));
    const candidates: NetworkPerson[] = [];
    for (const uid of close) {
      const p = index.get(uid);
      if (p && uid !== user?.uid && !blocked.has(uid)) candidates.push({ uid, interests: p.interests, close: true });
    }
    for (const s of suggestions ?? []) {
      index.set(s.person.uid, s.person);
      candidates.push({ uid: s.person.uid, interests: s.person.interests });
    }
    return { model: networkModel(myInterests, candidates), byUid: index };
  }, [people, saved, threads, user, blocked, suggestions, myInterests]);

  const layout = useMemo(
    () => (width ? networkLayout(model, width, HEIGHT, PERSON / 2 + 2) : null),
    [model, width],
  );

  const empty = !model.interests.length && !model.people.length;
  const ni = model.interests.length;
  const np = model.people.length;
  const summary = empty
    ? 'Add interests to see who shares them.'
    : `${ni} ${ni === 1 ? 'interest' : 'interests'}, ${np} ${np === 1 ? 'person' : 'people'}`;

  // Delays in drawing order: you, your links, your interests, then theirs.
  const edgeDelay = (k: number) => (k < ni ? 60 + k * 30 : 260 + (k - ni) * 25);

  return (
    <Pressable
      onPress={() => router.push(empty ? '/me/profile' : '/people/suggested')}
      accessibilityRole="button"
      accessibilityLabel={`Your network, ${summary}`}
      accessibilityHint={empty ? 'Opens Edit profile' : 'Opens people you might want to meet'}
      style={({ pressed }) => ({
        marginTop: Spacing.sm,
        padding: Spacing.md,
        gap: Spacing.sm,
        borderRadius: Radius.xl,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading">Your network</Text>
          <Text variant="subhead" tone="secondary">
            {summary}
          </Text>
        </View>
        <Icon name="chevron.right" size={14} color={colors.chevron} />
      </View>
      <View
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
        style={{ height: HEIGHT }}
        {...DECORATIVE}>
        {layout ? (
          <>
            {layout.edges.map((e, k) => (
              <GrowEdge
                key={`e${k}-${e.to.x.toFixed(1)}-${e.to.y.toFixed(1)}`}
                from={e.from}
                to={e.to}
                color={e.kind === 'interest' ? colors.accent : colors.border}
                opacity={e.kind === 'interest' ? 0.5 : 1}
                delay={edgeDelay(k)}
              />
            ))}
            {layout.interests.map((p, i) => (
              <Pop key={`i${model.interests[i]}`} at={p} size={INTEREST} delay={140 + i * 40}>
                <View
                  style={{
                    width: INTEREST,
                    height: INTEREST,
                    borderRadius: INTEREST / 2,
                    backgroundColor: colors.accentSoft,
                    borderWidth: 2,
                    borderColor: colors.accent,
                  }}
                />
              </Pop>
            ))}
            {layout.interests.map((p, i) => (
              <Text
                key={`l${model.interests[i]}`}
                variant="caption"
                tone="secondary"
                numberOfLines={1}
                allowFontScaling={false}
                style={{
                  position: 'absolute',
                  left: p.x - LABEL_WIDTH / 2,
                  top: p.y + INTEREST / 2 + 2,
                  width: LABEL_WIDTH,
                  textAlign: 'center',
                  fontSize: 11,
                }}>
                {model.interests[i]}
              </Text>
            ))}
            {layout.people.map((p, k) => {
              const person = byUid.get(model.people[k].uid);
              return (
                <Pop key={`p${model.people[k].uid}`} at={p} size={PERSON + 4} delay={320 + k * 40}>
                  <View
                    style={{
                      borderRadius: (PERSON + 4) / 2,
                      borderWidth: 2,
                      borderColor: colors.surface,
                      backgroundColor: colors.surface,
                    }}>
                    <Avatar
                      name={person?.name ?? ' '}
                      photoURL={person?.photoURL}
                      company={person?.company}
                      seed={model.people[k].uid}
                      interests={person?.interests}
                      variant={person?.avatarVariant}
                      size={PERSON}
                    />
                  </View>
                </Pop>
              );
            })}
            <Pop at={layout.me} size={ME + 4} delay={0}>
              <View
                style={{
                  borderRadius: (ME + 4) / 2,
                  borderWidth: 2,
                  borderColor: colors.surface,
                  backgroundColor: colors.surface,
                }}>
                <Avatar
                  name={profile?.name ?? 'You'}
                  photoURL={profile?.photoURL}
                  company={profile?.company}
                  seed={user?.uid}
                  interests={myInterests}
                  variant={profile?.avatarVariant}
                  size={ME}
                  self
                />
              </View>
            </Pop>
          </>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A node that springs from nothing to full size after `delay` ms. */
function Pop({
  at,
  size,
  delay,
  children,
}: {
  at: Pt;
  size: number;
  delay: number;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) {
      scale.value = 1;
      return;
    }
    scale.value = withDelay(delay, withSpring(1, POP));
  }, [reduceMotion, delay, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: at.x - size / 2,
          top: at.y - size / 2,
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}>
      {children}
    </Animated.View>
  );
}

/** A link that grows from its first end to its second. */
function GrowEdge({
  from,
  to,
  color,
  opacity,
  delay,
}: {
  from: Pt;
  to: Pt;
  color: string;
  opacity: number;
  delay: number;
}) {
  const reduceMotion = useReducedMotion();
  const grow = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) {
      grow.value = 1;
      return;
    }
    grow.value = withDelay(delay, withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }));
  }, [reduceMotion, delay, grow]);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const style = useAnimatedStyle(() => ({
    transform: [{ rotate: `${angle}rad` }, { scaleX: grow.value }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: from.x,
          top: from.y - 0.75,
          width: length,
          height: 1.5,
          borderRadius: 0.75,
          backgroundColor: color,
          opacity,
          // Rotate and grow about the start, so the link draws outwards.
          transformOrigin: '0% 50%',
        },
        style,
      ]}
    />
  );
}
