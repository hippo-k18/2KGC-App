import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** Whether the app is in the foreground, kept current. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

/**
 * Whether a looping, decorative animation may run: its screen is the one on
 * show, the app is in the foreground, and Reduce Motion is off. Tabs stay
 * mounted, so without this a loop on Home kept drawing every frame while you
 * were on Agenda, or with the app in the background (T495 frame stats).
 */
export function useMotionAllowed(): boolean {
  const focused = useIsFocused();
  const active = useAppActive();
  const reduce = useReducedMotion();
  return focused && active && !reduce;
}
