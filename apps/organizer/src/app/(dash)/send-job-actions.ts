'use server';

import { requireAccess } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';
import { canReadSendJob } from '@/lib/messaging-access';
import { readSendJob, type SendJobView } from '@/lib/send-jobs';

/**
 * The progress of one background bulk send, for `SendProgress` to poll.
 *
 * Read-only, and only counts and the subject line: no addresses leave here.
 * Still only for someone who could have started that send: Message Sponsors
 * imports `SendProgress`, so a Sponsor manager can call this, and a speaker
 * mailing's subject and count are not theirs to read (T525).
 */
export async function readSendJobAction(campaignId: string): Promise<SendJobView | null> {
  const access = await requireAccess();
  if (!/^[a-z]+_[0-9a-f]{32}$/.test(campaignId)) return null;
  try {
    const job = await readSendJob(db(), campaignId);
    return job && canReadSendJob(access.roles, job) ? job : null;
  } catch (err) {
    recordError('sendJob.read', err);
    return null;
  }
}
