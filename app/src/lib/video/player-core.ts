/**
 * The inline player's pure half (T540): the page a WebView loads for a
 * YouTube, Vimeo or StreamYard embed, and the reference count that decides when the phone
 * may rotate. Tested in `player-core.test.ts`.
 *
 * ── Why a page around the iframe, and not the embed URL itself ──────────────
 *
 * YouTube refuses to play an embed that arrives with no referrer ("Error 153"),
 * and a WebView loading `youtube.com/embed/…` directly sends none. Wrapping the
 * iframe in a one-element page loaded with the website as its base URL gives
 * it one. `playsinline=1` keeps iOS from jumping to full screen on play: full
 * screen is the rotate, or the player's own button.
 *
 * StreamYard (T598) is framed the same way: its On-Air embed page
 * (`streamyard.com/watch/ID?embed=true`, the player and the live chat) and a
 * recording's `embed.streamyard.com/ID` are both made to be put in another
 * site's iframe. `playsinline` is YouTube's and Vimeo's parameter, so it is
 * not added to StreamYard's address.
 */

const HTTPS_EMBED = /^https:\/\/(www\.youtube(-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{11}|player\.vimeo\.com\/video\/[0-9]{6,12})(\?[^\s"'<>]*)?$/;
const STREAMYARD_EMBED = /^https:\/\/(streamyard\.com\/watch\/[A-Za-z0-9_-]{6,40}\?embed=true|embed\.streamyard\.com\/[A-Za-z0-9_-]{6,40})$/;

/** Only the hosts the dashboard's parser produces. Anything else is not played inline. */
export function inlineEmbedUrl(embedUrl: string | null | undefined): string | null {
  const url = (embedUrl ?? '').trim();
  if (STREAMYARD_EMBED.test(url)) return url;
  if (!HTTPS_EMBED.test(url)) return null;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}playsinline=1`;
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function playerHtml(embedUrl: string, title: string): string {
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%;display:block}</style></head><body><iframe src="${escapeAttr(embedUrl)}" title="${escapeAttr(title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>`;
}

/**
 * The app is portrait everywhere except while a player is on screen. Two
 * players on one page (a stream and its recording) must not lock the phone
 * when the first one goes away, so the unlock is counted.
 */
export function nextRotationCount(count: number, change: 'mount' | 'unmount'): { count: number; action: 'unlock' | 'lock' | null } {
  if (change === 'mount') return { count: count + 1, action: count === 0 ? 'unlock' : null };
  const next = Math.max(0, count - 1);
  return { count: next, action: count > 0 && next === 0 ? 'lock' : null };
}
