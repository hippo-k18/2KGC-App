import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { sessionSponsor, TIME_ZONE } from '@kgc/shared';

import { now } from '@/lib/clock';
import { activeConference } from '@/lib/conference/conference';
import { useSponsors } from '@/lib/data/directory';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import { useSessions } from '@/lib/data/sessions';

import { scheduleBackgroundRefresh, storePlan, syncActivity } from './background';
import { currentActivity, LIVE_ACTIVITY_MODULE } from './native';
import { useLiveActivityEnabled } from './settings';
import { buildDayPlan, type SessionLike } from './timeline-core';

/** How often to re-check while the app is open: the phase changes at most this often in practice. */
const FOREGROUND_TICK_MS = 60_000;

/**
 * Which conference the data on screen belongs to (T522).
 *
 * The data needs no switch of its own, because `useSessions()` and
 * `useSavedSessions()` read through `getDb()`, which already points at the
 * selected conference's project. This id is in the activity's attributes, so a
 * switch replaces the activity instead of updating it with the other event's
 * session ids.
 */
function conferenceId(): string {
  return activeConference().id;
}

/**
 * The "Today at KGC" Live Activity's driver (T528). Mounted once inside the
 * signed-in tabs, renders nothing.
 *
 * On every foreground, every minute while open, and whenever the programme, My
 * schedule or the setting changes, it rebuilds today's plan and lets
 * `syncActivity` start, update or end the activity. A null module (Android,
 * web, store Expo Go) mounts nothing at all.
 */
export function LiveActivityController() {
  return LIVE_ACTIVITY_MODULE ? <Driver /> : null;
}

function Driver() {
  const { sessions } = useSessions();
  const { saved } = useSavedSessions();
  const { byId: sponsorsById } = useSponsors();
  const enabled = useLiveActivityEnabled();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      if (AppState.currentState === 'active') setTick((n) => n + 1);
    }, FOREGROUND_TICK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setTick((n) => n + 1);
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);

  const savedKey = useMemo(() => [...saved].sort().join(','), [saved]);

  useEffect(() => {
    if (!sessions) return; // Not loaded yet: never end an activity on missing data.
    const conference = conferenceId();
    const running = currentActivity();
    const plan = buildDayPlan({
      sessions: sessions as readonly SessionLike[],
      savedIds: new Set(savedKey ? savedKey.split(',') : []),
      nowMs: now().getTime(),
      timeZone: TIME_ZONE,
      sponsorName: (s) => sessionSponsor(s, sponsorsById)?.name ?? '',
      continueLive: running?.conference === conference,
    });
    let cancelled = false;
    void (async () => {
      try {
        await storePlan(conference, enabled ? plan : null);
        if (cancelled) return;
        await syncActivity(conference, plan, { enabled, foreground: true });
        await scheduleBackgroundRefresh(enabled && plan !== null);
      } catch (e) {
        console.warn('[live-activity] update failed:', (e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessions, savedKey, sponsorsById, enabled, tick]);

  return null;
}
