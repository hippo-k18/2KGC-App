import AsyncStorage from '@react-native-async-storage/async-storage';
import { onAuthStateChanged } from 'firebase/auth';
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

import {
  CONFERENCE_CHOICE_KEY,
  demoHiddenFromRest,
  effectiveChoice,
  entryState,
  parseConferenceChoice,
  type ConferenceId,
} from '@/lib/conference/conference-core';
import { allConferences, setActiveConference } from '@/lib/conference/conference';
import { firestoreRestOrigin, getFirebaseAuth } from '@/lib/firebase/client';
import { endActivityOnSignOut } from '@/lib/live-activity/background';
import { clearSignedOutUserData } from '@/lib/auth/sign-out-cleanup';

/**
 * The scope everything else runs in (T522), and the entry order of addendum 2:
 * sign in to the KGC account, the first-run profile and tutorial, the picker,
 * then the chosen conference.
 *
 * The KGC account is the live project's Auth, so the entry runs as the KGC
 * 2027 tree: its own sign-in screen, temporary password and welcome sheet.
 * The root navigator shows the tutorial and the picker once those are done.
 * The tree renders under a `key` of its project: moving to or from the demo
 * unmounts it, which closes every listener of the old project before a single
 * read goes to the new one.
 */

interface ConferenceContextValue {
  /** The project the tree under the gate runs against. */
  conference: ConferenceId;
  /** True before a conference is open: sign-in, the first-run steps, the picker. */
  entry: boolean;
  /** The live kill switch: the Demo Conference card is hidden. */
  hideDemo: boolean;
  /** From the picker. */
  pick: (id: ConferenceId) => void;
  /** Back to the picker. Every account stays signed in. */
  switchConference: () => void;
}

const ConferenceContext = createContext<ConferenceContextValue>({
  conference: 'kgc-2027',
  entry: true,
  hideDemo: false,
  pick: () => {},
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
  /** The KGC account (the live project's Auth); undefined until its session has loaded. */
  const [liveSignedIn, setLiveSignedIn] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void (async () => {
      const stored = parseConferenceChoice(
        await AsyncStorage.getItem(CONFERENCE_CHOICE_KEY).catch(() => null),
      );
      // Nothing waits on the network (T539): the kill switch is taken from
      // the last value this phone saw, the remembered conference opens at
      // once, and the fresh value follows. Build 8 held a remembered Demo
      // behind a REST read of up to 3.5 s on every cold start. If the fresh
      // value hides a Demo that is open, it moves to KGC 2027 then, which is
      // what the switch is for.
      const cachedHidden = (await AsyncStorage.getItem(HIDE_DEMO_CACHE_KEY).catch(() => null)) === '1';
      if (!live) return;
      const apply = (hidden: boolean) => {
        setHideDemo(hidden);
        const next = effectiveChoice(stored, hidden);
        // A hidden demo is forgotten, not just skipped (T524 finding 3).
        if (next !== stored && next) void AsyncStorage.setItem(CONFERENCE_CHOICE_KEY, next).catch(() => {});
        setChoice((current) => (current === stored || current === null ? next : current));
      };
      apply(cachedHidden);
      setLoaded(true);
      void readHideDemo().then((h) => {
        if (live && h !== cachedHidden) apply(h);
      });
    })();
    return () => {
      live = false;
    };
  }, []);

  // One sign-in for everything: the KGC account. Signed out of it (Sign out,
  // Sign out everywhere, a deleted account) means back to the sign-in screen
  // with nothing remembered, whichever conference was open.
  useEffect(
    () =>
      onAuthStateChanged(getFirebaseAuth(allConferences()['kgc-2027']), (u) => {
        setLiveSignedIn(Boolean(u));
        if (!u) {
          setChoice(null);
          void AsyncStorage.removeItem(CONFERENCE_CHOICE_KEY).catch(() => {});
          // The Live Activity shows this account's schedule: it goes too (T529),
          // with the stamps, cached badges and feedback name (T531).
          void endActivityOnSignOut();
          void clearSignedOutUserData();
        }
      }),
    [],
  );

  // The remembered choice can load after the signed-out answer: drop it too.
  useEffect(() => {
    if (liveSignedIn === false && choice) {
      setChoice(null);
      void AsyncStorage.removeItem(CONFERENCE_CHOICE_KEY).catch(() => {});
    }
  }, [liveSignedIn, choice]);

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

  const { entry, tree } = entryState({ liveSignedIn: liveSignedIn === true, choice });

  const value = useMemo(
    () => ({ conference: tree, entry, hideDemo, pick, switchConference }),
    [tree, entry, hideDemo, pick, switchConference],
  );

  if (!loaded || liveSignedIn === undefined) return null;

  // Set before the children render, so their first Firebase call already goes
  // to the right project. Idempotent, so a re-render is harmless.
  setActiveConference(tree);

  // Keyed by the project, not by the choice: picking KGC 2027 from the entry
  // keeps the tree that signed in, and moving to or from the demo remounts it.
  return (
    <ConferenceContext value={value}>
      <Fragment key={tree}>{children}</Fragment>
    </ConferenceContext>
  );
}
