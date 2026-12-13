import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The emulator ignores `firestore.indexes.json`, so a query the real project
 * refuses passes every local run. T539: `limitToLast` is sent to the server as
 * the reversed query, so the two `limitToLast` queries in the app need
 * DESCENDING indexes, and both real projects answered `failed-precondition`
 * ("Could not load the replies to this topic", "Could not load this
 * conversation"). These pin the indexes those queries need.
 */
interface Field {
  fieldPath: string;
  order?: string;
  arrayConfig?: string;
}
interface Index {
  collectionGroup: string;
  queryScope: string;
  fields: Field[];
}
interface Override {
  collectionGroup: string;
  fieldPath: string;
  indexes: { queryScope: string; order?: string }[];
}

const file = JSON.parse(readFileSync(join(__dirname, '../../../../firestore.indexes.json'), 'utf8')) as {
  indexes: Index[];
  fieldOverrides: Override[];
};

function hasComposite(group: string, fields: [string, string][]): boolean {
  return file.indexes.some(
    (i) =>
      i.collectionGroup === group &&
      i.queryScope === 'COLLECTION' &&
      i.fields.length === fields.length &&
      i.fields.every((f, n) => f.fieldPath === fields[n][0] && f.order === fields[n][1]),
  );
}

describe('indexes the app queries need (T539)', () => {
  it('replies: status == visible, createdAt asc, limitToLast runs as createdAt DESC', () => {
    expect(hasComposite('replies', [['status', 'ASCENDING'], ['createdAt', 'DESCENDING']])).toBe(true);
    // The reply count and any forward page still use the ascending one.
    expect(hasComposite('replies', [['status', 'ASCENDING'], ['createdAt', 'ASCENDING']])).toBe(true);
  });

  it('messages: sentAt asc with limitToLast runs as sentAt DESC', () => {
    const o = file.fieldOverrides.find((f) => f.collectionGroup === 'messages' && f.fieldPath === 'sentAt');
    // No override at all means both directions are on by default.
    if (!o) return;
    const orders = o.indexes.filter((i) => i.queryScope === 'COLLECTION').map((i) => i.order);
    expect(orders).toContain('ASCENDING');
    expect(orders).toContain('DESCENDING');
  });
});

describe('session chat (T555)', () => {
  it('has (hidden, createdAt DESC) for the chat listener', () => {
    expect(
      hasComposite('chat', [
        ['hidden', 'ASCENDING'],
        ['createdAt', 'DESCENDING'],
      ]),
    ).toBe(true);
  });
});
