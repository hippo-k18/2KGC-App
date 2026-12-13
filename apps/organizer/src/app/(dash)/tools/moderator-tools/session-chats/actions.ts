'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';
import { changeMute, deleteMessage, setChatEnabled, setMessageHidden } from '@/lib/session-chat';
import type { MuteOp } from '@/lib/session-chat-core';
import { isDocId } from '@/lib/team-core';

/**
 * Session chat moderation (T555). Each action takes the whole decision from
 * the form (hide or unhide, on or off) rather than toggling, so a page that is
 * a few seconds stale cannot undo what another moderator just did.
 *
 * Also imported by the session editor and Streaming Setup for the chat
 * switch, which is what lets the Agenda role use it from the editor.
 */

function ids(formData: FormData): { sessionId: string; messageId: string } | null {
  const sessionId = String(formData.get('sessionId') ?? '');
  const messageId = String(formData.get('messageId') ?? '');
  return isDocId(sessionId) && isDocId(messageId) ? { sessionId, messageId } : null;
}

function refresh(sessionId?: string) {
  revalidatePath(ROUTES.sessionChats);
  if (sessionId) {
    revalidatePath(`${ROUTES.sessionManager}/${sessionId}`);
    revalidatePath(ROUTES.streamingSetup);
  }
}

export async function hideChatMessageAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const target = ids(formData);
  if (!target) return;
  const hidden = String(formData.get('hidden') ?? '') === 'true';
  try {
    await setMessageHidden(target.sessionId, target.messageId, hidden, actor);
  } catch (err) {
    recordError('sessionChat.hide', err);
  }
  refresh();
}

export async function deleteChatMessageAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const target = ids(formData);
  if (!target) return;
  try {
    await deleteMessage(target.sessionId, target.messageId, actor);
  } catch (err) {
    recordError('sessionChat.delete', err);
  }
  refresh();
}

export async function muteChatUserAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const uid = String(formData.get('uid') ?? '');
  const kind = String(formData.get('kind') ?? '') === 'unmute' ? 'unmute' : 'mute';
  const scope = String(formData.get('scope') ?? '') === 'all' ? 'all' : 'session';
  const sessionId = String(formData.get('sessionId') ?? '');
  if (!isDocId(uid)) return;
  if (scope === 'session' && !isDocId(sessionId)) return;
  const op: MuteOp = scope === 'all' ? { kind, scope } : { kind, scope, sessionId };
  try {
    await changeMute(uid, op, actor);
  } catch (err) {
    recordError('sessionChat.mute', err);
  }
  refresh();
}

export async function setSessionChatAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const sessionId = String(formData.get('sessionId') ?? '');
  const on = String(formData.get('on') ?? '') === 'true';
  if (!isDocId(sessionId)) return;
  try {
    await setChatEnabled(sessionId, on, actor);
  } catch (err) {
    recordError('sessionChat.enabled', err);
  }
  refresh(sessionId);
}
