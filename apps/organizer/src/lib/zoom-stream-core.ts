import { parseStreamSource, parseZoomJoin, type ParsedStream, type ZoomKind } from '@kgc/shared';

/**
 * What saving a stream writes, and where (T540).
 *
 * Pure, so the one property that matters can be tested without Firestore: a
 * Zoom passcode never lands in `sessions/{id}/watch/stream`. That document is
 * readable by every attendee whose ticket covers the stream, so it carries a
 * link with no `pwd`, and `source` (which used to be the pasted string,
 * verbatim) is that same clean link. The meeting number, the passcode and the
 * full join link go to `sessionZoom/{sessionId}`, which has no rules block.
 *
 * Every other provider returns `zoom: null`, and the caller deletes any
 * `sessionZoom` document left from when the session was on Zoom: switching a
 * session to YouTube must not leave a passcode lying about.
 */
export interface ZoomSecretFields {
  meetingNumber: string | null;
  kind: ZoomKind;
  passcode: string;
  joinUrl: string;
}

export type StreamWritePlan =
  | {
      ok: true;
      parsed: ParsedStream;
      /** What goes in `source` on the stream document. */
      source: string;
      zoom: ZoomSecretFields | null;
    }
  | { ok: false; fieldErrors: Record<string, string> };

export function planStreamWrite(input: {
  provider: string;
  source: string;
  meetingId?: string;
  passcode?: string;
}): StreamWritePlan {
  const provider = input.provider.trim();
  const source = input.source.trim();

  if (provider !== 'zoom') {
    const parsed = parseStreamSource(provider, source);
    if (!parsed.ok) return { ok: false, fieldErrors: { source: parsed.error } };
    return { ok: true, parsed: parsed.value, source, zoom: null };
  }

  const join = parseZoomJoin({ link: source, meetingId: input.meetingId, passcode: input.passcode });
  if (!join.ok) {
    // Pin the message to the box it is about.
    const field = /passcode/i.test(join.error)
      ? 'zoomPasscode'
      : /ID box|9 to 11 digits/.test(join.error)
        ? 'zoomMeetingId'
        : 'source';
    return { ok: false, fieldErrors: { [field]: join.error } };
  }

  const z = join.value;
  return {
    ok: true,
    parsed: { provider: 'zoom', watchUrl: z.publicUrl, embedUrl: z.publicUrl, embeddable: false },
    source: z.publicUrl,
    zoom: { meetingNumber: z.meetingNumber, kind: z.kind, passcode: z.passcode, joinUrl: z.joinUrl },
  };
}
