import type { ProfileSocial } from '@kgc/shared';

/**
 * Invented LinkedIn and X links for a sample person (T509), so the profile
 * buttons show on sample profiles. Every one carries `sample` (or `smpl`, X allows 15 characters) and `kgc` so it
 * reads as made up and is unlikely to be anybody's real account. Every third
 * person has no X, the way real profiles vary.
 */
export function sampleSocial(name: string, index: number): ProfileSocial {
  const ascii = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const first = slug.split('-')[0].slice(0, 6);
  return {
    linkedin: `https://www.linkedin.com/in/sample-${slug}-kgc`,
    ...(index % 3 === 2 ? {} : { x: `https://x.com/smpl_${first}_kgc` }),
  };
}

/** A link made by `sampleSocial`. Nobody has that account, so it opens an error page. */
export function isSampleSocialUrl(url: string): boolean {
  return /^https:\/\/www\.linkedin\.com\/in\/sample-[a-z0-9-]+-kgc$/.test(url) || /^https:\/\/x\.com\/smpl_[a-z0-9]*_kgc$/.test(url);
}
