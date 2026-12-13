'use client';

import { useState } from 'react';
import { ActionForm, FormBanner, SubmitButton, useFormAction, type FormState } from '../../../form';
import { refreshSponsorStatsAction, shareReportAction } from './report-actions';

/** "Refresh now" beside "Last updated". */
export function RefreshStats({ sponsorId }: { sponsorId: string }) {
  const [state, run] = useFormAction<FormState>(refreshSponsorStatsAction, {});
  return (
    <ActionForm run={run} style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <input type="hidden" name="sponsorId" value={sponsorId} />
      <SubmitButton small variant="secondary" pendingLabel="Refreshing…">
        Refresh now
      </SubmitButton>
      {state.error || state.message ? <FormBanner state={state} /> : null}
    </ActionForm>
  );
}

/**
 * The share link: make one, copy it, open it as a PDF, turn it off. One link
 * per sponsor; making a new one stops the old.
 */
export function ShareReport({ sponsorId, link }: { sponsorId: string; link: { url: string; createdAt?: string } | null }) {
  const [state, run] = useFormAction<FormState>(shareReportAction, {});
  const [copied, setCopied] = useState(false);

  return (
    <ActionForm run={run}>
      <input type="hidden" name="sponsorId" value={sponsorId} />
      <FormBanner state={state} />
      {link ? (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input
              readOnly
              value={link.url}
              className="whova-input"
              style={{ flex: 1, fontSize: 12 }}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Report link"
            />
            <button
              type="button"
              className="whova-btn-main secondary small"
              onClick={() => {
                void navigator.clipboard?.writeText(link.url).then(() => setCopied(true));
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
            <a className="whova-btn-main secondary small" href={`${link.url}?print=1`} target="_blank" rel="noreferrer">
              Open as PDF
            </a>
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            Anybody with this link sees this sponsor&rsquo;s report and nothing else.
            {link.createdAt ? ` Made ${link.createdAt.slice(0, 10)}.` : ''}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <SubmitButton small variant="secondary" name="turn" value="new" pendingLabel="Working…">
              Make a new link
            </SubmitButton>
            <SubmitButton small variant="danger" name="turn" value="off" pendingLabel="Working…">
              Turn off link
            </SubmitButton>
          </div>
        </>
      ) : (
        <SubmitButton small name="turn" value="on" pendingLabel="Creating…">
          Create share link
        </SubmitButton>
      )}
    </ActionForm>
  );
}
