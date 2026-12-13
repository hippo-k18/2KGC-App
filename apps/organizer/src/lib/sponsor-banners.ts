import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, bannerFromDoc, type BannerRow } from '@kgc/shared';
import { appendAudit, diff } from './audit';
import { db } from './firestore';
import { clashMessage, type BannerInput } from './sponsor-banners-core';

/**
 * `sponsorBanners/{id}` (T566, B4): written here with the Admin SDK, read by
 * the app (registered attendees) and the website's order page.
 *
 * The leaderboard check runs inside the transaction that writes, so two
 * organizers saving leaderboard banners for two sponsors at once cannot both
 * win. The action also checks it before uploading the artwork, so the usual
 * refusal costs no upload.
 */

const col = () => db().collection(COLLECTIONS.sponsorBanners);

export class BannerRefused extends Error {}

export function newBannerId(): string {
  return col().doc().id;
}

/** Every banner of this event, newest first. A document that cannot be shown is left out. */
export async function listBanners(): Promise<(BannerRow & { savedAt?: string })[]> {
  const snap = await col().where('eventId', '==', EVENT_ID).get();
  const out: (BannerRow & { savedAt?: string })[] = [];
  for (const d of snap.docs) {
    const row = bannerFromDoc(d.id, d.data());
    if (!row) continue;
    const u = d.get('updatedAt');
    out.push({ ...row, savedAt: u?.toDate ? (u.toDate() as Date).toISOString() : undefined });
  }
  return out.sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''));
}

export async function getBanner(id: string): Promise<BannerRow | null> {
  const snap = await col().doc(id).get();
  return snap.exists ? bannerFromDoc(snap.id, snap.data()) : null;
}

const auditable = (b: Partial<BannerRow> | null) =>
  b
    ? {
        sponsorId: b.sponsorId ?? null,
        imageURL: b.imageURL ?? null,
        alt: b.alt ?? null,
        link: b.link ?? null,
        url: b.url ?? null,
        placements: b.placements ?? [],
        weight: b.weight ?? null,
        startsOn: b.startsOn ?? null,
        endsOn: b.endsOn ?? null,
        active: b.active ?? false,
      }
    : {};

/**
 * Create or replace one banner. Throws `BannerRefused` with the sentence to
 * show when the leaderboard is taken. `imageURL` is required for a new
 * banner; on an edit, absent keeps the current artwork.
 */
export async function saveBanner(
  actor: string,
  id: string,
  input: BannerInput & { imageURL?: string },
  sponsorName: (id: string) => string = (s) => s,
): Promise<{ created: boolean }> {
  const ref = col().doc(id);
  const result = await db().runTransaction(async (tx) => {
    const [snap, all] = await Promise.all([tx.get(ref), tx.get(col().where('eventId', '==', EVENT_ID))]);
    const before = snap.exists ? bannerFromDoc(id, snap.data()) : null;
    const imageURL = input.imageURL ?? before?.imageURL;
    if (!imageURL) throw new BannerRefused('Add the banner artwork.');
    const banners = all.docs.map((d) => bannerFromDoc(d.id, d.data())).filter((b): b is BannerRow => b !== null);
    const clash = clashMessage(banners, { id, ...input }, sponsorName);
    if (clash) throw new BannerRefused(clash);

    tx.set(
      ref,
      {
        eventId: EVENT_ID,
        sponsorId: input.sponsorId,
        imageURL,
        link: input.link,
        placements: input.placements,
        active: input.active,
        // Cleared fields are deleted: this is a merge write (AGENTS.md gotcha 9).
        alt: input.alt ?? FieldValue.delete(),
        url: input.link === 'url' && input.url ? input.url : FieldValue.delete(),
        weight: input.weight ?? FieldValue.delete(),
        startsOn: input.startsOn ?? FieldValue.delete(),
        endsOn: input.endsOn ?? FieldValue.delete(),
        ...(snap.exists ? {} : { createdAt: new Date() }),
        updatedAt: new Date(),
      },
      { merge: true },
    );
    return { before, after: { ...input, imageURL, id } as BannerRow, created: !snap.exists };
  });

  const d = diff(auditable(result.before), auditable(result.after));
  if (result.created || d.changed.length) {
    await appendAudit({
      actor,
      action: result.created ? 'sponsorBanner.create' : 'sponsorBanner.update',
      targetPath: `${COLLECTIONS.sponsorBanners}/${id}`,
      targetId: id,
      subject: sponsorName(input.sponsorId),
      before: d.before,
      after: d.after,
    });
  }
  return { created: result.created };
}

/** Pause or resume. Resuming a leaderboard banner is checked like a save. */
export async function setBannerActive(
  actor: string,
  id: string,
  active: boolean,
  sponsorName: (id: string) => string = (s) => s,
): Promise<void> {
  const ref = col().doc(id);
  const before = await db().runTransaction(async (tx) => {
    const [snap, all] = await Promise.all([tx.get(ref), tx.get(col().where('eventId', '==', EVENT_ID))]);
    const b = snap.exists ? bannerFromDoc(id, snap.data()) : null;
    if (!b) throw new BannerRefused('That banner is gone. Reload the page.');
    if (active) {
      const banners = all.docs.map((d) => bannerFromDoc(d.id, d.data())).filter((x): x is BannerRow => x !== null);
      const clash = clashMessage(banners, { ...b, active: true }, sponsorName);
      if (clash) throw new BannerRefused(clash);
    }
    tx.update(ref, { active, updatedAt: new Date() });
    return b;
  });
  if (before.active !== active) {
    await appendAudit({
      actor,
      action: active ? 'sponsorBanner.resume' : 'sponsorBanner.pause',
      targetPath: `${COLLECTIONS.sponsorBanners}/${id}`,
      targetId: id,
      subject: sponsorName(before.sponsorId),
      before: { active: before.active },
      after: { active },
    });
  }
}

/** Delete the document. The caller removes the artwork. Returns what was deleted. */
export async function deleteBanner(
  actor: string,
  id: string,
  sponsorName: (id: string) => string = (s) => s,
): Promise<BannerRow | null> {
  const ref = col().doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const b = bannerFromDoc(id, snap.data());
  await ref.delete();
  await appendAudit({
    actor,
    action: 'sponsorBanner.remove',
    targetPath: `${COLLECTIONS.sponsorBanners}/${id}`,
    targetId: id,
    subject: b ? sponsorName(b.sponsorId) : undefined,
    before: auditable(b),
    after: {},
  });
  return b;
}
