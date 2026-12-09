import 'server-only';

import type { FeedbackRow } from './app-feedback-core';
import { feedbackRowsFrom } from './app-feedback';
import { demoDbIfConfigured } from './demo-firestore';

/**
 * App Feedback from the Demo Conference project (T522), for the dashboard's
 * App Feedback page. `null` when this server has no demo key, so the page
 * renders exactly as before.
 *
 * TODO(T522): screenshots. The demo project is on Spark with no Storage, so
 * demo feedback is shown without one. If the demo gets a bucket, read
 * `feedback/{uid}/{id}.png` from it through a signed URL or a demo twin of the
 * image route; the live image route must keep reading only the live bucket.
 */
export async function listDemoFeedback(): Promise<FeedbackRow[] | null> {
  const store = demoDbIfConfigured();
  if (!store) return null;
  return feedbackRowsFrom(store);
}
