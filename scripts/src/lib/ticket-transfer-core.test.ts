import { describe, expect, it } from 'vitest';
import { cleanTransferee, deadlineLabel, refusalMessage, transferWindow } from './ticket-transfer-core';

const NY = 'America/New_York';

describe('transferWindow (T567)', () => {
  it('is closed while transfers are switched off, whatever the deadline', () => {
    expect(transferWindow({ transfersEnabled: false, transferDeadline: '' }, new Date(), NY)).toEqual({ open: false, reason: 'off' });
  });

  it('is open with no deadline', () => {
    expect(transferWindow({ transfersEnabled: true, transferDeadline: '' }, new Date('2027-05-06T12:00:00Z'), NY)).toEqual({ open: true });
  });

  it('stays open to the end of the deadline day in the event zone', () => {
    const policy = { transfersEnabled: true, transferDeadline: '2027-04-30' };
    // 23:30 in New York on the 30th is already May 1 in UTC.
    expect(transferWindow(policy, new Date('2027-05-01T03:30:00Z'), NY)).toEqual({ open: true });
    expect(transferWindow(policy, new Date('2027-05-01T04:30:00Z'), NY)).toEqual({ open: false, reason: 'deadline' });
  });

  it('ignores a malformed deadline rather than closing for ever', () => {
    expect(transferWindow({ transfersEnabled: true, transferDeadline: 'soon' }, new Date(), NY)).toEqual({ open: true });
  });
});

describe('cleanTransferee', () => {
  it('trims, folds the address and collapses control characters in the name', () => {
    expect(cleanTransferee({ name: '  Sam\r\nRivera ', email: ' Sam@Example.COM ' }, 'a@b.co')).toEqual({
      ok: true,
      name: 'Sam Rivera',
      email: 'sam@example.com',
    });
  });

  it('refuses a blank name, a bad address and the same address in another case', () => {
    expect(cleanTransferee({ name: ' ', email: 'x@y.co' }, 'a@b.co')).toEqual({ ok: false, reason: 'name' });
    expect(cleanTransferee({ name: 'X', email: 'not-an-address' }, 'a@b.co')).toEqual({ ok: false, reason: 'email' });
    expect(cleanTransferee({ name: 'X', email: 'A@B.CO' }, 'a@b.co')).toEqual({ ok: false, reason: 'same-address' });
    expect(cleanTransferee({ name: 'x'.repeat(121), email: 'x@y.co' }, 'a@b.co')).toEqual({ ok: false, reason: 'name' });
  });

  it('refuses things that are not strings without throwing', () => {
    expect(cleanTransferee({ name: undefined, email: { a: 1 } }, 'a@b.co').ok).toBe(false);
  });
});

describe('wording', () => {
  it('names the deadline in words', () => {
    expect(deadlineLabel('2027-04-30')).toBe('April 30, 2027');
    expect(refusalMessage('deadline', '2027-04-30')).toContain('April 30, 2027');
  });

  it('has no em dash in any refusal', () => {
    for (const r of ['off', 'deadline', 'inactive', 'checked-in', 'same-address', 'name', 'email', 'target-active'] as const) {
      expect(refusalMessage(r)).not.toMatch(/—/);
    }
  });
});
