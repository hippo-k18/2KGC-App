import { usePathname } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/**
 * Frame-timing probe for local preview builds only (T504). Never set in
 * `.env*` or on EAS. With EXPO_PUBLIC_SCROLL_PROBE set to a URL, it counts
 * UI-thread frames (Reanimated's frame callback) and JS frames
 * (requestAnimationFrame) and posts each second's summary to that URL.
 */
const URL = process.env.EXPO_PUBLIC_SCROLL_PROBE ?? '';
const FRAME = 1000 / 60;

interface Bucket {
  frames: number;
  dropped: number;
  max: number;
}

export function ScrollProbe() {
  if (!URL) return null;
  return <Probe />;
}

function Probe() {
  const path = usePathname();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  const js = useRef<Bucket>({ frames: 0, dropped: 0, max: 0 });
  const ui = useSharedValue({ frames: 0, dropped: 0, max: 0, start: 0 });

  const post = useCallback((uiBucket: Bucket) => {
    const body = JSON.stringify({ t: Date.now(), path: pathRef.current, ui: uiBucket, js: js.current });
    js.current = { frames: 0, dropped: 0, max: 0 };
    void fetch(URL, { method: 'POST', body }).catch(() => undefined);
  }, []);

  useFrameCallback((info) => {
    'worklet';
    const dt = info.timeSincePreviousFrame;
    if (dt == null) return;
    const b = ui.value;
    if (!b.start) b.start = info.timestamp;
    b.frames += 1;
    if (dt > FRAME * 1.5) b.dropped += Math.round(dt / FRAME) - 1;
    if (dt > b.max) b.max = dt;
    if (info.timestamp - b.start >= 1000) {
      scheduleOnRN(post, { frames: b.frames, dropped: b.dropped, max: Math.round(b.max) });
      ui.value = { frames: 0, dropped: 0, max: 0, start: info.timestamp };
    } else {
      ui.value = b;
    }
  });

  useEffect(() => {
    let last = 0;
    let raf = 0;
    const tick = (t: number) => {
      if (last) {
        const dt = t - last;
        const b = js.current;
        b.frames += 1;
        if (dt > FRAME * 1.5) b.dropped += Math.round(dt / FRAME) - 1;
        if (dt > b.max) b.max = Math.round(dt);
      }
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return null;
}
