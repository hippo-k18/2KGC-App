'use client';

import { useEffect, useRef } from 'react';
import { badgeReprintedAction } from './actions';

/** Prints on arrival, once, and offers the button again for a jammed label. */
export function PrintNow({ registrationId, size, auto }: { registrationId: string; size: string; auto: boolean }) {
  const done = useRef(false);
  const print = () => {
    void badgeReprintedAction(registrationId, size);
    window.print();
  };
  useEffect(() => {
    if (!auto || done.current) return;
    done.current = true;
    const t = window.setTimeout(print, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  return (
    <button type="button" className="whova-btn-main primary" onClick={print}>
      Print badge
    </button>
  );
}
