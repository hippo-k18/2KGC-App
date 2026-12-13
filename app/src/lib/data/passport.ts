import { useEffect, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, query, where } from 'firebase/firestore';

import { COLLECTIONS, type StampSource } from '@kgc/shared';

import { useAuth } from '@/lib/auth/auth-provider';
import { isDemoConference, scopedKey } from '@/lib/conference/conference';
import { useCollection } from '@/lib/data/use-collection';
import { getDb } from '@/lib/firebase/client';
import { forgetLocalSets, useLocalSet } from '@/lib/local-set';
import { passportProgress, type PassportBooth } from '@/lib/data/passport-core';
import { postApp } from '@/lib/networking/contacts';
import { notePoints } from '@/lib/networking/points-hook';

/**
 * The booth passport.
 *
 * Since T566 a stamp lives on the server, at `passportStamps/{uid}_{boothId}`,
 * and only the website writes one: the attendee scans the booth's printed QR
 * (or types its code) and `/api/app/passport/stamp` checks the code. That is
 * what lets the dashboard run the Passport Contest draw and count booth
 * traffic for the sponsor's report.
 *
 * Stamps this phone kept before (AsyncStorage, T531 keys below) are sent once
 * to `/api/app/passport/migrate` and come back as `device` stamps: shown as
 * "visited, scan to stamp", never counted. The local key is cleared once the
 * server has them.
 *
 * The Demo Conference keeps the old phone-only tap to stamp: its account is
 * read-only and its booths have no printed codes.
 */
export const PASSPORT_KEY = 'kgc.booth-passport';
export const passportKey = (uid: string | null | undefined) => `${PASSPORT_KEY}.${uid ?? 'signed-out'}`;

interface StampRow {
  boothId: string;
  source: StampSource;
}

/** One carry-over attempt per account per app run. */
const migrated = new Set<string>();

async function carryOver(uid: string): Promise<void> {
  if (migrated.has(uid)) return;
  migrated.add(uid);
  const key = scopedKey(passportKey(uid));
  try {
    const raw = await AsyncStorage.getItem(key);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    const ids = Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
    if (!ids.length) return;
    const result = await postApp('/api/app/passport/migrate', { boothIds: ids }, () => 'ok');
    if (result.ok) {
      await AsyncStorage.removeItem(key);
      forgetLocalSets((k) => k === key);
    }
    else migrated.delete(uid);
  } catch {
    migrated.delete(uid);
  }
}

/** The stamp set, shared by every screen that shows it. */
export function usePassport() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const demo = isDemoConference();
  const local = useLocalSet(passportKey(uid));

  const { data } = useCollection<StampRow>(
    () => (uid && !demo ? query(collection(getDb(), COLLECTIONS.passportStamps), where('uid', '==', uid)) : null),
    [uid, demo],
    (_id, d) => ({ boothId: String(d?.boothId ?? ''), source: d?.source === 'scan' ? 'scan' : 'device' }),
  );

  useEffect(() => {
    if (uid && !demo) void carryOver(uid);
  }, [uid, demo]);

  const { stamped, carried } = useMemo(() => {
    if (demo) return { stamped: local.values, carried: new Set<string>() };
    const scan = new Set<string>();
    const device = new Set<string>();
    for (const s of data ?? []) (s.source === 'scan' ? scan : device).add(s.boothId);
    for (const id of scan) device.delete(id);
    return { stamped: scan as ReadonlySet<string>, carried: device as ReadonlySet<string> };
  }, [demo, local.values, data]);

  return {
    stamped,
    isStamped: (id: string) => stamped.has(id),
    /** Kept on the phone before booth codes: visited, not yet a stamp. */
    isCarried: (id: string) => carried.has(id),
    /** Stamps come from scanning the booth's code. False only in the Demo Conference. */
    byScan: !demo,
    /** Demo Conference only: the phone-only tap, with undo. */
    stamp: (id: string, on = true) => local.toggle(id, on),
  };
}

/** Progress over a given list of booths. */
export function usePassportProgress(booths: readonly PassportBooth[]) {
  const { stamped } = usePassport();
  return useMemo(() => passportProgress(booths, stamped), [booths, stamped]);
}

export type StampOutcome =
  | { ok: true; outcome: 'stamped' | 'already'; boothId: string; boothName: string }
  | { ok: false; message: string };

/** Send a scanned or typed booth code to the website. */
export async function stampWithCode(code: string): Promise<StampOutcome> {
  let body: Record<string, unknown> = {};
  const result = await postApp('/api/app/passport/stamp', { code }, (b) => {
    body = b;
    return 'ok';
  });
  if (!result.ok) return { ok: false, message: result.message };
  const outcome = body.outcome === 'already' ? 'already' : 'stamped';
  if (outcome === 'stamped') notePoints('passport-stamp');
  return { ok: true, outcome, boothId: String(body.boothId ?? ''), boothName: String(body.boothName ?? 'the booth') };
}
