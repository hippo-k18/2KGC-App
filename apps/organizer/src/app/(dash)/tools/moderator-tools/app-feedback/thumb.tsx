'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * One row's screenshot (T481). The image route answers 404 when the file is
 * missing (an upload that failed after the comment was saved) or refused, and
 * a broken-image icon with its alt text spilling out of the cell says nothing
 * useful, so a missing one shows a plain placeholder instead (gate T484).
 */
export function FeedbackThumb({ href, alt }: { href: string; alt: string }) {
  const [missing, setMissing] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // An image that failed before hydration fired its error with no handler
  // attached yet: finished, fetched (`currentSrc` is empty while a lazy image
  // has not started) and no pixels.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.currentSrc && el.naturalWidth === 0) setMissing(true);
  }, []);
  if (missing) return <NoScreenshot />;
  return (
    <a className="feedback-thumb" href={href} target="_blank" rel="noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed-in route that streams private bytes; next/image would proxy it through the optimizer. */}
      <img ref={img} src={href} alt={alt} loading="lazy" onError={() => setMissing(true)} />
    </a>
  );
}

/** The placeholder for a report with no screenshot: a failed upload, or one from the demo login (T512). */
export function NoScreenshot() {
  return (
    <span className="feedback-thumb feedback-thumb-missing" role="img" aria-label="No screenshot">
      No screenshot
    </span>
  );
}
