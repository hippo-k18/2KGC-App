import { AppState } from 'react-native';

import { normaliseEventBatch, type SponsorEventInput } from '@kgc/shared';

import { isDemoConference } from '@/lib/conference/conference';
import { getFirebaseAuth } from '@/lib/firebase/client';
import { postApp } from '@/lib/networking/contacts';

/**
 * Banner impressions, banner taps, sponsor profile views and document opens
 * (T566), queued on the phone and sent to `/api/app/sponsor-events` in one
 * small batch about every 30 seconds, and when the app goes to the
 * background. The website caps each kind per person per day and the dashboard
 * rolls the counts up into the sponsor's report.
 *
 * Nothing is sent from the Demo Conference (its account is read-only) or when
 * signed out. A batch that fails is kept for the next try, up to a bound, so a
 * dead connection on the show floor loses nothing that matters and cannot grow
 * without limit.
 */

const FLUSH_MS = 30_000;
const MAX_PENDING = 200;

let pending: SponsorEventInput[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;
let watching = false;
/** Whose views are queued. A different person signing in drops the queue. */
let owner: string | null = null;

export function logSponsorEvent(line: Omit<SponsorEventInput, 'count'> & { count?: number }): void {
  if (isDemoConference()) return;
  const uid = getFirebaseAuth().currentUser?.uid;
  if (!uid) return;
  if (owner !== uid) {
    pending = [];
    owner = uid;
  }
  pending.push({ ...line, count: line.count ?? 1 });
  if (pending.length > MAX_PENDING) pending = normaliseEventBatch(pending);
  watchAppState();
  if (!timer) timer = setTimeout(() => void flushSponsorEvents(), FLUSH_MS);
}

export async function flushSponsorEvents(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (sending || !pending.length) return;
  // Never send one person's views under the next person's sign-in.
  if (getFirebaseAuth().currentUser?.uid !== owner) {
    pending = [];
    return;
  }
  const batch = normaliseEventBatch(pending);
  pending = [];
  if (!batch.length) return;
  sending = true;
  try {
    const result = await postApp('/api/app/sponsor-events', { events: batch }, () => 'ok');
    // Refused for good (signed out, demo): drop. Anything else: try again later.
    if (!result.ok && getFirebaseAuth().currentUser && !isDemoConference()) {
      pending = normaliseEventBatch([...batch, ...pending]);
      if (!timer) timer = setTimeout(() => void flushSponsorEvents(), FLUSH_MS * 2);
    }
  } finally {
    sending = false;
  }
}

function watchAppState() {
  if (watching) return;
  watching = true;
  AppState.addEventListener('change', (s) => {
    if (s === 'background' || s === 'inactive') void flushSponsorEvents();
  });
}
