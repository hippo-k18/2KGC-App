import { describe, expect, it } from 'vitest';

import { meetingIsOver, planZoomJoin, sdkSucceeded, signaturePath } from './join-core';

const OK = {
  status: 200,
  body: {
    sdkKey: 'key', signature: 'sig', meetingNumber: '85012345678', passcode: 'a1B2c3',
    displayName: 'Ada Lovelace', kind: 'meeting', joinUrl: 'https://zoom.us/j/85012345678?pwd=t',
  },
};
const STREAM = 'https://zoom.us/j/85012345678';

describe('planZoomJoin', () => {
  it('joins in the app when the SDK is there', () => {
    const p = planZoomJoin(OK, { sdkAvailable: true, fallbackUrl: STREAM });
    expect(p).toMatchObject({ kind: 'sdk', meetingNumber: '85012345678', passcode: 'a1B2c3', userName: 'Ada Lovelace' });
    // Zoom can still turn the join down on the phone; the button then offers the link.
    expect(p.kind === 'sdk' && p.openUrl).toMatch(/^https:\/\//);
  });

  it('prefers the name on this phone’s profile', () => {
    const p = planZoomJoin(OK, { sdkAvailable: true, fallbackUrl: STREAM, profileName: 'Ada L.' });
    expect(p.kind === 'sdk' && p.userName).toBe('Ada L.');
  });

  it('opens Zoom with the passcode in Expo Go or on the web', () => {
    expect(planZoomJoin(OK, { sdkAvailable: false, fallbackUrl: STREAM })).toEqual({
      kind: 'open', url: 'https://zoom.us/j/85012345678?pwd=t',
    });
  });

  it('opens Zoom when the server has no keys (503)', () => {
    const p = planZoomJoin(
      { status: 503, body: { error: 'not-configured', joinUrl: 'https://zoom.us/j/1234567890?pwd=x' } },
      { sdkAvailable: true, fallbackUrl: STREAM },
    );
    expect(p).toEqual({ kind: 'open', url: 'https://zoom.us/j/1234567890?pwd=x' });
  });

  it('opens Zoom for a link with no meeting number (409)', () => {
    const p = planZoomJoin({ status: 409, body: { joinUrl: 'https://zoom.us/my/kgc' } }, { sdkAvailable: true, fallbackUrl: null });
    expect(p).toEqual({ kind: 'open', url: 'https://zoom.us/my/kgc' });
  });

  it('says why on a refusal and opens nothing', () => {
    for (const status of [401, 403, 404, 429]) {
      const p = planZoomJoin({ status, body: { message: 'No.' } }, { sdkAvailable: true, fallbackUrl: STREAM });
      expect(p).toEqual({ kind: 'refused', message: 'No.' });
    }
  });

  it('falls back to the stream link when the server cannot be reached', () => {
    expect(planZoomJoin({ status: 0, body: {} }, { sdkAvailable: true, fallbackUrl: STREAM })).toEqual({ kind: 'open', url: STREAM });
    expect(planZoomJoin({ status: 0, body: {} }, { sdkAvailable: true, fallbackUrl: null }).kind).toBe('refused');
  });

  it('never opens a non-https link the server or the document carried', () => {
    const p = planZoomJoin({ status: 503, body: { joinUrl: 'javascript:alert(1)' } }, { sdkAvailable: true, fallbackUrl: 'zoommtg://x' });
    expect(p.kind).toBe('refused');
  });

  it('will not hand the SDK a malformed meeting number', () => {
    const p = planZoomJoin({ ...OK, body: { ...OK.body, meetingNumber: '12' } }, { sdkAvailable: true, fallbackUrl: STREAM });
    expect(p.kind).toBe('open');
  });
});

describe('SDK result codes', () => {
  it('reads both platforms', () => {
    expect(sdkSucceeded('MobileRTCAuthError_Success')).toBe(true);
    expect(sdkSucceeded('MobileRTCMeetError_Success')).toBe(true);
    expect(sdkSucceeded('ZOOM_ERROR_SUCCESS')).toBe(true);
    expect(sdkSucceeded('MobileRTCAuthError_KeyOrSecretWrong')).toBe(false);
    expect(meetingIsOver('MobileRTCMeetingState_Ended')).toBe(true);
    expect(meetingIsOver('MobileRTCMeetingState_InMeeting')).toBe(false);
  });

  it('uses the demo route for the demo', () => {
    expect(signaturePath(true)).toBe('/api/demo/zoom/signature');
    expect(signaturePath(false)).toBe('/api/zoom/signature');
  });
});
