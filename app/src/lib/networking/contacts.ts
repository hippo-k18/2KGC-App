import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  FieldPath,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { getRandomBytes } from 'expo-crypto';

import {
  COLLECTIONS,
  CONTACT_NOTE_MAX,
  EVENT_ID,
  SUBCOLLECTIONS,
  connectStep,
  connectTokenFromBytes,
  connectionId,
  connectionUsers,
  contactCardFrom,
  isConnectToken,
  type ConnectCodeDoc,
  type ConnectionDoc,
  type ContactCard,
} from '@kgc/shared';

import { SITE_ORIGIN } from '@/config/event';
import { useAuth } from '@/lib/auth/auth-provider';
import { isDemoConference } from '@/lib/conference/conference';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';
import { useCollection } from '@/lib/data/use-collection';
import { useDocument } from '@/lib/data/use-document';
import { notePoints } from './points-hook';

/**
 * Contact exchange (T563): the connect QR, requests, My Contacts and the
 * private note. The rules in `firestore.rules` ("Contact exchange") are the
 * boundary; this file only builds the writes they accept.
 */

/** One row of My Contacts. */
export interface Connection {
  id: string;
  /** The other person. */
  otherUid: string;
  status: ConnectionDoc['status'];
  /** I sent the request. */
  outgoing: boolean;
  /** Their card: present once they have shared it (always when they asked me). */
  card: ContactCard | null;
  createdAtMs: number;
  acceptedAtMs: number;
}

const millis = (t: unknown): number => {
  const v = t as { toMillis?: () => number } | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : 0;
};

/** The connect QR's token, made the first time it is needed. */
export function useMyConnectCode() {
  const { user, isDemo } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user) return;
    if (isDemo) {
      setError('The shared demo login cannot swap contacts.');
      return;
    }
    let live = true;
    (async () => {
      setError(null);
      try {
        const mine = await getDocs(
          query(collection(getDb(), COLLECTIONS.connectCodes), where('uid', '==', user.uid), limit(1)),
        );
        let next = mine.docs[0]?.id;
        if (!next) next = await createCode(user.uid);
        if (live) setToken(next);
      } catch (e) {
        console.warn('[contacts] connect code failed:', (e as Error).message);
        if (live) setError('Could not load your code. Check your connection and try again.');
      }
    })();
    return () => {
      live = false;
    };
  }, [user, isDemo, attempt]);

  /** Retire the current code and make a new one, for somebody whose code was passed around. */
  const reset = useCallback(async () => {
    if (!user || !token) return;
    setBusy(true);
    try {
      const fresh = await createCode(user.uid);
      await deleteDoc(doc(getDb(), COLLECTIONS.connectCodes, token));
      setToken(fresh);
    } catch {
      setError('Could not make a new code. Try again.');
    } finally {
      setBusy(false);
    }
  }, [user, token]);

  return { token, error, busy, reset, retry: () => setAttempt((n) => n + 1) };
}

async function createCode(uid: string): Promise<string> {
  // 24 bytes from the platform's secure random source. Never derived from the
  // badge's `qrSecret`, which this code must not be able to stand in for.
  const token = connectTokenFromBytes(getRandomBytes(24));
  const data: Omit<ConnectCodeDoc, 'createdAt'> & { createdAt: unknown } = {
    uid,
    eventId: EVENT_ID,
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(getDb(), COLLECTIONS.connectCodes, token), data);
  return token;
}

/** Everybody I have connected with or asked, and everybody who asked me. */
export function useConnections() {
  const { user } = useAuth();
  const me = user?.uid ?? '';
  const result = useCollection<Connection>(
    () =>
      me
        ? query(collection(getDb(), COLLECTIONS.connections), where('users', 'array-contains', me))
        : null,
    [me],
    (id, d: ConnectionDoc) => {
      const otherUid = (d.users ?? []).find((u) => u !== me) ?? '';
      return {
        id,
        otherUid,
        status: d.status,
        outgoing: d.requestedBy === me,
        card: d.cards?.[otherUid] ?? null,
        createdAtMs: millis(d.createdAt),
        acceptedAtMs: millis(d.acceptedAt),
      };
    },
    (a, b) => (b.acceptedAtMs || b.createdAtMs) - (a.acceptedAtMs || a.createdAtMs),
  );
  const rows = useMemo(() => result.data ?? [], [result.data]);
  return {
    ...result,
    contacts: rows.filter((r) => r.status === 'accepted'),
    incoming: rows.filter((r) => r.status === 'pending' && !r.outgoing),
    outgoing: rows.filter((r) => r.status === 'pending' && r.outgoing),
  };
}

export type ConnectOutcome =
  | { kind: 'sent' }
  | { kind: 'connected'; name: string }
  | { kind: 'already-sent' }
  | { kind: 'already-connected'; name: string }
  | { kind: 'self' }
  | { kind: 'error'; message: string };

/** The signed-in person's own card, from their profile and their sign-in address. */
export function myCard(profile: { name?: string; company?: string; title?: string } | null | undefined): ContactCard | null {
  const email = getFirebaseAuth().currentUser?.email;
  if (!email) return null;
  return contactCardFrom({ name: profile?.name, email, company: profile?.company, title: profile?.title });
}

/**
 * What a scanned connect code does: send a request, or accept theirs if they
 * already asked. One transaction, so two people scanning each other at the same
 * moment end up connected rather than with two requests.
 */
export async function connectWithToken(
  token: string,
  profile: { name?: string; company?: string; title?: string } | null | undefined,
): Promise<ConnectOutcome> {
  const me = getFirebaseAuth().currentUser?.uid;
  const card = myCard(profile);
  if (!me || !card) return { kind: 'error', message: 'Sign in again, then scan.' };
  if (!isConnectToken(token)) return { kind: 'error', message: 'That code is not a KGC contact code.' };

  try {
    const code = await getDoc(doc(getDb(), COLLECTIONS.connectCodes, token));
    if (!code.exists()) {
      return { kind: 'error', message: 'That code has been replaced. Ask them to show it again.' };
    }
    const them = (code.data() as ConnectCodeDoc).uid;
    if (them === me) return { kind: 'self' };

    const ref = doc(getDb(), COLLECTIONS.connections, connectionId(me, them));
    return await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists() ? (snap.data() as ConnectionDoc) : null;
      const step = connectStep(me, them, existing);
      const theirName = existing?.cards?.[them]?.name ?? '';
      switch (step) {
        case 'self':
          return { kind: 'self' } as const;
        case 'already-sent':
          return { kind: 'already-sent' } as const;
        case 'already-connected':
          return { kind: 'already-connected', name: theirName } as const;
        case 'accept':
          tx.update(ref, new FieldPath('cards', me), card, 'status', 'accepted', 'acceptedAt', serverTimestamp());
          return { kind: 'connected', name: theirName } as const;
        case 'create':
          tx.set(ref, {
            eventId: EVENT_ID,
            users: connectionUsers(me, them),
            requestedBy: me,
            viaCode: token,
            status: 'pending',
            cards: { [me]: card },
            createdAt: serverTimestamp(),
          });
          return { kind: 'sent' } as const;
      }
    }).then((outcome) => {
      if (outcome.kind === 'connected') notePoints('connection');
      return outcome;
    });
  } catch (e) {
    const code = (e as { code?: string }).code;
    console.warn('[contacts] connect failed:', (e as Error).message);
    if (code === 'permission-denied') {
      return { kind: 'error', message: 'You cannot connect with this person.' };
    }
    return { kind: 'error', message: 'Could not connect. Check your connection and try again.' };
  }
}

/** Accept a request from the contacts list. */
export async function acceptConnection(
  id: string,
  profile: { name?: string; company?: string; title?: string } | null | undefined,
): Promise<boolean> {
  const me = getFirebaseAuth().currentUser?.uid;
  const card = myCard(profile);
  if (!me || !card) return false;
  try {
    await runTransaction(getDb(), async (tx) => {
      const ref = doc(getDb(), COLLECTIONS.connections, id);
      const snap = await tx.get(ref);
      const d = snap.data() as ConnectionDoc | undefined;
      if (!d || d.status !== 'pending' || d.requestedBy === me) throw new Error('Nothing to accept.');
      tx.update(ref, new FieldPath('cards', me), card, 'status', 'accepted', 'acceptedAt', serverTimestamp());
    });
    notePoints('connection');
    return true;
  } catch (e) {
    console.warn('[contacts] accept failed:', (e as Error).message);
    return false;
  }
}

/** Decline a request, cancel mine, or remove a contact: the document goes for both people. */
export async function removeConnection(id: string): Promise<boolean> {
  const me = getFirebaseAuth().currentUser?.uid;
  try {
    if (me) await deleteDoc(doc(getDb(), COLLECTIONS.connections, id, SUBCOLLECTIONS.notes, me)).catch(() => {});
    await deleteDoc(doc(getDb(), COLLECTIONS.connections, id));
    return true;
  } catch (e) {
    console.warn('[contacts] remove failed:', (e as Error).message);
    return false;
  }
}

/** My private note about one contact. */
export function useContactNote(connectionIdValue: string | undefined) {
  const { user } = useAuth();
  const uid = user?.uid;
  const { data, status } = useDocument<{ note: string }>(
    () =>
      uid && connectionIdValue
        ? doc(getDb(), COLLECTIONS.connections, connectionIdValue, SUBCOLLECTIONS.notes, uid)
        : null,
    [uid, connectionIdValue],
    (_id, d) => ({ note: typeof d?.note === 'string' ? d.note : '' }),
  );

  const save = useCallback(
    async (text: string): Promise<boolean> => {
      if (!uid || !connectionIdValue) return false;
      const ref = doc(getDb(), COLLECTIONS.connections, connectionIdValue, SUBCOLLECTIONS.notes, uid);
      const note = text.trim().slice(0, CONTACT_NOTE_MAX);
      try {
        // An emptied note is deleted, not stored blank (AGENTS.md gotcha 9).
        if (note) await setDoc(ref, { note, updatedAt: serverTimestamp() });
        else await deleteDoc(ref);
        return true;
      } catch (e) {
        console.warn('[contacts] note failed:', (e as Error).message);
        return false;
      }
    },
    [uid, connectionIdValue],
  );

  return { note: data?.note ?? '', loaded: status !== 'loading', save };
}

export type ExportFormat = 'csv' | 'vcard' | 'both';

export interface ExportResult {
  ok: boolean;
  message: string;
}

/** Email My Contacts to my own address (`/api/app/contacts/export`). */
export async function exportContacts(format: ExportFormat): Promise<ExportResult> {
  if (isDemoConference()) return { ok: false, message: 'Export is off in the Demo Conference.' };
  return postApp('/api/app/contacts/export', { format }, (b) =>
    b.outcome === 'sent'
      ? `Sent to ${String(b.to ?? 'your email')}.`
      : b.outcome === 'empty'
        ? 'You have no contacts to export yet.'
        : null,
  );
}

/**
 * One call to the website's app API with the ID token. Returns the server's
 * own sentence when there is one, so the screen never claims what did not
 * happen.
 */
export async function postApp(
  path: string,
  body: Record<string, unknown>,
  success: (b: Record<string, unknown>) => string | null,
): Promise<ExportResult> {
  const user = getFirebaseAuth().currentUser;
  if (!user) return { ok: false, message: 'Sign in again, then try.' };
  let res: Response;
  try {
    const token = await user.getIdToken();
    res = await fetch(`${SITE_ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: 'Could not reach the server. Nothing was sent.' };
  }
  const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const ok = res.ok ? success(b) : null;
  if (ok) return { ok: true, message: ok };
  return {
    ok: false,
    message: typeof b.message === 'string' && b.message ? b.message : 'That did not work. Try again.',
  };
}

/** For screens that clear a field: `deleteField` re-exported so they need not import Firestore. */
export { deleteField };

/**
 * Somebody's public directory entry, when they have one: the name and photo
 * for a request I sent before they shared their card. Absent for people
 * hidden from People, which is their choice and is respected.
 */
export function useDirectoryPerson(uid: string | undefined) {
  const { data } = useDocument<{ name?: string; photoURL?: string; company?: string }>(
    () => (uid ? doc(getDb(), COLLECTIONS.directory, uid) : null),
    [uid],
    (_id, d) => ({
      name: typeof d?.name === 'string' ? d.name : undefined,
      photoURL: typeof d?.photoURL === 'string' ? d.photoURL : undefined,
      company: typeof d?.company === 'string' ? d.company : undefined,
    }),
  );
  return data;
}
