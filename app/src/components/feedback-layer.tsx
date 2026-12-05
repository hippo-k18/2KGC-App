import { usePathname } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Dimensions, Linking, View, type GestureResponderEvent } from 'react-native';
import { captureRef, captureScreen } from 'react-native-view-shot';

import { FeedbackEditor, type Shot } from '@/components/feedback-editor';
import { useAuth } from '@/lib/auth/auth-provider';
import {
  FINGERS,
  HOLD_MS,
  IDLE,
  cancelGesture,
  holdComplete,
  stepGesture,
  type GestureState,
  type TouchPoint,
} from '@/lib/feedback/gesture-core';
import {
  FeedbackCapped,
  FeedbackImageFailed,
  FeedbackOffline,
  FeedbackTooLarge,
  isDemoAccount,
  sendFeedback,
  type FeedbackSend,
} from '@/lib/feedback/send';
import { loadFeedbackName, saveFeedbackName } from '@/lib/feedback/sender-name';

/**
 * In-app feedback (T481): tap three fingers on any screen, or hold them for
 * a moment, and the app takes a screenshot and opens the editor. Build 5
 * knew only the hold, so the tap people actually tried did nothing (T509).
 * Me > Send feedback opens the same editor (`useFeedback`), for anyone the
 * gesture does not suit.
 *
 * The layer listens: `onTouchStart` and friends bubble to every ancestor
 * whoever handles the touch, so this sees every finger, and a scroll view, a
 * button or the swipe-back gesture underneath behaves exactly as before. It
 * takes the touch only once a third finger lands (see `claim`).
 * `gesture-core.ts` decides what counts as a tap or a hold.
 *
 * Signed-in accounts only. The shared demo login (T512) sends too, as text
 * and device facts with an optional "Your name" this phone remembers: Storage
 * refuses it a screenshot, so the editor shows the screen without the pen.
 */

/**
 * Local preview builds only (never set in `.env*` or on EAS): a link with
 * `feedbackTest=1` opens the editor, because simulators and Maestro cannot
 * put three fingers down.
 */
const TEST_LINK = process.env.EXPO_PUBLIC_FEEDBACK_TEST_LINK === '1';

const touchesOf = (e: GestureResponderEvent): TouchPoint[] =>
  e.nativeEvent.touches.map((t) => ({ id: t.identifier, x: t.pageX, y: t.pageY }));

/** Opens the feedback editor on the current screen, if signed in. */
const FeedbackContext = createContext<{ openFeedback: () => void }>({ openFeedback: () => {} });

export function useFeedback() {
  return useContext(FeedbackContext);
}

export function FeedbackLayer({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const root = useRef<View>(null);
  const gesture = useRef<GestureState>(IDLE);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const opening = useRef(false);
  const [open, setOpen] = useState<{ shot: Shot; screen: string; demo: boolean; name: string } | null>(null);
  /**
   * Where a send is: saving the comment (Cancel off, at most 30 s), uploading
   * the screenshot (Cancel stops the upload; the comment is in), or idle.
   * Every way out of a send comes back to idle, and closing the editor does
   * too, so a new editor never opens with an old spinner (gate T485).
   */
  const [phase, setPhase] = useState<'idle' | 'saving' | 'uploading'>('idle');
  const current = useRef<{ token: number; send: FeedbackSend } | null>(null);
  const tokens = useRef(0);

  // Read at the moment of the hold, not when the callback was made.
  const latest = useRef({ user, pathname, open: Boolean(open) });
  latest.current = { user, pathname, open: Boolean(open) };

  const trigger = useCallback(async () => {
    const { user: u, pathname: screen, open: isOpen } = latest.current;
    if (!u || isOpen || opening.current) return;
    opening.current = true;
    try {
      const demo = await isDemoAccount(u);
      const name = demo ? await loadFeedbackName() : '';
      const { width, height } = Dimensions.get('window');
      let uri: string;
      try {
        uri = await captureScreen({ format: 'png', result: 'tmpfile' });
      } catch {
        // Some Android builds refuse a whole-window capture; the app's own root view is the same picture.
        uri = await captureRef(root, { format: 'png', result: 'tmpfile' });
      }
      setOpen({ shot: { uri, width, height }, screen, demo, name });
    } catch (e) {
      console.warn('[feedback] capture failed:', (e as Error).message);
      Alert.alert('Feedback', "Couldn't take a screenshot. Try again.");
    } finally {
      opening.current = false;
    }
  }, []);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  /** Fired: open the editor. The fingers still down are ignored until they all lift. */
  const fire = useCallback(() => {
    clearTimer();
    gesture.current = { phase: 'spent' };
    void trigger();
  }, [trigger]);

  const onTouch = useCallback(
    (e: GestureResponderEvent) => {
      if (!latest.current.user || latest.current.open) return;
      const before = gesture.current.phase;
      const step = stepGesture(gesture.current, touchesOf(e), Date.now());
      gesture.current = step.state;
      if (step.fire) {
        // A three-finger tap: the last finger just lifted.
        fire();
        return;
      }
      if (step.state.phase === 'armed' && before !== 'armed') {
        clearTimer();
        timer.current = setTimeout(() => {
          timer.current = null;
          if (holdComplete(gesture.current, Date.now())) fire();
        }, HOLD_MS + 20);
      } else if (step.state.phase !== 'armed') {
        clearTimer();
      }
    },
    [fire],
  );

  const onCancel = useCallback((e: GestureResponderEvent) => {
    clearTimer();
    gesture.current = e.nativeEvent.touches.length === 0 ? IDLE : cancelGesture(gesture.current);
  }, []);

  useEffect(() => clearTimer, []);

  /**
   * Start fresh whenever the editor closes. The fingers that opened it lift
   * over the modal, not over this view, so the hold would otherwise stay
   * spent and the next three-finger hold would do nothing (gate T484).
   */
  useEffect(() => {
    if (open) return;
    clearTimer();
    gesture.current = IDLE;
  }, [open]);

  /**
   * Three fingers down takes the touch away from whatever is under them.
   *
   * Listening alone was not enough: on Android a hold that landed on an
   * agenda card opened the editor, and lifting the fingers then also pressed
   * the card, so Cancel left the attendee on a session they never tapped.
   * Claiming the responder in the capture phase cancels that press. One and
   * two fingers are never claimed, so taps, scrolling and pinch are untouched.
   */
  const claim = useCallback(
    (e: GestureResponderEvent) =>
      Boolean(latest.current.user) && !latest.current.open && e.nativeEvent.touches.length >= FINGERS,
    [],
  );

  useEffect(() => {
    if (!TEST_LINK) return;
    const handle = (url: string | null) => {
      if (url && url.includes('feedbackTest=1')) setTimeout(() => void trigger(), 1500);
    };
    void Linking.getInitialURL().then(handle);
    const sub = Linking.addEventListener('url', ({ url }) => handle(url));
    return () => sub.remove();
  }, [trigger]);

  const send = useCallback(
    async (png: Blob | null, comment: string, name: string) => {
      const u = latest.current.user;
      if (!open || !u || current.current) return;
      const { demo } = open;
      if (!png && !demo) {
        Alert.alert('Not sent', "Couldn't save the screenshot. Try again.");
        return;
      }
      const token = ++tokens.current;
      const mine = () => current.current?.token === token;
      setPhase('saving');
      if (demo) void saveFeedbackName(name);
      const job = sendFeedback({ user: u, png, comment, screen: open.screen, demo, senderName: name }, () => {
        if (mine()) setPhase('uploading');
      });
      current.current = { token, send: job };
      try {
        await job.done;
        if (!mine()) return;
        setOpen(null);
        Alert.alert('Feedback sent', 'Thanks. The team will read it.');
      } catch (e) {
        console.warn('[feedback] send failed:', (e as Error).message);
        if (!mine()) return;
        if (e instanceof FeedbackImageFailed) {
          // The comment is in; only the picture is missing. Nothing to resend.
          setOpen(null);
          Alert.alert('Feedback sent', "Your comment was sent, but the screenshot didn't upload.");
        } else if (e instanceof FeedbackCapped) {
          Alert.alert(
            'Not sent',
            e.reason === 'daily'
              ? demo
                ? 'The demo account has sent 60 in the last hour. Try again later.'
                : "You've sent 20 today. Try again tomorrow."
              : demo
                ? 'Wait a moment and send it again.'
                : 'Wait 30 seconds before sending more feedback.',
          );
        } else if (e instanceof FeedbackOffline) {
          // The save had no answer in time, which can also mean it is only
          // slow: the SDK may still commit it later (T487 finding 2). Say what
          // we know, and steer away from an immediate duplicate.
          Alert.alert(
            "Couldn't confirm",
            "We couldn't confirm your feedback was sent. It may still arrive, so wait a few minutes before sending it again.",
          );
        } else {
          Alert.alert(
            'Not sent',
            e instanceof FeedbackTooLarge
              ? 'The screenshot is too large to send.'
              : "Couldn't send your feedback. Check your connection and try again.",
          );
        }
      } finally {
        if (mine()) {
          current.current = null;
          setPhase('idle');
        }
      }
    },
    [open],
  );

  /** Cancel: close, or while the screenshot uploads, stop it (the comment is already in). */
  const cancel = useCallback(() => {
    if (phase === 'saving') return;
    if (phase === 'uploading') {
      current.current?.send.cancelUpload();
      return;
    }
    setOpen(null);
  }, [phase]);

  // Closing the editor, or this view going away, ends whatever send is left.
  useEffect(() => {
    if (open) return;
    current.current?.send.cancelUpload();
    current.current = null;
    setPhase('idle');
  }, [open]);
  useEffect(() => () => current.current?.send.cancelUpload(), []);

  const feedbackApi = useMemo(() => ({ openFeedback: () => void trigger() }), [trigger]);

  return (
    <View
      ref={root}
      collapsable={false}
      style={{ flex: 1 }}
      onTouchStart={onTouch}
      onTouchMove={onTouch}
      onTouchEnd={onTouch}
      onTouchCancel={onCancel}
      onStartShouldSetResponderCapture={claim}
      onMoveShouldSetResponderCapture={claim}
      onResponderTerminationRequest={() => true}>
      <FeedbackContext.Provider value={feedbackApi}>{children}</FeedbackContext.Provider>
      {open ? (
        <FeedbackEditor
          shot={open.shot}
          textOnly={open.demo}
          name={open.demo ? open.name : undefined}
          busy={phase !== 'idle'}
          canCancel={phase !== 'saving'}
          onCancel={cancel}
          onSend={send}
        />
      ) : null}
    </View>
  );
}
