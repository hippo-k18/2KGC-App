'use server';

import { revalidatePath } from 'next/cache';
import {
  APP_CONTENT_SECTIONS,
  HIDE_DEMO_CONFERENCE_FIELD,
  isAppContentMode,
  type AppContentSources,
} from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { SETTINGS_KEYS, saveSettings } from '@/lib/settings';

export interface AppContentState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/**
 * Branding Center > App Branding > App content (T503): one switch per app
 * section, written to `settings/appContent`.
 *
 * Organizer-only (`requireOrganizer`), and audited like every settings write:
 * `saveSettings` appends a `settings.update` entry to `auditLog` naming the
 * sections that changed, before and after.
 *
 * Every section is posted on every save and every value is checked, so a
 * tampered form cannot store a mode the app does not know. The whole `sources`
 * map is written, which is what AGENTS.md gotcha 9 asks of a nested map.
 */
export async function saveAppContentAction(
  _prev: AppContentState,
  formData: FormData,
): Promise<AppContentState> {
  const actor = await requireOrganizer();

  const sources = {} as AppContentSources;
  for (const section of APP_CONTENT_SECTIONS) {
    const value = formData.get(section);
    if (!isAppContentMode(value)) return { error: 'Choose Sample, Auto or Real for every section.' };
    sources[section] = value;
  }

  const res = await saveSettings(SETTINGS_KEYS.appContent, { sources }, actor);
  if (!res.ok) return { error: res.error };
  revalidatePath('/content/branding-center/app-branding');
  return { ok: true, message: 'Saved. Open copies of the app switch within a few seconds.' };
}

/**
 * Branding Center > App Branding > Demo Conference (T522): the kill switch for
 * the Demo Conference card on the app's conference picker, written to
 * `settings/branding` as `hideDemoConference`. `saveSettings` merges, so the
 * logo and colours are left alone. The app reads it live; no new build needed.
 */
export async function saveDemoConferenceAction(
  _prev: AppContentState,
  formData: FormData,
): Promise<AppContentState> {
  const actor = await requireOrganizer();
  const hide = formData.get(HIDE_DEMO_CONFERENCE_FIELD) === 'on';

  const res = await saveSettings(SETTINGS_KEYS.branding, { [HIDE_DEMO_CONFERENCE_FIELD]: hide }, actor);
  if (!res.ok) return { error: res.error };
  revalidatePath('/content/branding-center/app-branding');
  return {
    ok: true,
    message: hide
      ? 'Saved. The app hides the Demo Conference card the next time the picker opens.'
      : 'Saved. The app shows the Demo Conference card.',
  };
}
