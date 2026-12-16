'use server';

import { revalidatePath } from 'next/cache';
import { requireOwner } from '@/lib/auth';
import { searchAppPeople, setAppRole } from '@/lib/app-roles';
import { MIN_QUERY, normaliseQuery, parseChange, type AppPerson } from '@/lib/app-roles-core';
import { recordError } from '@/lib/errors';

/**
 * Organizer and Speaker in the mobile app (T599).
 *
 * Owners only, like the rest of this screen. The Organizer claim opens every
 * organizer branch of `firestore.rules`: reading every profile (the attendee
 * table with everybody's address), moderating, posting announcements. That is
 * as much as an owner role here, so only an owner may hand it out.
 */

export interface AppRoleSearchState {
  q?: string;
  people?: AppPerson[];
  error?: string;
}

export async function searchAppPeopleAction(_prev: AppRoleSearchState, formData: FormData): Promise<AppRoleSearchState> {
  await requireOwner();
  const typed = String(formData.get('q') ?? '');
  const q = normaliseQuery(typed);
  if (!q) return { q: typed, error: `Type at least ${MIN_QUERY} letters of a name or email.` };
  try {
    return { q: typed, people: await searchAppPeople(q) };
  } catch (err) {
    recordError('appRoles.search', err);
    return { q: typed, error: 'The search failed. Try again.' };
  }
}

export interface AppRoleState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** The roles the claim holds after the change. */
  roles?: string[];
}

export async function setAppRoleAction(_prev: AppRoleState, formData: FormData): Promise<AppRoleState> {
  const actor = await requireOwner();
  const change = parseChange(formData.get('change'));
  if (!change) return { error: 'Pick Organizer or Speaker.' };
  try {
    const res = await setAppRole({
      email: String(formData.get('email') ?? ''),
      uid: String(formData.get('uid') ?? ''),
      role: change.role,
      grant: change.grant,
      actor,
    });
    revalidatePath('/attendees/admin-settings');
    return res.ok ? { ok: true, message: res.message, roles: res.roles } : { error: res.error };
  } catch (err) {
    recordError('appRoles.set', err);
    return { error: 'The change failed. Check the list below and try again.' };
  }
}

