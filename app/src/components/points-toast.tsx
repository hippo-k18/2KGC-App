import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ENGAGEMENT_ACTIONS,
  TIME_ZONE,
  dayIn,
  predictPoints,
  type EngagementAction,
} from '@kgc/shared';

import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useGamification, useMyScore } from '@/lib/data/engagement';
import { onPoints } from '@/lib/engagement/points-events';

const SHOW_MS = 2600;

/** What the toast says under the number. */
const DONE: Record<EngagementAction, string> = {
  profileComplete: 'Profile complete',
  firstPost: 'Your first post',
  post: 'Posted on Community',
  reply: 'Replied',
  reaction: 'Reacted',
  question: 'Question sent',
  pollVote: 'Voted',
  chatMessage: 'Chat message sent',
  checkIn: 'Checked in',
  boothStamp: 'Booth visited',
  message: 'Message sent',
  connection: 'Contact saved',
};

/**
 * "+10 points" after an action that earns them (T555), Whova-style. A
 * prediction from the published values and my last recomputed score, so it
 * stays quiet when gamification is off, a one-time action was already
 * counted, or today's cap is used up. The leaderboard catches up at the next
 * server recompute.
 */
export function PointsToast() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { settings } = useGamification();
  const { score } = useMyScore();
  const [toast, setToast] = useState<{ key: number; points: number; label: string } | null>(null);
  // Actions since the last recompute, so the tenth post today does not
  // promise points the cap will not pay. Cleared when a new score arrives.
  const pending = useRef(new Map<string, number>());
  const latest = useRef({ settings, score });

  useEffect(() => {
    latest.current = { settings, score };
  }, [settings, score]);

  useEffect(() => {
    pending.current.clear();
  }, [score]);

  useEffect(
    () =>
      onPoints((action) => {
        const { settings: s, score: sc } = latest.current;
        const today = dayIn(Date.now(), TIME_ZONE);
        const actions: EngagementAction[] =
          action === 'post' && !(sc?.breakdown?.firstPost?.counted || pending.current.get('firstPost'))
            ? ['firstPost', 'post']
            : [action];
        let total = 0;
        for (const a of actions) {
          const def = ENGAGEMENT_ACTIONS.find((d) => d.key === a);
          const key = def?.capKind === 'once' ? a : `${today}|${a}`;
          const already = pending.current.get(key) ?? 0;
          const p = predictPoints(a, s, sc, today, already);
          if (p > 0) {
            total += p;
            pending.current.set(key, already + 1);
          }
        }
        if (total <= 0) return;
        const label = actions.includes('firstPost') ? DONE.firstPost : DONE[action];
        setToast({ key: Date.now(), points: total, label });
        AccessibilityInfo.announceForAccessibility(`${total} points. ${label}.`);
      }),
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast) return null;
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: insets.top + 8, left: 0, right: 0, alignItems: 'center', zIndex: 1000 }}>
      <Animated.View
        key={toast.key}
        entering={FadeInUp.duration(220)}
        exiting={FadeOutUp.duration(200)}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.sm,
          paddingVertical: 10,
          paddingHorizontal: Spacing.md,
          borderRadius: Radius.pill,
          backgroundColor: colors.surface,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          shadowColor: colors.shadow,
          shadowOpacity: 0.12,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 4,
        }}>
        <Icon name="star.fill" color={colors.tint} size={18} />
        <Text variant="heading" tone="tint">{`+${toast.points} points`}</Text>
        <Text variant="subhead" tone="secondary">
          {toast.label}
        </Text>
      </Animated.View>
    </View>
  );
}
