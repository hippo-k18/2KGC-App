import { setQaAutoApproveAction } from './actions';

/**
 * Turns "Approve questions automatically" on or off for one session (T597).
 * On the Session Q&A Manager and in the session editor; one audited action.
 */
export function AutoApproveSwitch({
  sessionId,
  on,
  compact = false,
}: {
  sessionId: string;
  on: boolean;
  /** A bare On/Off link for a table cell, like the Q&A and Polls columns. */
  compact?: boolean;
}) {
  return (
    <form action={setQaAutoApproveAction}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="on" value={on ? 'false' : 'true'} />
      {compact ? (
        <button
          type="submit"
          aria-label={on ? 'Turn off automatic approval' : 'Turn on automatic approval'}
          style={{
            background: 'none',
            border: 0,
            color: on ? 'var(--ok, #2e7d32)' : 'var(--muted)',
            cursor: 'pointer',
            fontSize: 12,
            padding: 0,
          }}
        >
          {on ? 'On' : 'Off'}
        </button>
      ) : (
        <button type="submit" className={`whova-btn-main small${on ? ' secondary' : ''}`}>
          {on ? 'Turn off' : 'Turn on'}
        </button>
      )}
    </form>
  );
}
