import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FEEDBACK_NAME_MAX, buildFeedbackPayload, cleanFeedbackName } from '@kgc/shared';

const disk = vi.hoisted(() => new Map<string, string>());
const broken = vi.hoisted(() => ({ on: false }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => {
      if (broken.on) throw new Error('disk');
      return disk.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => {
      if (broken.on) throw new Error('disk');
      disk.set(k, v);
    },
    removeItem: async (k: string) => void disk.delete(k),
  },
}));

import { FEEDBACK_NAME_KEY, loadFeedbackName, saveFeedbackName } from './sender-name';

describe('feedback sender name (T512)', () => {
  beforeEach(() => {
    disk.clear();
    broken.on = false;
  });

  it('is empty until one is saved, then remembered', async () => {
    expect(await loadFeedbackName()).toBe('');
    await saveFeedbackName('  Ada Lovelace ');
    expect(disk.get(FEEDBACK_NAME_KEY)).toBe('Ada Lovelace');
    expect(await loadFeedbackName()).toBe('Ada Lovelace');
  });

  it('an empty or blank name forgets the one before', async () => {
    await saveFeedbackName('Ada');
    await saveFeedbackName('   ');
    expect(disk.has(FEEDBACK_NAME_KEY)).toBe(false);
    expect(await loadFeedbackName()).toBe('');
  });

  it('a broken disk never throws', async () => {
    broken.on = true;
    await expect(saveFeedbackName('Ada')).resolves.toBeUndefined();
    await expect(loadFeedbackName()).resolves.toBe('');
  });

  it('cleans what was stored by hand', async () => {
    disk.set(FEEDBACK_NAME_KEY, `Ada\nLovelace${'x'.repeat(200)}`);
    const name = await loadFeedbackName();
    expect(name.startsWith('Ada Lovelace')).toBe(true);
    expect(name.length).toBe(FEEDBACK_NAME_MAX);
  });

  it('cleanFeedbackName: one line, trimmed, capped, emoji kept whole', () => {
    expect(cleanFeedbackName(null)).toBe('');
    expect(cleanFeedbackName(undefined)).toBe('');
    expect(cleanFeedbackName('  Min\tPark  ')).toBe('Min Park');
    expect(cleanFeedbackName('😀'.repeat(100)).length).toBeLessThanOrEqual(FEEDBACK_NAME_MAX);
    expect(Array.from(cleanFeedbackName('😀'.repeat(100))).every((c) => c === '😀')).toBe(true);
  });

  it('the payload carries a name only when there is one', () => {
    const base = {
      id: 'AbCdEfGhIjKlMnOpQrSt', uid: 'demo', comment: 'hi', screen: '/', deviceModel: 'iPhone',
      os: 'ios', osVersion: '27', appVersion: '1.0.0', buildNumber: '7',
    };
    expect(buildFeedbackPayload(base)).not.toHaveProperty('senderName');
    expect(buildFeedbackPayload({ ...base, senderName: '   ' })).not.toHaveProperty('senderName');
    expect(buildFeedbackPayload({ ...base, senderName: ' Min ' }).senderName).toBe('Min');
  });

  it('without an image the path is empty; with one it is the usual path', () => {
    const base = {
      id: 'AbCdEfGhIjKlMnOpQrSt', uid: 'demo', comment: '', screen: '/', deviceModel: '',
      os: 'ios', osVersion: '', appVersion: '', buildNumber: '',
    };
    expect(buildFeedbackPayload({ ...base, withImage: false }).imagePath).toBe('');
    expect(buildFeedbackPayload(base).imagePath).toBe('feedback/demo/AbCdEfGhIjKlMnOpQrSt.png');
  });
});
