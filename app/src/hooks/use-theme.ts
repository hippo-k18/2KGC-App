import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

import { Colors, type ThemeColors } from '@/constants/theme';
import { useEventSettings } from '@/lib/data/event-settings';
import { themeWithBrand } from '@/lib/data/event-settings-core';

/**
 * Resolved palette for the system colour scheme, with the brand colour saved
 * on the dashboard's App Branding laid over it in light mode. With none saved
 * this is `constants/theme.ts` unchanged.
 *
 * The scheme is light unless the attendee picks Dark or Automatic on Me
 * (`lib/appearance.ts`, T480), which overrides the phone's setting app-wide
 * through `Appearance.setColorScheme`. `app.json` keeps
 * `userInterfaceStyle: "automatic"` so that override reaches the status bar,
 * keyboard, native tab bar and system alerts too.
 *
 * The brand overlay is light-only: an organizer picks the colour against a
 * white page, and the same navy or green as a fill on a dark surface would put
 * dark text on dark. Dark mode keeps the built-in light accent.
 */
export function useTheme(): ThemeColors {
  const scheme = useScheme();
  const { brand } = useEventSettings();
  const base: ThemeColors = scheme === 'dark' ? Colors.dark : Colors.light;
  return useMemo(
    () => (scheme === 'dark' ? base : themeWithBrand(base, brand)),
    [base, brand, scheme],
  );
}

/** `'light' | 'dark'`, with the platform's `null`/unspecified treated as light. */
export function useScheme(): 'light' | 'dark' {
  const scheme = useColorScheme();
  return scheme === 'dark' ? 'dark' : 'light';
}
