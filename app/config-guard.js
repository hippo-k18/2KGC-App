/**
 * Build-time guard for the two conferences (T522). One build carries both the
 * live and the demo Firebase configs; this refuses any env that would point
 * one slot at the other's project, or give one slot the other's API key or
 * app id. The runtime check in src/lib/conference/conference-core.ts refuses
 * the project mix-up again.
 *
 * The DEMO_* values below are copies of DEMO_WEB_CONFIG in conference-core.ts
 * (this file is plain JS for app.config.js and cannot import it). A test
 * fails if the two drift apart.
 */
const LIVE_PROJECT_ID = 'kgc-conference-app-and-website';
const DEMO_PROJECT_ID = 'kgc-demo-event';
const DEMO_API_KEY = 'AIzaSyBISmygBy8r52dbnK5cGFVsL0UAy4fpHQE';
const DEMO_APP_ID = '1:353343181887:web:24f7d3bf62c0917225948a';
const DEMO_SENDER_ID = '353343181887';

const read = (env, name) => (env[name] || '').trim();

/** The sender number inside an app id `1:<number>:<platform>:<hash>`, or null. */
function appIdSender(appId) {
  const m = /^\d+:(\d+):[a-z]+:/.exec(appId || '');
  return m ? m[1] : null;
}

function conferenceEnvProblems(env) {
  const live = read(env, 'EXPO_PUBLIC_FIREBASE_PROJECT_ID');
  const demo = read(env, 'EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID');
  const problems = [];
  if (live === DEMO_PROJECT_ID) {
    problems.push(`EXPO_PUBLIC_FIREBASE_PROJECT_ID is the demo project (${DEMO_PROJECT_ID}). KGC 2027 must use the live project.`);
  }
  if (demo && demo !== DEMO_PROJECT_ID) {
    problems.push(`EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID is ${demo}. The Demo Conference may only use ${DEMO_PROJECT_ID}.`);
  }

  // Demo slot: the values are bundled; an env override may only repeat them.
  const demoFixed = [
    ['EXPO_PUBLIC_DEMO_FIREBASE_API_KEY', DEMO_API_KEY],
    ['EXPO_PUBLIC_DEMO_FIREBASE_APP_ID', DEMO_APP_ID],
    ['EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID', DEMO_SENDER_ID],
  ];
  for (const [name, expected] of demoFixed) {
    const v = read(env, name);
    if (v && v !== expected) {
      problems.push(`${name} is not the ${DEMO_PROJECT_ID} value. Leave it unset to use the bundled demo config.`);
    }
  }

  // Live slot: never the demo key, app id or sender, and the app id must
  // belong to the same sender as EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID.
  const apiKey = read(env, 'EXPO_PUBLIC_FIREBASE_API_KEY');
  const appId = read(env, 'EXPO_PUBLIC_FIREBASE_APP_ID');
  const sender = read(env, 'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID');
  if (apiKey && apiKey === DEMO_API_KEY) {
    problems.push(`EXPO_PUBLIC_FIREBASE_API_KEY is the ${DEMO_PROJECT_ID} key. KGC 2027 must use the live key.`);
  }
  if (appId && appId === DEMO_APP_ID) {
    problems.push(`EXPO_PUBLIC_FIREBASE_APP_ID is the ${DEMO_PROJECT_ID} app. KGC 2027 must use the live app.`);
  }
  const appSender = appIdSender(appId);
  if (appSender && appSender === DEMO_SENDER_ID && appId !== DEMO_APP_ID) {
    problems.push(`EXPO_PUBLIC_FIREBASE_APP_ID belongs to the ${DEMO_PROJECT_ID} sender ${DEMO_SENDER_ID}.`);
  }
  if (sender === DEMO_SENDER_ID) {
    problems.push(`EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID is the ${DEMO_PROJECT_ID} sender ${DEMO_SENDER_ID}.`);
  }
  if (appSender && sender && appSender !== sender) {
    problems.push(`EXPO_PUBLIC_FIREBASE_APP_ID belongs to sender ${appSender}, but EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID is ${sender}.`);
  }
  return problems;
}

function assertConferenceEnv(env) {
  const problems = conferenceEnvProblems(env);
  if (problems.length) throw new Error(`Refusing to build: ${problems.join(' ')}`);
}

module.exports = {
  conferenceEnvProblems,
  assertConferenceEnv,
  appIdSender,
  LIVE_PROJECT_ID,
  DEMO_PROJECT_ID,
  DEMO_API_KEY,
  DEMO_APP_ID,
  DEMO_SENDER_ID,
};
