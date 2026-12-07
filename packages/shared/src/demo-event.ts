/**
 * The Demo Conference (T522): a second Firebase project the app can switch to
 * from the conference picker. Every guard that keeps demo data out of the live
 * project and live data out of the demo one reads its ids from here.
 *
 * The demo project stores documents with the same `eventId` (`EVENT_ID`) as
 * live: the app's queries filter on that constant, and the two never share a
 * database, so the label cannot mix them.
 */
export const LIVE_PROJECT_ID = "kgc-conference-app-and-website";
export const DEMO_PROJECT_ID = "kgc-demo-event";

/** Prefix of every seeded demo document id. Not `demo-`, which the app treats as read-only bundled sample. */
export const DEMO_ID_PREFIX = "dx-";

/** Where the app's sign-in calls go on www, per conference. */
export const LIVE_AUTH_PATH = "/api/auth";
export const DEMO_AUTH_PATH = "/api/demo/auth";
/** Where account deletion goes on www, per conference. */
export const LIVE_ACCOUNT_DELETE_PATH = "/api/account/delete";
export const DEMO_ACCOUNT_DELETE_PATH = "/api/demo/account/delete";

/** Static seed photos on www (apps/web/public/demo-event/...). */
export const DEMO_PEOPLE_PHOTO_PATH = "/demo-event/people";
export const DEMO_LOGO_PATH = "/demo-event/logos";

/** The conference picker's card names. */
export const LIVE_CONFERENCE_NAME = "KGC 2027";
export const DEMO_CONFERENCE_NAME = "Demo Conference";

/**
 * Field on the live `settings/branding` values that hides the Demo Conference
 * card without a new build. Missing or false means shown.
 */
export const HIDE_DEMO_CONFERENCE_FIELD = "hideDemoConference";

export function isDemoProjectId(id: unknown): boolean {
  return id === DEMO_PROJECT_ID;
}

/**
 * Returns the id when it is exactly the demo project; throws otherwise. The
 * live id gets its own message so a log says plainly what was refused.
 */
export function assertDemoProjectId(id: unknown, what = "this operation"): string {
  if (id === LIVE_PROJECT_ID) {
    throw new Error(`Refusing ${what}: it points at the LIVE project ${LIVE_PROJECT_ID}. It may only run against ${DEMO_PROJECT_ID}.`);
  }
  if (id !== DEMO_PROJECT_ID) {
    throw new Error(`Refusing ${what}: project id is ${JSON.stringify(id ?? null)}, not ${DEMO_PROJECT_ID}.`);
  }
  return id;
}
