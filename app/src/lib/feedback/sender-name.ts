import AsyncStorage from '@react-native-async-storage/async-storage';

import { cleanFeedbackName } from '@kgc/shared';

/**
 * "Your name" on the feedback editor (T512), shown only to the demo login.
 * Every tester shares that one account, so the name is how the team knows
 * who sent what. It is remembered on this phone only, so a tester types it
 * once.
 */
export const FEEDBACK_NAME_KEY = 'kgc.feedbackName.v1';

/** The name this phone last sent with, cleaned, or "" when there is none. */
export async function loadFeedbackName(): Promise<string> {
  try {
    return cleanFeedbackName(await AsyncStorage.getItem(FEEDBACK_NAME_KEY));
  } catch {
    return '';
  }
}

/** Remember `name` for next time; an empty name forgets it. Never throws. */
export async function saveFeedbackName(name: string): Promise<void> {
  const clean = cleanFeedbackName(name);
  try {
    if (clean) await AsyncStorage.setItem(FEEDBACK_NAME_KEY, clean);
    else await AsyncStorage.removeItem(FEEDBACK_NAME_KEY);
  } catch {
    // Remembering is a convenience; the feedback itself is already sent.
  }
}
