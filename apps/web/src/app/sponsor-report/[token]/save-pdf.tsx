'use client';

import { useEffect } from 'react';

/**
 * "Save as PDF" is the browser's print dialog, which every desktop browser
 * offers as Save as PDF. `autoPrint` is `?print=1`, for a link that should
 * open straight into it.
 */
export function SavePdf({ autoPrint = false, className }: { autoPrint?: boolean; className?: string }) {
  useEffect(() => {
    if (!autoPrint) return;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [autoPrint]);

  return (
    <button type="button" className={className} onClick={() => window.print()}>
      Save as PDF
    </button>
  );
}
