/**
 * The "Say hi to everyone" first post (T555), as Whova prompts it on a first
 * visit to the Community board: a sample post built from the profile, fully
 * editable, never posted without a tap.
 *
 * Pure, so the wording and the "ask again once" rule are pinned by
 * `intro-post-core.test.ts`.
 */

/** The topic the post is filed under. Its key is `ice-breakers`. */
export const INTRO_TOPIC_TITLE = 'Ice breakers';

/** "Not now" asks once more, no sooner than this, and then never again. */
export const INTRO_REPROMPT_MS = 24 * 60 * 60 * 1000;

export interface IntroPromptState {
  /** How many times the prompt has been shown and put off. */
  dismissals: number;
  lastDismissedAt: number;
  /** Posted, from the prompt or otherwise. */
  done: boolean;
}

export function parseIntroState(raw: string | null): IntroPromptState {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<IntroPromptState>) : {};
    return {
      dismissals: typeof v.dismissals === 'number' ? v.dismissals : 0,
      lastDismissedAt: typeof v.lastDismissedAt === 'number' ? v.lastDismissedAt : 0,
      done: v.done === true,
    };
  } catch {
    return { dismissals: 0, lastDismissedAt: 0, done: false };
  }
}

/**
 * Show the prompt now? The first visit, then once more a day after the first
 * "Not now", then never. Never once the person has posted anything.
 */
export function introPromptDue(state: IntroPromptState, nowMs: number, hasPosted: boolean): boolean {
  if (state.done || hasPosted) return false;
  if (state.dismissals === 0) return true;
  if (state.dismissals === 1) return nowMs - state.lastDismissedAt >= INTRO_REPROMPT_MS;
  return false;
}

export function afterNotNow(state: IntroPromptState, nowMs: number): IntroPromptState {
  return { ...state, dismissals: state.dismissals + 1, lastDismissedAt: nowMs };
}

function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * How the sample post names the conference the person is in (T564): "KGC
 * 2027" for the real event, "the Demo Conference" for the demo, from the
 * active conference rather than a fixed string.
 */
export function introEventLabel(conference: { id: string; name: string }): string {
  return conference.id === 'demo' ? `the ${conference.name}` : conference.name;
}

/**
 * The sample post, from what the profile has. A missing title, company or
 * interest list drops its clause rather than leaving a gap.
 *
 * "Hi everyone! I'm Ada, Data Engineer at Acme. I'm interested in GraphRAG
 * and ontologies. Looking forward to meeting you at KGC 2027!"
 */
export function introPostText(
  profile: { name?: string; title?: string; company?: string; interests?: readonly string[] } | null,
  eventLabel: string,
): string {
  // A profile still named after its email address (no name typed yet) has
  // no first name to give: "I'm ada@example.com" reads as a bug.
  const name = (profile?.name ?? '').trim();
  const first = name.includes('@') ? '' : (name.split(/\s+/)[0] ?? '');
  const title = (profile?.title ?? '').trim();
  const company = (profile?.company ?? '').trim();
  const interests = (profile?.interests ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 3);

  const role = title && company ? `${title} at ${company}` : title || (company ? `I work at ${company}` : '');
  let intro = first ? `I'm ${first}` : '';
  if (intro && role) intro += role.startsWith('I work') ? `. ${role}` : `, ${role}`;
  else if (!intro && role) intro = role.startsWith('I work') ? role : `I'm a ${role}`;

  const parts = ['Hi everyone!'];
  if (intro) parts.push(`${intro}.`);
  if (interests.length) parts.push(`I'm interested in ${listJoin(interests)}.`);
  parts.push(`Looking forward to meeting you at ${eventLabel}!`);
  return parts.join(' ');
}
