import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import { nextRotationCount } from './player-core';

/**
 * Portrait everywhere, except while a video is on screen (T540).
 *
 * `app.json` allows every orientation so that a player can go landscape at
 * all; `lockPortrait()` runs at startup to put the rest of the app back to
 * portrait, and each player unlocks while it is mounted.
 */
let players = 0;

export function lockPortrait(): void {
  if (Platform.OS === 'web') return;
  ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
}

function apply(change: 'mount' | 'unmount') {
  const next = nextRotationCount(players, change);
  players = next.count;
  if (next.action === 'unlock') ScreenOrientation.unlockAsync().catch(() => {});
  if (next.action === 'lock') lockPortrait();
}

const LANDSCAPE = new Set([ScreenOrientation.Orientation.LANDSCAPE_LEFT, ScreenOrientation.Orientation.LANDSCAPE_RIGHT]);

/** While mounted, the phone may rotate; returns whether it is landscape now. */
export function useRotatableLandscape(active: boolean): boolean {
  const [landscape, setLandscape] = useState(false);
  useEffect(() => {
    if (!active || Platform.OS === 'web') return;
    apply('mount');
    const sub = ScreenOrientation.addOrientationChangeListener((e) => {
      setLandscape(LANDSCAPE.has(e.orientationInfo.orientation));
    });
    return () => {
      ScreenOrientation.removeOrientationChangeListener(sub);
      setLandscape(false);
      apply('unmount');
    };
  }, [active]);
  return landscape;
}
