import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { RefreshControl, type RefreshControlProps } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/** How long the refresh spinner stays: long enough to read as an answer. */
export const REFRESH_MS = 700;

/**
 * Pull to refresh for a list fed by live listeners, as Home has done since
 * T491: the pull re-opens every listener passed in (`retry` from the data
 * hooks), and the spinner is held briefly rather than tied to a snapshot.
 * The listeners answer on their own time, often from the cache before the
 * spinner has drawn, so there is nothing better to wait for.
 *
 * `refreshedAt` changes once each refresh settles, for a screen that shows a
 * note (Home's "Updated").
 */
export function usePullToRefresh(retries: readonly (() => void)[]): {
  refreshControl: ReactElement<RefreshControlProps>;
  refreshedAt: number;
} {
  const colors = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(0);
  // The latest callbacks, so `onRefresh` stays one function across renders
  // and the RefreshControl is not rebuilt on every snapshot.
  const latest = useRef(retries);
  latest.current = retries;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    for (const retry of latest.current) retry();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setRefreshing(false);
      setRefreshedAt(Date.now());
    }, REFRESH_MS);
  }, []);

  return {
    refreshControl: (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor={colors.tint}
        colors={[colors.accent]}
        progressBackgroundColor={colors.surface}
      />
    ),
    refreshedAt,
  };
}
