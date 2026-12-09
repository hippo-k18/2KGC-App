import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEAM_ROLES, canOpen } from './team-core';
import { IMPLEMENTED, OURS, ROUTES, resolve } from './nav';
import {
  APP_FEEDBACK_NAV_PATH,
  APP_FEEDBACK_PATH,
  IMAGE_CSP,
  IMAGE_ROUTE_SOURCE,
  UNKNOWN_SENDER,
  countByStatus,
  expectedImagePath,
  feedbackAccess,
  imageHref,
  isFeedbackId,
  isPng,
  listHref,
  parseFeedbackFilter,
  parsePage,
  feedbackSender,
  senderName,
  toFeedbackRow,
} from './app-feedback-core';

const ID = 'AbCdEfGhIjKlMnOpQrSt';

describe('App Feedback access (T481)', () => {
  it('is owner only: no team role opens it', () => {
    expect(feedbackAccess(['owner'])).toBe(200);
    for (const role of TEAM_ROLES.filter((r) => r !== 'owner')) {
      expect(feedbackAccess([role]), role).toBe(403);
      expect(canOpen([role], `${APP_FEEDBACK_NAV_PATH}/${ID}/image`), role).toBe(false);
    }
    expect(feedbackAccess(null)).toBe(401);
  });

  it('is a real screen under Moderator Tools, marked as ours', () => {
    expect(resolve(APP_FEEDBACK_NAV_PATH.split('/'))?.implemented).toBe(true);
    expect(IMPLEMENTED.has(APP_FEEDBACK_NAV_PATH)).toBe(true);
    expect(OURS.has(APP_FEEDBACK_NAV_PATH)).toBe(true);
    expect(ROUTES.appFeedback).toBe(APP_FEEDBACK_PATH);
  });
});

describe('App Feedback filters and links', () => {
  it('reads the status filter and page from the address', () => {
    expect(parseFeedbackFilter('new')).toBe('new');
    expect(parseFeedbackFilter(['done', 'new'])).toBe('done');
    expect(parseFeedbackFilter('built')).toBeUndefined();
    expect(parseFeedbackFilter(undefined)).toBeUndefined();
    expect(parsePage('3')).toBe(3);
    expect(parsePage('0')).toBe(1);
    expect(parsePage('1.5')).toBe(1);
    expect(parsePage('x')).toBe(1);
  });

  it('sends the status buttons back to the same tab and page', () => {
    expect(listHref(undefined)).toBe(APP_FEEDBACK_PATH);
    expect(listHref('new')).toBe(`${APP_FEEDBACK_PATH}?status=new`);
    expect(listHref('done', 2)).toBe(`${APP_FEEDBACK_PATH}?status=done&page=2`);
    expect(imageHref(ID)).toBe(`${APP_FEEDBACK_PATH}/${ID}/image`);
  });

  it('accepts only a 20-character auto id', () => {
    expect(isFeedbackId(ID)).toBe(true);
    expect(isFeedbackId('short')).toBe(false);
    expect(isFeedbackId(`${ID}x`)).toBe(false);
    expect(isFeedbackId('AbCdEfGhIjKlMnOpQr/.')).toBe(false);
    expect(isFeedbackId(42)).toBe(false);
  });
});

describe('App Feedback image path', () => {
  it('reads only feedback/{uid}/{id}.png', () => {
    expect(expectedImagePath(ID, 'uid_1', `feedback/uid_1/${ID}.png`)).toBe(`feedback/uid_1/${ID}.png`);
    expect(expectedImagePath(ID, 'uid_1', `feedback/uid_2/${ID}.png`)).toBeNull();
    expect(expectedImagePath(ID, 'uid_1', `change-requests/${ID}/shot-1.png`)).toBeNull();
    expect(expectedImagePath(ID, '../x', `feedback/../x/${ID}.png`)).toBeNull();
    expect(expectedImagePath('bad', 'uid_1', 'feedback/uid_1/bad.png')).toBeNull();
    expect(expectedImagePath(ID, undefined, `feedback/undefined/${ID}.png`)).toBeNull();
  });

  it('serves only PNG bytes', () => {
    expect(isPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(true);
    expect(isPng(new TextEncoder().encode('<svg onload=alert(1)>'))).toBe(false);
    expect(isPng(new Uint8Array([0x89, 0x50]))).toBe(false);
  });

  it('pins the image CSP in next.config, after the global rule', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const config = readFileSync(path.join(here, '../../next.config.ts'), 'utf8');
    expect(config).toContain(`source: '${IMAGE_ROUTE_SOURCE}'`);
    const entry = config.slice(config.indexOf(IMAGE_ROUTE_SOURCE));
    expect(entry.slice(0, 200)).toContain(`value: "${IMAGE_CSP}"`);
    expect(config.indexOf(IMAGE_ROUTE_SOURCE)).toBeGreaterThan(config.indexOf("source: '/:path*'"));
  });
});

describe('App Feedback rows', () => {
  it('names the sender from the profile, then the directory, then says unknown', () => {
    expect(senderName({ name: ' Ada ' }, { name: 'Ada D' })).toBe('Ada');
    expect(senderName({ name: '' }, { name: 'Ada D' })).toBe('Ada D');
    expect(senderName(undefined, undefined)).toBe(UNKNOWN_SENDER);
    expect(senderName({ name: 7 }, {})).toBe(UNKNOWN_SENDER);
  });

  it('maps a stored document, tolerating odd fields', () => {
    const row = toFeedbackRow(
      ID,
      {
        uid: 'u1', comment: 'Button cut off', screen: '/agenda/abc', deviceModel: 'Pixel 9', os: 'android',
        osVersion: 15, appVersion: '1.0.0', buildNumber: 3, status: 'done', updatedBy: 'owner@x.com',
      },
      'Ada',
      1000,
    );
    expect(row).toEqual({
      id: ID, uid: 'u1', sender: 'Ada', comment: 'Button cut off', screen: '/agenda/abc',
      device: 'Pixel 9, Android 15', version: '1.0.0 (3)', status: 'done', createdAtMs: 1000, updatedBy: 'owner@x.com',
      hasImage: true,
    });
    const odd = toFeedbackRow(ID, { status: 'weird', os: 'ios', osVersion: '27.0' }, UNKNOWN_SENDER, 0);
    expect(odd.status).toBe('new');
    expect(odd.screen).toBe('/');
    expect(odd.device).toBe('iOS 27.0');
    expect(odd.version).toBe('');
  });

  it('demo feedback (T512): no screenshot, and the name the tester typed', () => {
    const demo = { uid: 'demoU', comment: 'hi', os: 'ios', imagePath: '', senderName: ' Min Park ' };
    const row = toFeedbackRow(ID, demo, 'Preview Account', 0);
    expect(row.sender).toBe('Min Park (demo account)');
    expect(row.hasImage).toBe(false);
    expect(feedbackSender({ ...demo, senderName: '' }, 'Preview Account')).toBe('Demo account');
    expect(feedbackSender({ ...demo, senderName: 7 }, 'Preview Account')).toBe('Demo account');
    // Only an empty imagePath marks it: a name on an ordinary report is ignored.
    expect(feedbackSender({ imagePath: `feedback/u1/${ID}.png`, senderName: 'Someone else' }, 'Ada')).toBe('Ada');
    expect(toFeedbackRow(ID, { os: 'ios' }, 'Ada', 0).hasImage).toBe(true);
  });

  it('counts by status', () => {
    expect(countByStatus([{ status: 'new' }, { status: 'done' }, { status: 'new' }])).toEqual({ new: 2, done: 1 });
  });
});
