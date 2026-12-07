import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import {
  createContext,
  Fragment,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { ConferencePicker } from '@/components/conference-picker';
import { MyProfileScreen } from '@/components/my-profile-screen';
import { useMyProfile } from '@/lib/conference/my-profile';
import {
  CONFERENCE_CHOICE_KEY,
  demoHiddenFromRest,
  effectiveChoice,
  parseConferenceChoice,
  pickerCards,
  type ConferenceId,
} from '@/lib/conference/conference-core';
import { activeConference, allConferences, setActiveConference } from '@/lib/conference/conference';
import { firestoreRestOrigin } from '@/lib/firebase/client';

/**
 * The conference picker at app entry (T522), and the scope everything else
 * runs in.
 *
 * Until a conference is chosen nothing under the gate renders, so no Firebase
 * app is started. Once one is, `setActiveConference` runs before the children
 * render, and they render under a `key` of that conference: switching unmounts
 * the whole tree, which closes every listener of the old conference before a
 * single read goes to the new one.
 */

interface ConferenceContextValue {
  conference: ConferenceId;
  /** Back to the picker. The account of each conference stays signed in. */
  switchConference: () => void;
}

const ConferenceContext = createContext<ConferenceContextValue>({
  conference: 'kgc-2027',
  switchConference: () => {},
});

export function useConference(): ConferenceContextValue {
  return use(ConferenceContext);
}

/** Device key for the last kill-switch value seen, used when the read fails. */
const HIDE_DEMO_CACHE_KEY = 'kgc.hideDemoConference.v1';
const FLAG_TIMEOUT_MS = 3500;

/**
 * Reads the live `settings/branding` over REST, signed out. Not through the
 * Firebase SDK, so the picker never starts the live app for somebody heading
 * into the demo. Resolves to the cached value, then false, when unreachable.
 */
async function readHideDemo(): Promise<boolean> {
  const cached = (await AsyncStorage.getItem(HIDE_DEMO_CACHE_KEY).catch(() => null)) === '1';
  const project = allConferences()['kgc-2027'].config.projectId;
  const url = `${firestoreRestOrigin()}/v1/projects/${project}/databases/(default)/documents/settings/branding`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLAG_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 404) {
      await AsyncStorage.setItem(HIDE_DEMO_CACHE_KEY, '0').catch(() => {});
      return false;
    }
    if (!res.ok) return cached;
    const hidden = demoHiddenFromRest(await res.json());
    await AsyncStorage.setItem(HIDE_DEMO_CACHE_KEY, hidden ? '1' : '0').catch(() => {});
    return hidden;
  } catch {
    return cached;
  } finally {
    clearTimeout(timer);
  }
}

export function ConferenceGate({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [choice, setChoice] = useState<ConferenceId | null>(null);
  const [hideDemo, setHideDemo] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const my = useMyProfile();

  useEffect(() => {
    let live = true;
    void (async () => {
      const stored = parseConferenceChoice(
        await AsyncStorage.getItem(CONFERENCE_CHOICE_KEY).catch(() => null),
      );
      // A remembered KGC 2027 opens straight away; anything else waits for the
      // kill switch, so a hidden demo is never entered from memory.
      if (stored === 'kgc-2027') {
        if (!live) return;
        setChoice(stored);
        setLoaded(true);
        void readHideDemo().then((h) => live && setHideDemo(h));
        return;
      }
      const hidden = await readHideDemo();
      if (!live) return;
      setHideDemo(hidden);
      setChoice(effectiveChoice(stored, hidden));
      setLoaded(true);
    })();
    return () => {
      live = false;
    };
  }, []);

  // The picker draws its own first frame; the root navigator hides the splash
  // once a conference is open.
  useEffect(() => {
    if (loaded && !choice) void SplashScreen.hideAsync();
  }, [loaded, choice]);

  const pick = useCallback((id: ConferenceId) => {
    setActiveConference(id);
    void AsyncStorage.setItem(CONFERENCE_CHOICE_KEY, id).catch(() => {});
    setChoice(id);
  }, []);

  const switchConference = useCallback(() => {
    void AsyncStorage.removeItem(CONFERENCE_CHOICE_KEY).catch(() => {});
    setChoice(null);
    void readHideDemo().then(setHideDemo);
  }, []);

  const value = useMemo(
    () => ({ conference: choice ?? 'kgc-2027', switchConference }),
    [choice, switchConference],
  );

  if (!loaded) return null;
  if (!choice) {
    if (profileOpen) return <MyProfileScreen my={my} onClose={() => setProfileOpen(false)} />;
    return (
      <ConferencePicker
        cards={pickerCards(hideDemo)}
        onPick={pick}
        my={my}
        onOpenProfile={() => setProfileOpen(true)}
      />
    );
  }

  // Set before the children render, so their first Firebase call already goes
  // to the chosen conference. Idempotent, so a re-render is harmless.
  setActiveConference(choice);
  activeConference();

  return (
    <ConferenceContext value={value}>
      <Fragment key={choice}>{children}</Fragment>
    </ConferenceContext>
  );
}
