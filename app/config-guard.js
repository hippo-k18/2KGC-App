/**
 * Build-time guard for the two conferences (T522). One build carries both the
 * live and the demo Firebase configs; this refuses any env that would point
 * one slot at the other's project. The runtime check in
 * src/lib/conference/conference-core.ts refuses the same thing again.
 */
const LIVE_PROJECT_ID = 'kgc-conference-app-and-website';
const DEMO_PROJECT_ID = 'kgc-demo-event';

function conferenceEnvProblems(env) {
  const live = (env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '').trim();
  const demo = (env.EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID || '').trim();
  const problems = [];
  if (live === DEMO_PROJECT_ID) {
    problems.push(`EXPO_PUBLIC_FIREBASE_PROJECT_ID is the demo project (${DEMO_PROJECT_ID}). KGC 2027 must use the live project.`);
  }
  if (demo && demo !== DEMO_PROJECT_ID) {
    problems.push(`EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID is ${demo}. The Demo Conference may only use ${DEMO_PROJECT_ID}.`);
  }
  return problems;
}

function assertConferenceEnv(env) {
  const problems = conferenceEnvProblems(env);
  if (problems.length) throw new Error(`Refusing to build: ${problems.join(' ')}`);
}

module.exports = { conferenceEnvProblems, assertConferenceEnv, LIVE_PROJECT_ID, DEMO_PROJECT_ID };
