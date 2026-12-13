import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter, type Href } from 'expo-router';

import { activityPushToken, onActivityPushToken } from '@/lib/live-activity/native';
import { hrefFromNotificationData } from '@/lib/push/push-core';
import { PUSH_AVAILABLE, registerForPush, setLiveActivityToken } from '@/lib/push/registration';

/*
 * While the app is open, a push still shows as a banner (no sound): an agenda
 * change or a message is worth seeing even with the app in hand. Set once, at
 * import, so it is in place before the first notification can arrive.
 */
if (PUSH_AVAILABLE) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Push on the phone (T562). Mounted once the person is past the temporary
 * password and the first-run profile, so the system prompt never comes
 * before the profile setup. Renders nothing.
 *
 *  - Registers this phone's token for the KGC account, asking once.
 *  - Re-registers on every return to the foreground (a token can change, and
 *    the person may have allowed notifications in Settings meanwhile).
 *  - A tapped notification opens the session, thread or announcements it is
 *    about, including one that launched the app.
 *  - Keeps the Live Activity's push token beside the device token.
 */
export function PushRegistrar({ uid }: { uid: string }) {
  return PUSH_AVAILABLE ? <Registrar uid={uid} /> : null;
}

function Registrar({ uid }: { uid: string }) {
  const router = useRouter();
  const laToken = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    const syncActivityToken = async (token: string | null) => {
      if (laToken.current === token) return;
      laToken.current = token;
      await setLiveActivityToken(token);
    };
    const refresh = async (ask: boolean, token?: string) => {
      const state = await registerForPush({ ask, token });
      if (live && state === 'granted') await syncActivityToken(activityPushToken());
    };

    void refresh(true);
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh(false);
    });
    const tokens = Notifications.addPushTokenListener((t) => {
      if (typeof t.data === 'string') void refresh(false, t.data);
    });
    const unActivity = onActivityPushToken((t) => void syncActivityToken(t));
    return () => {
      live = false;
      app.remove();
      tokens.remove();
      unActivity();
    };
  }, [uid]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const href = hrefFromNotificationData(response.notification.request.content.data);
      if (href) router.push(href as Href);
    };
    // The tap that launched the app, once.
    open(Notifications.getLastNotificationResponse());
    Notifications.clearLastNotificationResponse();
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [router]);

  return null;
}
