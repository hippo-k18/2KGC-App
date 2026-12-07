import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { phaseAt, type Phase } from './timeline-core';

const APP = path.resolve(import.meta.dirname, '../../..');
const read = (p: string) => readFileSync(path.join(APP, p), 'utf8');

describe('the Live Activity native files (T528)', () => {
  it('keeps the two copies of KGCActivityAttributes.swift identical', () => {
    // ActivityKit matches the app's activity to the widget by this type, and
    // the two live in separate Swift modules, so a drift fails silently on a
    // phone: the activity starts and nothing draws it.
    expect(read('modules/kgc-live-activity/ios/KGCActivityAttributes.swift')).toBe(
      read('targets/live-activity/KGCActivityAttributes.swift'),
    );
  });

  it('gives the Swift phase exactly the fields of the JS Phase', () => {
    const swift = read('targets/live-activity/KGCActivityAttributes.swift');
    const block = swift.slice(swift.indexOf('struct KGCPhase'), swift.indexOf('public init('));
    const swiftFields = [...block.matchAll(/public var (\w+):/g)].map((m) => m[1]).sort();
    const js: Phase = phaseAt({ day: 'x', source: 'schedule', items: [] }, 0).phase;
    expect(swiftFields).toEqual(Object.keys(js).sort());

    const record = read('modules/kgc-live-activity/ios/KgcLiveActivityModule.swift');
    const recordBlock = record.slice(record.indexOf('struct PhaseRecord'), record.indexOf('var phase: KGCPhase'));
    const recordFields = [...recordBlock.matchAll(/@Field var (\w+):/g)].map((m) => m[1]).sort();
    expect(recordFields).toEqual(swiftFields);
  });
});
