'use server';

import { revalidatePath } from 'next/cache';
import type { TeamRole } from '@kgc/shared';
import { writeAppAccessProjection } from '@/lib/app-access';
import { isAllowed, requireOrganizer, requireOwner } from '@/lib/auth';
import { SETTINGS_KEYS, saveSettings } from '@/lib/settings';
import { inviteMember, removeMember, resendInvitation, setMemberRoles } from '@/lib/team';
import { memberIdFor, parseRoles, parseScopeKeys } from '@/lib/team-core';
import {
  inviteBlogPerson,
  removeBlogPerson,
  resendBlogInvitation,
  setBlogRole,
  type BlogRole,
} from '@/lib/blog-access';

export interface AdminSettingsState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/**
 * Attendee admin settings, written into the `access` bag.
 *
 * Not a bag of its own: settings are grouped by feature area rather than by
 * screen, and who may administer the event, what the invitation code is, and
 * what attendees may see of each other are all one area. `saveSettings` merges,
 * so writing three keys here cannot blank the `eventCode` that Tools › Admin
 * Control › Code Access Control owns in the same document — which is exactly
 * the failure the merge exists to prevent.
 */
export async function saveAdminSettingsAction(
  _prev: AdminSettingsState,
  formData: FormData,
): Promise<AdminSettingsState> {
  const actor = await requireOrganizer();

  const staffNote = String(formData.get('staffNote') ?? '').trim();
  if (staffNote.length > 300) {
    return { error: 'Keep the check-in staff note under 300 characters.' };
  }

  const messaging = formData.get('attendeeMessagingEnabled') === 'on';

  const res = await saveSettings(
    SETTINGS_KEYS.access,
    {
      attendeeListVisible: formData.get('attendeeListVisible') === 'on',
      contactSharingEnabled: formData.get('contactSharingEnabled') === 'on',
      attendeeMessagingEnabled: messaging,
      staffNote: staffNote || null,
    },
    actor,
  );

  if (!res.ok) return { error: res.error };

  /*
   * Only the messaging switch reaches a phone, and it reaches it through the
   * projection rather than through this document — so the save is not finished
   * until the projection is rewritten. The other two are still recorded and
   * nothing more, which is what the sentence below has to keep saying.
   */
  const projected = await writeAppAccessProjection();

  revalidatePath('/attendees/admin-settings');
  if (!projected.ok) {
    return { ok: true, message: 'Saved. The app has not picked up the messaging switch yet. Save again in a moment.' };
  }
  return {
    ok: true,
    message: messaging
      ? 'Saved. Attendees can message each other.'
      : 'Saved. Messaging is off: nobody can start a conversation or send a message, and what people have already said stays readable.',
  };
}

// ---------------------------------------------------------------------------
// The team
// ---------------------------------------------------------------------------

export interface TeamState {
  ok?: boolean;
  message?: string;
  error?: string;
  /**
   * What was typed, handed back so a refusal does not empty the form.
   *
   * An invitation is three fields and a set of tick boxes, and the commonest
   * refusal — no role chosen — is the one the organizer can fix in a second if
   * the address and the name are still there. React resets a form once its
   * action has run, so keeping them is not the default; they have to make the
   * round trip.
   */
  typed?: { email: string; name: string; roles: TeamRole[]; cfpScopes?: string[] };
  /**
   * Bumped on every submit. It is the form's `key`, so the fields remount and
   * take the values above — including after a success, where `typed` is absent
   * and the boxes come back empty, which is what an owner wants next.
   */
  attempt?: number;
}

const PATH = '/attendees/admin-settings';

/**
 * Every role is on offer, owner included, since 2026-09-26 at the owner's
 * request. An owner added here can do everything, this screen too, and can
 * remove other owners added here. What keeps a way back in is the address in
 * `CONSOLE_ALLOWLIST`, which this screen cannot touch, and the rule below that
 * nobody can remove themselves or take away their own owner role.
 */
const grantable = (formData: FormData) => parseRoles(formData.getAll('roles'));
/** The tracks ticked under "Track owner" (T444, T446): scope keys, checked in `team.ts`. */
const ownedTracks = (formData: FormData) => parseScopeKeys(formData.getAll('cfpScopes'));

/** True when the row being changed is the person pressing the button. */
const isSelf = (actor: string, memberId: string) => memberIdFor(actor) === memberId;

export async function inviteMemberAction(_prev: TeamState, formData: FormData): Promise<TeamState> {
  const actor = await requireOwner();
  const attempt = (_prev.attempt ?? 0) + 1;
  const name = String(formData.get('name') ?? '');
  const roles = grantable(formData);
  const cfpScopes = ownedTracks(formData);
  // Echoed back exactly as typed, not folded to lower case like the one below.
  const typed = { email: String(formData.get('email') ?? ''), name, roles, cfpScopes };

  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  if (isAllowed(email)) return { error: `${email} is already an owner.`, typed, attempt };

  const res = await inviteMember({ email, name, roles, cfpScopes, actor });
  revalidatePath(PATH);
  return res.ok
    ? { ok: true, message: res.message, attempt }
    : { error: res.error, typed, attempt };
}

export async function setRolesAction(_prev: TeamState, formData: FormData): Promise<TeamState> {
  const actor = await requireOwner();
  const memberId = String(formData.get('memberId') ?? '');
  const roles = grantable(formData);
  if (isSelf(actor, memberId) && !roles.includes('owner')) {
    return { error: 'You cannot take away your own owner role. Ask another owner.' };
  }
  const res = await setMemberRoles({ memberId, roles, cfpScopes: ownedTracks(formData), actor });
  revalidatePath(PATH);
  return res.ok ? { ok: true, message: res.message } : { error: res.error };
}

export async function resendInviteAction(_prev: TeamState, formData: FormData): Promise<TeamState> {
  const actor = await requireOwner();
  const res = await resendInvitation({ memberId: String(formData.get('memberId') ?? ''), actor });
  return res.ok ? { ok: true, message: res.message } : { error: res.error };
}

export async function removeMemberAction(_prev: TeamState, formData: FormData): Promise<TeamState> {
  const actor = await requireOwner();
  const memberId = String(formData.get('memberId') ?? '');
  if (isSelf(actor, memberId)) return { error: 'You cannot remove yourself. Ask another owner.' };
  const res = await removeMember({ memberId, actor });
  revalidatePath(PATH);
  return res.ok ? { ok: true, message: res.message } : { error: res.error };
}

// ---------------------------------------------------------------------------
// The blog
// ---------------------------------------------------------------------------

export interface BlogState {
  ok?: boolean;
  message?: string;
  error?: string;
  typed?: { email: string; name: string; role: BlogRole };
  attempt?: number;
}

export async function inviteBlogAction(prev: BlogState, formData: FormData): Promise<BlogState> {
  const actor = await requireOwner();
  const attempt = (prev.attempt ?? 0) + 1;
  const typed = {
    email: String(formData.get('email') ?? ''),
    name: String(formData.get('name') ?? ''),
    role: (formData.get('role') === 'editor' ? 'editor' : 'writer') as BlogRole,
  };
  const res = await inviteBlogPerson({ ...typed, actor });
  revalidatePath(PATH);
  return res.ok ? { ok: true, message: res.message, attempt } : { error: res.error, typed, attempt };
}

export async function blogRowAction(_prev: BlogState, formData: FormData): Promise<BlogState> {
  const actor = await requireOwner();
  const email = String(formData.get('email') ?? '');
  const intent = String(formData.get('intent') ?? '');
  const res =
    intent === 'remove'
      ? await removeBlogPerson({ email, actor })
      : intent === 'resend'
        ? await resendBlogInvitation({ email, actor })
        : await setBlogRole({ email, role: intent === 'make-editor' ? 'editor' : 'writer', actor });
  revalidatePath(PATH);
  return res.ok ? { ok: true, message: res.message } : { error: res.error };
}
