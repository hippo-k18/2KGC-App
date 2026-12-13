import { setSessionChatAction } from './actions';

/**
 * Turns one session's chat on or off (T555). On Session Chats, in the session
 * editor and on Streaming Setup; the action is the same everywhere and is
 * audited.
 */
export function ChatSwitch({ sessionId, on, small = true }: { sessionId: string; on: boolean; small?: boolean }) {
  return (
    <form action={setSessionChatAction}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="on" value={on ? 'false' : 'true'} />
      <button type="submit" className={`whova-btn-main${small ? ' small' : ''}${on ? ' secondary' : ''}`}>
        {on ? 'Turn chat off' : 'Turn chat on'}
      </button>
    </form>
  );
}
