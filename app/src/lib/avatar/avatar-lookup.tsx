import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';

import { DEMO_LOGOS } from '@/data/demo/logos';
import { useAuth } from '@/lib/auth/auth-provider';
import { useSpeakers, useSponsors } from '@/lib/data/directory';
import { useExhibitors } from '@/lib/data/exhibitors';

import { EMPTY_LOOKUP, headshotTable, logoTable, type AvatarLookup } from './avatar-source-core';

/**
 * The speaker headshots and company logos every `Avatar` can fall back on
 * (T496), loaded once for the whole app rather than by each row.
 *
 * The three listeners are the ones the People tab and the venue map already
 * open, and the Firestore SDK shares a listener between identical queries, so
 * this adds no reads while those screens are up. Nothing is subscribed while
 * signed out: the reads need a ticket holder, and the login screen draws no
 * avatars.
 *
 * The subscriber is a sibling of the children, not a wrapper, so signing in
 * does not remount the app underneath it.
 */
const AvatarLookupContext = createContext<AvatarLookup>(EMPTY_LOOKUP);

export function useAvatarLookup(): AvatarLookup {
  return use(AvatarLookupContext);
}

export function AvatarLookupProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [lookup, setLookup] = useState<AvatarLookup>(EMPTY_LOOKUP);
  return (
    // Signed out, nothing: the last account's logos must not outlive it.
    <AvatarLookupContext value={user ? lookup : EMPTY_LOOKUP}>
      {user ? <Subscriber key={user.uid} onChange={setLookup} /> : null}
      {children}
    </AvatarLookupContext>
  );
}

const hasDemoLogo = (id: string) => Object.prototype.hasOwnProperty.call(DEMO_LOGOS, id);

function Subscriber({ onChange }: { onChange: (lookup: AvatarLookup) => void }) {
  const { speakers } = useSpeakers();
  const { sponsors } = useSponsors();
  const { exhibitors } = useExhibitors();

  const headshots = useMemo(() => headshotTable(speakers ?? []), [speakers]);
  const logos = useMemo(
    // Sponsors first: a company that both sponsors and exhibits shows the logo
    // it gave the sponsorship team.
    () => logoTable([...(sponsors ?? []), ...(exhibitors ?? [])], hasDemoLogo),
    [sponsors, exhibitors],
  );

  useEffect(() => {
    onChange({ headshots, logos });
  }, [headshots, logos, onChange]);

  return null;
}
