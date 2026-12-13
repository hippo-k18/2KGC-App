'use server';

import { revalidatePath } from 'next/cache';
import { COLLECTIONS } from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { issueBoothCode, issueMissingCodes, loadContestBooths, runPassportDraw } from '@/lib/passport-contest';
import { parseWinnerCount } from '@/lib/passport-contest-core';
import type { FormState } from '../../../form';

const ROUTE = '/content/exhibitor-center/passport-contest';


/** New code for one booth. The old printed card stops working. */
export async function newBoothCodeAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const boothId = String(formData.get('boothId') ?? '');
  const booth = (await loadContestBooths()).find((b) => b.id === boothId);
  if (!booth) return;
  try {
    const { code, retired } = await issueBoothCode(booth);
    await appendAudit({
      actor,
      action: retired.length > 0 ? 'boothCode.replace' : 'boothCode.create',
      targetPath: COLLECTIONS.boothCodes,
      targetId: booth.id,
      before: { codes: retired.length },
      after: { booth: booth.name, code: `${code.slice(0, 2)}…` },
    });
  } catch (err) {
    recordError('passport.newCode', err);
  }
  revalidatePath(ROUTE);
}

export async function makeMissingCodesAction(_prev: FormState, _formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  try {
    const made = await issueMissingCodes();
    if (made > 0) {
      await appendAudit({
        actor,
        action: 'boothCode.create',
        targetPath: COLLECTIONS.boothCodes,
        targetId: 'all',
        before: {},
        after: { made },
      });
    }
    revalidatePath(ROUTE);
    return {
      ok: true,
      message: made === 0 ? 'Every booth already has a code.' : `Made ${made} ${made === 1 ? 'code' : 'codes'}.`,
    };
  } catch (err) {
    recordError('passport.makeCodes', err);
    return { error: 'Could not make the codes. Try again.' };
  }
}

export interface DrawState extends FormState {
  winners?: { name: string; email?: string }[];
}

export async function drawWinnersAction(_prev: DrawState, formData: FormData): Promise<DrawState> {
  const actor = await requireOrganizer();
  const n = parseWinnerCount(formData.get('winners'));
  if (n === null) return { error: 'Enter how many winners to draw, 1 or more.', fieldErrors: { winners: 'A whole number, 1 or more.' } };
  try {
    const out = await runPassportDraw(n, actor);
    if (!out) return { error: 'Nobody has finished the passport yet, so there is no one to draw from.' };
    await appendAudit({
      actor,
      action: 'passportDraw.create',
      targetPath: COLLECTIONS.passportDraws,
      targetId: out.id,
      before: {},
      after: { winners: out.draw.winners.length, finishers: out.draw.finishers },
    });
    revalidatePath(ROUTE);
    const w = out.draw.winners.length;
    return {
      ok: true,
      message:
        w < n
          ? `Drew ${w} of ${n}: only ${out.draw.finishers} ${out.draw.finishers === 1 ? 'person has' : 'people have'} finished.`
          : `Drew ${w} ${w === 1 ? 'winner' : 'winners'} from ${out.draw.finishers} finishers.`,
      winners: out.draw.winners.map((x) => ({ name: x.name, email: x.email })),
    };
  } catch (err) {
    recordError('passport.draw', err);
    return { error: 'Could not run the draw. Try again.' };
  }
}
