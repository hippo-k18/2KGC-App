import { describe, expect, it } from 'vitest';

import { deviceIdFrom, hrefFromNotificationData, shouldAsk, tokenFields } from './push-core';

const APNS = 'ab'.repeat(32);

describe('deviceIdFrom', () => {
  it('is 32 hex characters, a valid device id', () => {
    const id = deviceIdFrom(new Uint8Array(16).fill(255));
    expect(id).toBe('f'.repeat(32));
    expect(deviceIdFrom([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('shouldAsk', () => {
  it('asks once, only when iOS has not', () => {
    expect(shouldAsk('undetermined', false)).toBe(true);
    expect(shouldAsk('undetermined', true)).toBe(false);
    expect(shouldAsk('denied', false)).toBe(false);
    expect(shouldAsk('granted', false)).toBe(false);
  });
});

describe('tokenFields', () => {
  const base = { uid: 'u1', deviceId: 'abcdef0123456789', dev: false };
  it('builds an iOS APNs document, production unless a debug build', () => {
    expect(tokenFields({ ...base, platform: 'ios', token: APNS.toUpperCase(), appVersion: '1.0.0 (12)' })).toEqual({
      eventId: 'kgc-2027',
      uid: 'u1',
      deviceId: 'abcdef0123456789',
      platform: 'ios',
      service: 'apns',
      token: APNS,
      apnsEnv: 'production',
      appVersion: '1.0.0 (12)',
    });
    expect(tokenFields({ ...base, dev: true, platform: 'ios', token: APNS })?.apnsEnv).toBe('sandbox');
  });
  it('builds an Android FCM document with no gateway', () => {
    const f = tokenFields({ ...base, platform: 'android', token: 'fcm-token:APA91b_example' });
    expect(f).toMatchObject({ platform: 'android', service: 'fcm' });
    expect(f).not.toHaveProperty('apnsEnv');
  });
  it('refuses web, junk tokens and bad device ids', () => {
    expect(tokenFields({ ...base, platform: 'web', token: APNS })).toBeNull();
    expect(tokenFields({ ...base, platform: 'ios', token: { endpoint: 'x' } })).toBeNull();
    expect(tokenFields({ ...base, platform: 'ios', token: 'nothex' })).toBeNull();
    expect(tokenFields({ ...base, deviceId: 'x', platform: 'ios', token: APNS })).toBeNull();
  });
});

describe('hrefFromNotificationData', () => {
  it('follows our own links and nothing else', () => {
    expect(hrefFromNotificationData({ href: '/agenda/s1' })).toBe('/agenda/s1');
    expect(hrefFromNotificationData({ href: 'https://evil.example' })).toBeNull();
    expect(hrefFromNotificationData({})).toBeNull();
    expect(hrefFromNotificationData(null)).toBeNull();
  });
});
