'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isFeedbackStatus } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { APP_FEEDBACK_PATH, isFeedbackId, listHref, parseFeedbackFilter, parsePage } from '@/lib/app-feedback-core';
import { setFeedbackStatus } from '@/lib/app-feedback';

/**
 * Tools › Moderator Tools › App Feedback (T481): Mark done and Reopen. The
 * form carries the tab and page it was on, so the organizer lands back where
 * they were; a failed write says so in the address.
 */
export async function setFeedbackStatusAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = formData.get('id');
  const status = formData.get('status');
  const back = listHref(
    parseFeedbackFilter(String(formData.get('filter') ?? '') || undefined),
    parsePage(String(formData.get('page') ?? '')),
  );
  if (!isFeedbackId(id) || !isFeedbackStatus(status)) redirect(back);

  const ok = await setFeedbackStatus(id, status, actor);
  revalidatePath(APP_FEEDBACK_PATH);
  revalidatePath('/', 'layout');
  redirect(ok ? back : `${back}${back.includes('?') ? '&' : '?'}error=status`);
}
