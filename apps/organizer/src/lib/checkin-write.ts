import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, SUBCOLLECTIONS, type CheckInDoc } from '@kgc/shared';
import { DEFAULT_LIST_ID } from './checkin';
import { isDayListId } from './checkin-core';
import { recordError } from './errors';
import { db } from './firestore';

/**
 * The one check-in write, shared by the staffed scanner, the desk's "Check in"
 * button and the kiosk (T535). It was three copies of the same `create()`
 * inside `check-in/actions.ts`; the kiosk would have made a fourth, and a
 * fourth copy is how one of them comes to `set()` and lose the duplicate check.
 */

/**
 * Firestore's `ALREADY_EXISTS`. gRPC status 6.
 *
 * This is load-bearing, not defensive coding. `checkInLists/{listId}/checkIns`
 * is keyed by `registrationId` precisely so that the second scan of a badge is
 * a `create` that fails — **the failure is the duplicate check**. There is no
 * read-then-write, so there is no window between the read and the write for two
 * stations to both decide the person is not yet checked in. Turning this into a
 * `set({ merge: true })` would silently overwrite the first check-in's
 * timestamp and station and destroy the only evidence of the double scan.
 */
export function isAlreadyExists(err: unknown): boolean {
  const e = err as { code?: number | string; message?: string };
  return e?.code === 6 || String(e?.message ?? '').includes('ALREADY_EXISTS');
}

/**
 * A check-in on a Day list also counts as arriving at the Main Door.
 *
 * The door list is what the attendee app's badge, the war room and the
 * checked-in export read. Day lists exist so that day two starts from zero,
 * not to hide people from those (T259 #12). `create()` again, so the first
 * day's arrival keeps its time, and `mirroredFrom` lets an undo on the day
 * list take back only what it added.
 */
export async function mirrorToDoor(listId: string, doc: Record<string, unknown>): Promise<void> {
  if (!isDayListId(listId) || listId === DEFAULT_LIST_ID) return;
  try {
    await db()
      .collection(COLLECTIONS.checkInLists)
      .doc(DEFAULT_LIST_ID)
      .collection(SUBCOLLECTIONS.checkIns)
      .doc(String(doc.registrationId))
      .create({ ...doc, mirroredFrom: listId });
  } catch (err) {
    if (!isAlreadyExists(err)) recordError('checkin.mirror', err);
  }
}

export interface WriteCheckInInput {
  listId: string;
  registrationId: string;
  stationId: string;
  /** The organizer whose session made the write. */
  actor: string;
  /** How a kiosk found the person. Absent at a staffed desk. */
  kiosk?: 'scan' | 'search';
}

/**
 * `create()` the check-in, then mirror a Day list's to the door. `created`
 * false means the person was already on the list, and `existing` is the
 * first check-in, read only in that case.
 */
export async function writeCheckIn(
  input: WriteCheckInInput,
): Promise<{ created: boolean; existing?: CheckInDoc; path: string }> {
  const ref = db()
    .collection(COLLECTIONS.checkInLists)
    .doc(input.listId)
    .collection(SUBCOLLECTIONS.checkIns)
    .doc(input.registrationId);
  const path = `${COLLECTIONS.checkInLists}/${input.listId}/${SUBCOLLECTIONS.checkIns}/${input.registrationId}`;
  const checkIn = {
    registrationId: input.registrationId,
    checkedInAt: FieldValue.serverTimestamp(),
    stationId: input.stationId,
    // The allowlisted organizer email stands in for a uid until console
    // SSO lands and there is a real Firebase Auth subject to record —
    // the same stand-in `announcement.create` makes.
    operatorUid: input.actor,
    ...(input.kiosk ? { kiosk: input.kiosk } : {}),
  };
  try {
    await ref.create(checkIn);
  } catch (err) {
    if (!isAlreadyExists(err)) throw err;
    return { created: false, existing: (await ref.get()).data() as CheckInDoc | undefined, path };
  }
  await mirrorToDoor(input.listId, checkIn);
  return { created: true, path };
}
