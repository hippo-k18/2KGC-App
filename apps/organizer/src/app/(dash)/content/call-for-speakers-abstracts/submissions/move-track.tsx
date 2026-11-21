'use client';

import { useActionState } from 'react';
import { FormBanner, SubmitButton, type FormState } from '../../../form';
import { moveTrackAction } from './actions';

/**
 * Move this submission to another track (T444), or on a call with no tracks
 * to another session type (T446). Shown to owners and the program chair only;
 * the action checks the role again.
 */
export function MoveTrackForm({
  submissionId,
  current,
  tracks,
  field = 'trackId',
}: {
  submissionId: string;
  current?: string;
  tracks: { id: string; name: string }[];
  /** `sessionType` on a call that does not ask for a track, where the type is the track (T446). */
  field?: 'trackId' | 'sessionType';
}) {
  const [state, action] = useActionState<FormState, FormData>(moveTrackAction, {});
  const others = tracks.filter((t) => t.id !== current);
  if (others.length === 0) return null;
  return (
    <details style={{ marginTop: 6 }} data-move-track>
      <summary className="linkish" style={{ cursor: 'pointer', listStyle: 'none' }}>
        Move to another track
      </summary>
      <form action={action} style={{ alignItems: 'flex-end', display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <FormBanner state={state} style={{ flexBasis: '100%' }} />
        <input type="hidden" name="submissionId" value={submissionId} />
        <label className="whova-form-label" style={{ flexBasis: '100%', margin: 0 }} htmlFor={`move-${submissionId}`}>
          New track
        </label>
        <select id={`move-${submissionId}`} name={field} className="whova-text-input" defaultValue="" required>
          <option value="" disabled>
            Choose a track
          </option>
          {others.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <SubmitButton small pendingLabel="Moving…">
          Move
        </SubmitButton>
      </form>
    </details>
  );
}
