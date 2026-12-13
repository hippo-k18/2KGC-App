'use client';

import { useState } from 'react';
import {
  ENGAGEMENT_ACTIONS,
  ENGAGEMENT_MAX_CAP,
  ENGAGEMENT_MAX_POINTS,
  ENGAGEMENT_PRIZES_MAX,
  type GamificationSettings,
} from '@kgc/shared';
import { RESET_PHRASE } from '@/lib/gamification-core';
import { ActionForm, CheckboxField, FormActions, FormBanner, SubmitButton, useFormAction, type FormState } from '../../form';
import { recomputeAction, resetScoresAction, saveGamificationAction } from './actions';

const INITIAL: FormState = {};

/**
 * The settings form (T555). The action table is Whova's flex `.whova-table`,
 * written out here rather than taken from `ui.tsx`, which must not be pulled
 * into a client bundle (see the note at the top of `form.tsx`).
 */
export function GamificationForm({ values }: { values: GamificationSettings }) {
  const [state, run] = useFormAction(saveGamificationAction, INITIAL);
  const err = (name: string) => state.fieldErrors?.[name];

  return (
    <ActionForm run={run}>
      <FormBanner state={state} style={{ marginBottom: 16 }} />

      <CheckboxField
        name="enabled"
        label={<strong>Gamification is on</strong>}
        description="When on, attendees earn points and see the leaderboard in the app. When off, the leaderboard is hidden."
        defaultChecked={values.enabled}
      />

      <h3 className="section-header" style={{ marginTop: 24 }}>
        Points
      </h3>
      <p className="body-2">
        Leave a box empty to use the default. A daily limit is how many times an action earns points in one day.
      </p>
      <div className="whova-table-wrapper">
        <div className="whova-table read-across-sm" role="table">
          <div className="whova-table-head" role="rowgroup">
            <div className="whova-table-row" role="row">
              <div className="whova-table-header cell-fill" role="columnheader">
                Action
              </div>
              <div className="whova-table-header cell-sm" role="columnheader">
                Points
              </div>
              <div className="whova-table-header cell-sm" role="columnheader">
                Daily limit
              </div>
            </div>
          </div>
          <div className="whova-table-body" role="rowgroup">
            {ENGAGEMENT_ACTIONS.map((a) => (
              <div className="whova-table-row" role="row" key={a.key}>
                <div className="whova-table-cell cell-fill" role="cell">
                  {a.label}
                  {(err(`points.${a.key}`) || err(`caps.${a.key}`)) && (
                    <div className="whova-form-error-message" style={{ marginTop: 4 }}>
                      {err(`points.${a.key}`) ?? err(`caps.${a.key}`)}
                    </div>
                  )}
                </div>
                <div className="whova-table-cell cell-sm" role="cell">
                  <input
                    className={`whova-text-input${err(`points.${a.key}`) ? ' error' : ''}`}
                    type="number"
                    min={0}
                    max={ENGAGEMENT_MAX_POINTS}
                    step={1}
                    name={`points.${a.key}`}
                    defaultValue={values.points[a.key] ?? a.points}
                    placeholder={String(a.points)}
                    aria-label={`Points for ${a.label}`}
                    style={{ width: 90 }}
                  />
                </div>
                <div className="whova-table-cell cell-sm" role="cell">
                  {a.capKind === 'once' ? (
                    <span className="muted">Once</span>
                  ) : (
                    <input
                      className={`whova-text-input${err(`caps.${a.key}`) ? ' error' : ''}`}
                      type="number"
                      min={0}
                      max={ENGAGEMENT_MAX_CAP}
                      step={1}
                      name={`caps.${a.key}`}
                      defaultValue={values.caps[a.key] ?? a.cap}
                      placeholder={String(a.cap)}
                      aria-label={`Daily limit for ${a.label}`}
                      style={{ width: 90 }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <h3 className="section-header" style={{ marginTop: 24 }}>
        Prizes
      </h3>
      <div className="whova-form-group">
        <label className="whova-form-label" htmlFor="gamification-prizes">
          Shown in the app under the leaderboard
        </label>
        <textarea
          id="gamification-prizes"
          name="prizes"
          className={`whova-text-input${err('prizes') ? ' error' : ''}`}
          rows={4}
          maxLength={ENGAGEMENT_PRIZES_MAX}
          defaultValue={values.prizes}
          placeholder="For example: The top three win a free pass to KGC 2028. Winners are announced at the closing session."
        />
        {err('prizes') && <div className="whova-form-error-message">{err('prizes')}</div>}
      </div>

      <h3 className="section-header" style={{ marginTop: 24 }}>
        Who is on the leaderboard
      </h3>
      <CheckboxField
        name="excludeStaff"
        label="Leave organizers and staff off the leaderboard"
        defaultChecked={values.excludeStaff}
      />
      <CheckboxField name="excludeSpeakers" label="Leave speakers off the leaderboard" defaultChecked={values.excludeSpeakers} />
      <p className="body-2 muted" style={{ marginTop: 8 }}>
        People who opt out in the app, or who are hidden from the attendee list, are never shown. They still see
        their own points.
      </p>

      <FormActions>
        <SubmitButton>Save</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

export function RecomputeButton() {
  const [state, run] = useFormAction(recomputeAction, INITIAL);
  return (
    <ActionForm run={run} style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      <SubmitButton variant="secondary" small pendingLabel="Recomputing…">
        Recompute now
      </SubmitButton>
      {(state.ok || state.error) && <FormBanner state={state} style={{ margin: 0 }} />}
    </ActionForm>
  );
}

export function ResetScoresForm() {
  const [typed, setTyped] = useState('');
  const [state, run] = useFormAction(resetScoresAction, INITIAL, { resetOnSuccess: true, onSuccess: () => setTyped('') });
  const armed = typed.trim().toLowerCase() === RESET_PHRASE;
  return (
    <ActionForm run={run}>
      <FormBanner state={state} style={{ marginBottom: 12 }} />
      <p className="body-2">
        Everything people did before now stops counting and every score starts again from zero. Nothing is deleted
        from Community, Q&amp;A or chat.
      </p>
      <div className="whova-form-group">
        <label className="whova-form-label" htmlFor="reset-confirm">
          <span>
            Type <strong>{RESET_PHRASE}</strong> to confirm
          </span>
        </label>
        <input
          id="reset-confirm"
          name="confirm"
          className="whova-text-input sm"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          style={{ maxWidth: 240 }}
        />
      </div>
      <SubmitButton variant="danger" disabled={!armed} pendingLabel="Resetting…">
        Reset scores
      </SubmitButton>
    </ActionForm>
  );
}
