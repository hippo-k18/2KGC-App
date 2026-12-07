import type { ConferenceId } from '@/lib/conference/conference-core';

/**
 * "My profile" (T522): the person's own profile, kept on this device and used
 * to fill their profile in whichever conference they join, so it is typed once.
 *
 * Pure. The one thing that may cross from one conference's project to the
 * other is what is in here, and what is in here is only what the person typed
 * about themselves: never a uid, an email, a role, a claim, a ticket, or a
 * photo URL (a photo lives in one project's bucket, and the other project's
 * rules refuse it).
 */

export const MY_PROFILE_KEY = 'kgc.myProfile.v1';
/** Conferences whose account has not yet received the latest My profile. */
export const MY_PROFILE_PENDING_KEY = 'kgc.myProfile.pending.v1';

/** The fields that may be written into a conference profile. Nothing else. */
export const MY_PROFILE_FIELDS = ['name', 'title', 'company', 'bio', 'interests', 'linkedin', 'x'] as const;

export interface MyProfile {
  name: string;
  title: string;
  company: string;
  bio: string;
  interests: string[];
  linkedin: string;
  x: string;
  /** Display only, on the picker. Never written to a conference. */
  photoURL?: string;
  updatedAt: number;
}

/** What `saveProfile` takes. Exactly the typed fields. */
export interface MyProfileEdits {
  name: string;
  title: string;
  company: string;
  bio: string;
  interests: string[];
  linkedin: string;
  x: string;
}

const LIMIT = 120;
const BIO_LIMIT = 1000;
const text = (v: unknown, max = LIMIT) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A stored or typed value, cleaned and cut to the fields above. Null when there is no name. */
export function parseMyProfile(raw: unknown): MyProfile | null {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const name = text(o.name);
  if (!name) return null;
  const photo = typeof o.photoURL === 'string' && /^https:\/\/\S+$/.test(o.photoURL) ? o.photoURL : undefined;
  return {
    name,
    title: text(o.title),
    company: text(o.company),
    bio: text(o.bio, BIO_LIMIT),
    interests: Array.isArray(o.interests)
      ? o.interests.filter((i): i is string => typeof i === 'string').slice(0, 20)
      : [],
    linkedin: text(o.linkedin, 300),
    x: text(o.x, 300),
    ...(photo ? { photoURL: photo } : {}),
    updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : 0,
  };
}

/** The edits a conference account receives from My profile: the typed fields, nothing more. */
export function editsFromMyProfile(p: MyProfile): MyProfileEdits {
  return {
    name: p.name,
    title: p.title,
    company: p.company,
    bio: p.bio,
    interests: [...p.interests],
    linkedin: p.linkedin,
    x: p.x,
  };
}

/** LinkedIn and X as a person types them, from what a conference profile stores. */
export interface StoredProfileLike {
  name?: unknown;
  title?: unknown;
  company?: unknown;
  bio?: unknown;
  interests?: unknown;
  social?: { linkedin?: unknown; x?: unknown } | null;
  photoURL?: unknown;
}

/** My profile from what was just saved in a conference. */
export function myProfileFrom(
  edits: Partial<MyProfileEdits>,
  stored: StoredProfileLike | null,
  now: number,
): MyProfile | null {
  return parseMyProfile({
    name: edits.name ?? stored?.name,
    title: edits.title ?? stored?.title,
    company: edits.company ?? stored?.company,
    bio: edits.bio ?? stored?.bio,
    interests: edits.interests ?? stored?.interests,
    linkedin: edits.linkedin ?? stored?.social?.linkedin,
    x: edits.x ?? stored?.social?.x,
    photoURL: stored?.photoURL,
    updatedAt: now,
  });
}

export function parsePending(raw: unknown): ConferenceId[] {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return Array.isArray(v)
    ? [...new Set(v.filter((x): x is ConferenceId => x === 'kgc-2027' || x === 'demo'))]
    : [];
}

/**
 * After My profile changed: every conference that did not get it now waits for
 * it. `delivered` are the accounts it was written to just now.
 */
export function pendingAfterChange(
  all: readonly ConferenceId[],
  delivered: readonly ConferenceId[],
): ConferenceId[] {
  return all.filter((c) => !delivered.includes(c));
}

/**
 * On sign-in to a conference: write My profile there when it is waiting for
 * it, or when that account has never been set up (so the second conference
 * never asks again).
 */
export function shouldApplyOnSignIn(
  conference: ConferenceId,
  my: MyProfile | null,
  pending: readonly ConferenceId[],
  profile: { onboarded?: unknown } | null,
): boolean {
  if (!my || !profile) return false;
  return pending.includes(conference) || profile.onboarded !== true;
}

/** Initials for the picker avatar. */
export function initialsOf(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/*
 * My profile belongs to one KGC account (T524 finding 1). It is stored with
 * the uid it was saved under and read back only for that same uid, and Sign
 * out removes it, so it can never be written into somebody else's account.
 */

/** The stored form: the profile and the KGC account it belongs to. */
export function serializeMyProfile(p: MyProfile, ownerUid: string): string {
  return JSON.stringify({ ...p, ownerUid });
}

/** My profile from storage, only when it was saved under this signed-in KGC account. */
export function storedMyProfileFor(raw: unknown, uid: string | null | undefined): MyProfile | null {
  if (!uid) return null;
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object' || (v as { ownerUid?: unknown }).ownerUid !== uid) return null;
  return parseMyProfile(v);
}
