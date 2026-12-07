import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { now } from '@/lib/clock';

import { currentActivity, endActivity, liveActivitiesSupported, showActivity } from './native';
import { loadLiveActivityEnabled } from './settings';
import { activityContent, contentKey, needsRestart, runDecision, type DayPlan } from './timeline-core';

/**
 * Keeping the Live Activity right (T528), from the foreground and from a
 * background refresh.
 *
 * The foreground controller (controller.tsx) builds the day's plan from
 * Firestore and stores it here. A background refresh cannot sign in or open
 * Firestore listeners in any useful time, and does not need to: it reads the
 * stored plan and sends the phase for the current minute. iOS decides when a
 * background refresh runs (often rarely, see expo-background-task's docs), so
 * the widget never depends on one; `staleAt` and the precomputed fallback
 * carry it between updates.
 */

export const LIVE_ACTIVITY_TASK = 'kgc-live-activity-refresh';
const PLAN_KEY = 'kgc.live-activity.plan';

interface StoredPlan {
  conference: string;
  plan: DayPlan;
}

let lastKey: string | null = null;

export async function storePlan(conference: string, plan: DayPlan | null): Promise<void> {
  try {
    if (plan) await AsyncStorage.setItem(PLAN_KEY, JSON.stringify({ conference, plan } satisfies StoredPlan));
    else await AsyncStorage.removeItem(PLAN_KEY);
  } catch {
    // A missed background refresh is the only cost.
  }
}

async function readPlan(): Promise<StoredPlan | null> {
  try {
    const raw = await AsyncStorage.getItem(PLAN_KEY);
    return raw ? (JSON.parse(raw) as StoredPlan) : null;
  } catch {
    return null;
  }
}

/**
 * Show, update or end the activity for `plan` at this moment. `foreground`
 * false means a background refresh, where iOS lets the app update or end an
 * activity but not start one.
 */
export async function syncActivity(
  conference: string,
  plan: DayPlan | null,
  opts: { enabled: boolean; foreground: boolean },
): Promise<void> {
  const running = currentActivity();
  if (!opts.enabled || !liveActivitiesSupported()) {
    if (running) await endActivity(null, true);
    lastKey = null;
    return;
  }
  const t = now().getTime();
  const decision = runDecision(plan, t);
  if (decision === 'end' || !plan) {
    if (running) await endActivity(null, true);
    lastKey = null;
    return;
  }
  if (decision === 'wait') return;
  const content = activityContent(plan, t);
  const key = contentKey(conference, content);
  const restart = opts.foreground && needsRestart(running?.startedAt ?? null, t, plan);
  if (running && running.conference === conference && !restart && key === lastKey) return;
  await showActivity(conference, content, { restart, allowStart: opts.foreground });
  lastKey = key;
}

/** The background refresh's whole job. */
export async function refreshFromStoredPlan(): Promise<void> {
  const stored = await readPlan();
  const enabled = await loadLiveActivityEnabled();
  await syncActivity(stored?.conference ?? '', stored?.plan ?? null, { enabled, foreground: false });
}

/**
 * Defined at startup (root layout import), because a background launch runs
 * the bundle without opening any screen. iOS only, and loaded lazily so a
 * build without the native modules (store Expo Go) is unaffected.
 */
function defineBackgroundTask() {
  if (Platform.OS !== 'ios') return;
  try {
    const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    if (TaskManager.isTaskDefined(LIVE_ACTIVITY_TASK)) return;
    TaskManager.defineTask(LIVE_ACTIVITY_TASK, async () => {
      try {
        await refreshFromStoredPlan();
        return BackgroundTask.BackgroundTaskResult.Success;
      } catch {
        return BackgroundTask.BackgroundTaskResult.Failed;
      }
    });
  } catch {
    // No task manager in this binary.
  }
}

/** Ask iOS for periodic refreshes while there is an activity to keep, and stop asking after. */
export async function scheduleBackgroundRefresh(on: boolean): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    const registered = await TaskManager.isTaskRegisteredAsync(LIVE_ACTIVITY_TASK);
    if (on && !registered) await BackgroundTask.registerTaskAsync(LIVE_ACTIVITY_TASK, { minimumInterval: 15 });
    if (!on && registered) await BackgroundTask.unregisterTaskAsync(LIVE_ACTIVITY_TASK);
  } catch {
    // Background refresh is a bonus; the activity works without it.
  }
}

/**
 * Signed out of the KGC account (T529): take the activity off the Lock Screen
 * and forget the stored plan, so the next person on the phone never sees the
 * last person's schedule and the background refresh has nothing to revive.
 */
export async function endActivityOnSignOut(): Promise<void> {
  lastKey = null;
  await storePlan('', null);
  try {
    if (currentActivity()) await endActivity(null, true);
  } catch {
    // Nothing to end on this phone.
  }
  await scheduleBackgroundRefresh(false);
}

defineBackgroundTask();
