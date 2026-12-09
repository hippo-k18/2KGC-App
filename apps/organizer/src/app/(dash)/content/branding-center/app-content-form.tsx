'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  APP_CONTENT_MODE_LABELS,
  APP_CONTENT_MODES,
  APP_CONTENT_SECTION_LABELS,
  APP_CONTENT_SECTIONS,
  HIDE_DEMO_CONFERENCE_FIELD,
  type AppContentSources,
} from '@kgc/shared';
import { saveAppContentAction, saveDemoConferenceAction, type AppContentState } from './app-content-actions';

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="whova-btn-main primary" disabled={pending}>
      {pending ? 'Saving…' : 'Save'}
    </button>
  );
}

/**
 * One row per app section, each a three-way choice. Radio buttons rather than
 * a select so all eight answers are visible at once.
 */
export function AppContentForm({ sources }: { sources: AppContentSources }) {
  const [state, action] = useActionState<AppContentState, FormData>(saveAppContentAction, {});

  return (
    <form action={action}>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state.ok && <p className="ok">{state.message}</p>}

      <table className="whova-table" style={{ marginBottom: 12, width: '100%' }}>
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Section</th>
            {APP_CONTENT_MODES.map((m) => (
              <th key={m} style={{ textAlign: 'center', width: 90 }}>
                {APP_CONTENT_MODE_LABELS[m]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {APP_CONTENT_SECTIONS.map((section) => (
            <tr key={section}>
              <td>{APP_CONTENT_SECTION_LABELS[section]}</td>
              {APP_CONTENT_MODES.map((m) => (
                <td key={m} style={{ textAlign: 'center' }}>
                  <input
                    type="radio"
                    name={section}
                    value={m}
                    defaultChecked={sources[section] === m}
                    aria-label={`${APP_CONTENT_SECTION_LABELS[section]}: ${APP_CONTENT_MODE_LABELS[m]}`}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      <SaveButton />
    </form>
  );
}

/** The Demo Conference kill switch (T522): one checkbox, one Save. */
export function DemoConferenceForm({ hidden }: { hidden: boolean }) {
  const [state, action] = useActionState<AppContentState, FormData>(saveDemoConferenceAction, {});

  return (
    <form action={action}>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state.ok && <p className="ok">{state.message}</p>}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 12 }}>
        <input type="checkbox" name={HIDE_DEMO_CONFERENCE_FIELD} defaultChecked={hidden} />
        Hide the Demo Conference card in the app
      </label>
      <SaveButton />
    </form>
  );
}
