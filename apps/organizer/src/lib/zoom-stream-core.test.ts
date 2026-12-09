import { carriesZoomPasscode } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { planStreamWrite } from './zoom-stream-core';

describe('planStreamWrite (T540)', () => {
  it('keeps a Zoom passcode out of everything the stream document stores', () => {
    const plan = planStreamWrite({
      provider: 'zoom',
      source: 'https://kgc.zoom.us/j/85012345678?pwd=EncodedTok.1',
      passcode: 'a1B2c3',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const clientVisible = JSON.stringify({ ...plan.parsed, source: plan.source });
    expect(carriesZoomPasscode(clientVisible)).toBe(false);
    expect(clientVisible).not.toContain('a1B2c3');
    expect(clientVisible).not.toContain('EncodedTok');
    expect(plan.zoom).toEqual({
      meetingNumber: '85012345678',
      kind: 'meeting',
      passcode: 'a1B2c3',
      joinUrl: 'https://kgc.zoom.us/j/85012345678?pwd=EncodedTok.1',
    });
  });

  it('takes an ID and passcode with no link', () => {
    const plan = planStreamWrite({ provider: 'zoom', source: '', meetingId: '850 1234 5678', passcode: 'x' });
    expect(plan.ok && plan.source).toBe('https://zoom.us/j/85012345678');
  });

  it('pins each error to its own box', () => {
    const a = planStreamWrite({ provider: 'zoom', source: '', meetingId: '12' });
    expect(!a.ok && a.fieldErrors.zoomMeetingId).toBeTruthy();
    const b = planStreamWrite({ provider: 'zoom', source: '', meetingId: '123456789', passcode: 'bad space' });
    expect(!b.ok && b.fieldErrors.zoomPasscode).toBeTruthy();
    const c = planStreamWrite({ provider: 'zoom', source: 'https://example.com/j/123456789' });
    expect(!c.ok && c.fieldErrors.source).toBeTruthy();
  });

  it('writes no Zoom document for YouTube, so the caller clears any old one', () => {
    const plan = planStreamWrite({ provider: 'youtube', source: 'https://youtu.be/W2R83qKWSfo' });
    expect(plan.ok && plan.zoom).toBeNull();
  });
});
