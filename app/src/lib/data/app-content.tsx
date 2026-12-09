import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { doc } from 'firebase/firestore';

import { APP_CONTENT_DEFAULTS, COLLECTIONS, SETTINGS_KEYS, appContentFromDoc } from '@kgc/shared';

import type { SourceModes } from '@/lib/data/fixture-fallback-core';
import { useDocument } from '@/lib/data/use-document';
import { getDb, isFirebaseConfigured } from '@/lib/firebase/client';

/**
 * Which sections show the bundled sample, from `settings/appContent` (T503).
 *
 * One listener, mounted at the root beside `EventSettingsProvider`, so every
 * data hook reads the same answer and an organizer's switch on the dashboard
 * reaches a phone that is already open. The document is public (it holds
 * nothing but the switches), so it is read before sign-in too.
 *
 * Until it arrives, and whenever it is missing, refused or malformed, the
 * built-in defaults apply (`APP_CONTENT_DEFAULTS`), one section at a time.
 */
const AppContentContext = createContext<SourceModes>(APP_CONTENT_DEFAULTS);

export function AppContentProvider({ children }: { children: ReactNode }) {
  const { data } = useDocument(
    () => (isFirebaseConfigured() ? doc(getDb(), COLLECTIONS.settings, SETTINGS_KEYS.appContent) : null),
    [],
    (_id, d) => appContentFromDoc(d),
  );
  const value = useMemo(() => data ?? APP_CONTENT_DEFAULTS, [data]);
  return <AppContentContext.Provider value={value}>{children}</AppContentContext.Provider>;
}

/** The current mode of every section. */
export function useSourceModes(): SourceModes {
  return useContext(AppContentContext);
}

/** The venue map exists only while the venue section may show the bundled plan. */
export function useVenueMapAvailable(): boolean {
  return useSourceModes().venue !== 'real';
}
