'use client';

import { atAssignmentLimit, overLimitWarning } from '@kgc/scripts/src/lib/review-core';
import { CheckboxField } from '../../../form';

export interface LoadedReviewer {
  id: string;
  name: string;
  assignedCount: number;
  maxAssignments: number;
}

/**
 * The warning a hand assignment past a reviewer's limit gets (T581).
 *
 * Shown as soon as a reviewer already at their limit is chosen, and again if
 * the server refuses because its count is newer than this page's. The box is
 * HTML-required while it shows (T595), and the server refuses an unticked
 * submit anyway, so the assignment goes through only once the
 * organizer has said they mean it. Assignment by track never goes past the
 * limit; this is the one way to, and the audit log records it.
 */
export function OverLimitWarning({
  reviewer,
  serverWarning,
}: {
  reviewer: LoadedReviewer | undefined;
  /** The refusal's text, when the server's count said "at the limit". */
  serverWarning?: string;
}) {
  const local = reviewer && atAssignmentLimit(reviewer) ? overLimitWarning(reviewer) : undefined;
  const text = local ?? serverWarning;
  if (!text) return null;
  return (
    <div className="whova-banner warning" data-over-limit style={{ margin: '8px 0' }}>
      <div>
        <p style={{ margin: '0 0 6px' }}>
          <strong>Past their limit.</strong> {text}
        </p>
        <CheckboxField name="overLimit" label="Assign past their limit" required />
      </div>
    </div>
  );
}
