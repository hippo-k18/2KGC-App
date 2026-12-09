'use server';

import { runBulkMessage, type MessageState } from '@/lib/bulk-message';

/**
 * The only action Message Sponsors imports (T525). It sends to sponsors and
 * nothing else, whatever audience the form claims, and `runBulkMessage` still
 * checks that the person can open Message Sponsors.
 */
export async function sendSponsorMessageAction(_prev: MessageState, formData: FormData): Promise<MessageState> {
  return runBulkMessage(formData, 'sponsors');
}
