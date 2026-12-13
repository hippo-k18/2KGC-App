'use server';

import { revalidatePath } from 'next/cache';
import { FieldValue } from 'firebase-admin/firestore';
import {
  CEU_TIER_ID,
  COLLECTIONS,
  EVENT_ID,
  TEMPLATE_ID_PATTERN,
  planCertificates,
  publicSiteOrigin,
  templateProblem,
  type CertificateKind,
  type CertificateRule,
  type CertificateTemplate,
} from '@kgc/shared';
import { mintCertificateToken } from '@kgc/scripts/src/lib/certificate-token';
import { sendCertificateLink } from '@kgc/scripts/src/lib/email';
import { reauthenticate, requireOrganizer } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { certificateFacts } from '@/lib/certificate-candidates';
import { getTemplate, listCertificates, type CertificateRow } from '@/lib/certificates';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { removeImage, uploadImage, UploadRejected, UploadUnavailable } from '@/lib/uploads';

/**
 * Attendees › Certificates (T567): templates, issuing, and emailing holders
 * their link.
 *
 * ── Issue ───────────────────────────────────────────────────────────────────
 *
 * Writes `certificates/{templateId}__{registrationId}` for everybody the
 * template's rule admits (`planCertificates` in `@kgc/shared`), with the
 * hours, the sessions, the wording, the signatory and the mark **as they stand
 * now**. Re-issuing corrects each person's one certificate for that template;
 * it never removes one, so a person who stops qualifying keeps what they were
 * given until an organizer deletes it. Certificates issued before templates
 * existed stay at `certificates/{registrationId}` and are read as attendance.
 *
 * ⚠️ The hours are *scheduled* lengths, not time in the seat: nothing records
 * a departure. The certificate says so on the page.
 *
 * ── Email ───────────────────────────────────────────────────────────────────
 *
 * One mail per holder, however many certificates they hold, with a link to
 * `/certificate/{token}` on the website. A fresh emailed code is asked for, as
 * for every mass send, and the count is typed back. Each holder mailed gets
 * `emailedAt` on their certificates, so a second press only writes to people
 * with a certificate they have not been told about.
 */

const PATH = '/attendees/certificates';
const BATCH_LIMIT = 400;
/** A server action should answer; the rest is a second press. */
const SEND_BUDGET_MS = 240_000;

export interface CertificateActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const RULES: CertificateRule[] = ['door', 'sessions', 'survey'];

export async function saveTemplateAction(
  _prev: CertificateActionState,
  formData: FormData,
): Promise<CertificateActionState> {
  const actor = await requireOrganizer();
  const str = (k: string) => String(formData.get(k) ?? '').trim();

  const id = str('templateId');
  if (!TEMPLATE_ID_PATTERN.test(id)) return { error: 'That certificate is no longer here.' };
  const kind: CertificateKind = str('kind') === 'ce' ? 'ce' : 'attendance';
  const rule = (RULES.includes(str('rule') as CertificateRule) ? str('rule') : 'door') as CertificateRule;
  const minSessions = Number(str('minSessions') || '1');
  const ceHoursRaw = str('ceHours');
  const ceMinutes = ceHoursRaw ? Math.round(Number(ceHoursRaw) * 60) : 0;
  const draft: Partial<CertificateTemplate> = {
    id,
    kind,
    title: str('title'),
    statement: str('statement'),
    signatoryName: str('signatoryName'),
    signatoryRole: str('signatoryRole'),
    rule,
    minSessions: rule === 'sessions' ? minSessions : undefined,
    surveyId: rule === 'survey' ? str('surveyId') || undefined : undefined,
    ceMinutes: kind === 'ce' && ceHoursRaw ? ceMinutes : undefined,
  };
  if (ceHoursRaw && !Number.isFinite(Number(ceHoursRaw))) return { error: 'CE hours must be a number.' };
  const problem = templateProblem(draft);
  if (problem) return { error: problem };
  const ceuOnly = kind === 'ce' && formData.get('ceuOnly') === 'on';

  const target = { folder: 'certificates', name: `logo-${id}` };
  const picked = formData.get('logo');
  const logoFile = picked instanceof File && picked.size > 0 ? picked : null;
  const cleared = str('logoRemoved') === '1' && !logoFile;
  let logoUrl = str('currentLogoUrl');
  try {
    if (logoFile) logoUrl = (await uploadImage(logoFile, target)).url;
    else if (cleared) {
      await removeImage(target);
      logoUrl = '';
    }
  } catch (err) {
    recordError('certificate.logo', err);
    if (err instanceof UploadRejected || err instanceof UploadUnavailable) return { error: err.message };
    return { error: 'Could not store that image.' };
  }

  try {
    const ref = db().collection(COLLECTIONS.certificateTemplates).doc(id);
    const now = FieldValue.serverTimestamp();
    const existed = (await ref.get()).exists;
    // Every optional field is named on every write, with a delete where it is
    // blank, so a rule changed from survey to door does not keep its survey.
    await ref.set(
      {
        eventId: EVENT_ID,
        kind,
        title: draft.title!,
        statement: draft.statement!,
        signatoryName: draft.signatoryName!,
        signatoryRole: draft.signatoryRole ?? '',
        logoUrl: logoUrl || FieldValue.delete(),
        rule,
        minSessions: rule === 'sessions' ? minSessions : FieldValue.delete(),
        surveyId: draft.surveyId ?? FieldValue.delete(),
        requiresTierId: ceuOnly ? CEU_TIER_ID : FieldValue.delete(),
        ceMinutes: draft.ceMinutes ? draft.ceMinutes : FieldValue.delete(),
        updatedBy: actor,
        updatedAt: now,
        ...(existed ? {} : { createdAt: now }),
      },
      { merge: true },
    );
    await appendAudit({
      actor,
      action: 'certificate.template.save',
      targetPath: COLLECTIONS.certificateTemplates,
      targetId: id,
      before: {},
      after: { title: draft.title, rule, minSessions: draft.minSessions ?? null, surveyId: draft.surveyId ?? null, ceuOnly, ceMinutes: draft.ceMinutes ?? null },
    });
    revalidatePath(PATH);
    return { ok: true, message: 'Saved. Issue again to apply it to certificates already issued.' };
  } catch (err) {
    recordError('certificate.template.save', err);
    return { error: 'Could not save. Try again.' };
  }
}

export async function issueTemplateAction(
  _prev: CertificateActionState,
  formData: FormData,
): Promise<CertificateActionState> {
  const actor = await requireOrganizer();
  const id = String(formData.get('templateId') ?? '').trim();

  try {
    const template = await getTemplate(id);
    if (!template) return { error: 'That certificate is no longer here.' };
    if (!template.saved) return { error: 'Save this certificate first, so it is issued with the wording you see.' };
    const problem = templateProblem(template);
    if (problem) return { error: problem };

    const { candidates, tiers } = await certificateFacts([template]);
    const plan = planCertificates(template, candidates, tiers);
    if (plan.length === 0) {
      return { error: 'Nobody meets the rule for this certificate yet, so nothing was issued.' };
    }

    const now = FieldValue.serverTimestamp();
    for (let i = 0; i < plan.length; i += BATCH_LIMIT) {
      const batch = db().batch();
      for (const p of plan.slice(i, i + BATCH_LIMIT)) {
        batch.set(
          db().collection(COLLECTIONS.certificates).doc(p.docId),
          {
            eventId: EVENT_ID,
            registrationId: p.registrationId,
            templateId: template.id,
            kind: template.kind,
            title: template.title,
            certificateCode: p.certificateCode,
            name: p.name,
            email: p.email,
            minutes: p.minutes,
            sessionTitles: p.sessionTitles,
            ceMinutes: p.ceMinutes ?? FieldValue.delete(),
            statement: template.statement,
            logoUrl: template.logoUrl || FieldValue.delete(),
            signatoryName: template.signatoryName,
            signatoryRole: template.signatoryRole,
            issuedAt: now,
            issuedBy: actor,
            createdAt: now,
            updatedAt: now,
          },
          { merge: true },
        );
      }
      await batch.commit();
    }

    await appendAudit({
      actor,
      action: 'certificate.issue',
      targetPath: COLLECTIONS.certificates,
      targetId: template.id,
      before: {},
      after: { issued: plan.length, title: template.title, rule: template.rule, statement: template.statement },
    });
    revalidatePath(PATH);
    return {
      ok: true,
      message: `Issued ${plan.length} ${plan.length === 1 ? 'certificate' : 'certificates'}. Holders can download them now from the app; use Email certificates to send them the link.`,
    };
  } catch (err) {
    recordError('certificate.issue', err);
    return { error: 'Could not issue the certificates. Try again.' };
  }
}

/** Holders with a certificate they have not been emailed about, by registration. */
function pendingHolders(rows: CertificateRow[]): Map<string, CertificateRow[]> {
  const by = new Map<string, CertificateRow[]>();
  for (const r of rows) by.set(r.registrationId, [...(by.get(r.registrationId) ?? []), r]);
  for (const [rid, certs] of by) {
    if (certs.every((c) => c.emailedAt) || !certs[0].email.includes('@')) by.delete(rid);
  }
  return by;
}

export async function emailCertificatesAction(
  _prev: CertificateActionState,
  formData: FormData,
): Promise<CertificateActionState> {
  const actor = await requireOrganizer();
  const typed = String(formData.get('confirmCount') ?? '').trim();
  const passphrase = String(formData.get('passphrase') ?? '');

  try {
    const pending = pendingHolders(await listCertificates());
    if (pending.size === 0) return { error: 'Everybody holding a certificate has already been emailed.' };

    if (!(await reauthenticate(passphrase))) {
      return { error: 'That confirmation code is not right, or it has expired. Nothing has been sent.' };
    }
    if (Number(typed) !== pending.size) {
      return { error: `Type ${pending.size} to confirm. That is how many people will be emailed.` };
    }

    const started = Date.now();
    const campaignId = `certificates-${started}`;
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let notTried = 0;
    for (const [rid, certs] of pending) {
      if (Date.now() - started > SEND_BUDGET_MS) {
        notTried += 1;
        continue;
      }
      const outcome = await sendCertificateLink(db(), {
        to: certs[0].email,
        name: certs[0].name,
        link: `${publicSiteOrigin()}/certificate/${mintCertificateToken(rid)}`,
        titles: certs.map((c) => c.title),
        actor,
        registrationId: rid,
        campaignId,
      });
      if (outcome === 'sent') {
        sent += 1;
        const batch = db().batch();
        for (const c of certs) {
          batch.update(db().collection(COLLECTIONS.certificates).doc(c.id), { emailedAt: FieldValue.serverTimestamp() });
        }
        await batch.commit();
      } else if (outcome === 'skipped') skipped += 1;
      else failed += 1;
    }

    await appendAudit({
      actor,
      action: 'certificate.email',
      targetPath: COLLECTIONS.certificates,
      targetId: campaignId,
      before: {},
      after: { sent, failed, skipped, notTried },
    });
    revalidatePath(PATH);

    if (skipped > 0 && sent === 0) {
      return { error: 'Email is not switched on yet, so nothing went out. Holders can still download from the app.' };
    }
    const parts = [`Emailed ${sent} ${sent === 1 ? 'person' : 'people'}.`];
    if (failed > 0) parts.push(`${failed} could not be sent; press Email again to retry them.`);
    if (notTried > 0) parts.push(`${notTried} not tried yet; press Email again to reach them.`);
    return { ok: true, message: parts.join(' ') };
  } catch (err) {
    recordError('certificate.email', err);
    return { error: 'That did not finish. Nobody already emailed is written to twice, so press Email again.' };
  }
}
