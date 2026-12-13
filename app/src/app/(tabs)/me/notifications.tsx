import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, ScrollView, Switch, View } from 'react-native';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';

import {
  COLLECTIONS,
  NOTIFICATION_PREF_KEYS,
  PUSH_PREF_KEY,
  wantsPush,
  type NotificationPrefs,
  type PushCategory,
} from '@kgc/shared';

import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { Layout, Spacing } from '@/constants/theme';
import { useTabBarInset } from '@/hooks/use-tab-bar-inset';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { getDb } from '@/lib/firebase/client';
import type { PermissionState } from '@/lib/push/push-core';
import { askPermission, permissionState, registerForPush } from '@/lib/push/registration';

/**
 * Me › Notifications (T562): Whova's notification settings. One switch per
 * kind of push, saved on the profile, where the senders read them. The system
 * permission sits above them, because a switch is no use while iOS refuses
 * every notification from KGC.
 */
const ROWS: { category: PushCategory; title: string; subtitle?: string }[] = [
  { category: 'announcements', title: 'Announcements', subtitle: 'From the organizers' },
  { category: 'schedule', title: 'Schedule changes', subtitle: 'When a session you saved moves or is cancelled' },
  { category: 'messages', title: 'Messages' },
  { category: 'meetings', title: 'Meeting requests' },
];

export default function NotificationsScreen() {
  const colors = useTheme();
  const tabBarInset = useTabBarInset();
  const { user, profile } = useAuth();
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    void permissionState().then(setPermission);
  }, []);
  useEffect(() => {
    check();
    // Back from Settings with notifications allowed: show it, and register.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, [check]);

  async function allow() {
    const next = await askPermission();
    setPermission(next);
    if (next === 'granted') await registerForPush();
  }

  async function setPref(category: PushCategory, value: boolean) {
    if (!user) return;
    setSaving(true);
    setError(null);
    const prefs = profile?.notificationPrefs as NotificationPrefs | undefined;
    // Every key, every time: a nested map under `merge` keeps keys it is not sent.
    const next = Object.fromEntries(
      NOTIFICATION_PREF_KEYS.map((k) => [k, k === PUSH_PREF_KEY[category] ? value : prefs?.[k] !== false]),
    ) as Required<NotificationPrefs>;
    try {
      await setDoc(
        doc(getDb(), COLLECTIONS.users, user.uid),
        { notificationPrefs: next, updatedAt: serverTimestamp() },
        { merge: true },
      );
    } catch (e) {
      setError('Could not save that. Check your connection and try again.');
      console.warn('[notifications] save failed:', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const prefs = profile?.notificationPrefs as NotificationPrefs | undefined;

  return (
    <>
      <PushedHeader title="Notifications" backTitle="Me" backHref="/me" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={{ paddingBottom: Spacing.xxl + tabBarInset }}>
        {permission === 'undetermined' || permission === 'denied' ? (
          <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
            <ListRow
              testID="notifications-allow"
              title={permission === 'denied' ? 'Notifications are off for KGC' : 'Allow notifications'}
              subtitle={permission === 'denied' ? 'Turn them on in Settings' : undefined}
              accent
              chevron
              first
              last
              onPress={permission === 'denied' ? () => void Linking.openSettings() : () => void allow()}
            />
          </View>
        ) : null}

        <SectionHeader>Push notifications</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          {ROWS.map((row, i) => (
            <ListRow
              key={row.category}
              title={row.title}
              subtitle={row.subtitle}
              first={i === 0}
              last={i === ROWS.length - 1}
              trailing={
                <Switch
                  testID={`notifications-${row.category}`}
                  value={wantsPush(prefs, row.category)}
                  disabled={saving || !user}
                  onValueChange={(v) => void setPref(row.category, v)}
                  accessibilityLabel={row.title}
                  trackColor={{ true: colors.accent, false: colors.fill }}
                  ios_backgroundColor={colors.fill}
                />
              }
            />
          ))}
          {error ? (
            <Text
              tone="danger"
              variant="subhead"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: Spacing.xs, paddingTop: Spacing.sm }}>
              {error}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </>
  );
}
