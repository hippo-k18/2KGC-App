'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * Keeps a server-rendered page current by asking for it again every few
 * seconds (T555). The dashboard has no Firebase client, so this is how the
 * chat on Session Chats follows what attendees post: `router.refresh()`
 * re-renders the page on the server and React merges it in, keeping what is
 * typed into an open confirmation.
 *
 * Paused while the tab is in the background, and while a confirmation is
 * open, so a row does not move under the moderator's pointer.
 */
export function LiveRefresh({ intervalMs = 3000 }: { intervalMs?: number }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return;
      // An open <details> confirmation (Delete) holds the moderator's attention.
      if (document.querySelector('[data-live-list] details[open]')) return;
      if (paused) return;
      router.refresh();
    };
    const timer = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(timer);
  }, [router, intervalMs, paused]);

  return (
    <span style={{ alignItems: 'center', display: 'inline-flex', fontSize: 12, gap: 8 }}>
      <span
        aria-hidden="true"
        style={{
          background: paused ? 'var(--faint)' : 'var(--success, #2e9d5b)',
          borderRadius: '50%',
          display: 'inline-block',
          height: 8,
          width: 8,
        }}
      />
      <span className="muted">{paused ? 'Paused' : 'Live'}</span>
      <button
        type="button"
        className="linkish"
        onClick={() => setPaused((p) => !p)}
        style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12, padding: 0 }}
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
    </span>
  );
}
