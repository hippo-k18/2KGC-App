import { describe, expect, it } from 'vitest';

import {
  leadRowsNewestFirst,
  qualifierField,
  readLeadSettingsForm,
  sponsorLeadsFilename,
  staffAppStatus,
  staffScanSentence,
} from './sponsor-leads-core';

const form = (fields: Record<string, string>) => (k: string) => (k in fields ? fields[k] : null);

describe('readLeadSettingsForm', () => {
  it('reads choice and short-answer questions, keeps ids, assigns new ones, and normalises tags', () => {
    const out = readLeadSettingsForm(
      form({
        q0_id: 'q2',
        q0_label: '  Timeline   to buy ',
        q0_kind: 'choice',
        q0_options: 'This quarter\n\n This year \nJust looking',
        q1_id: '',
        q1_label: 'Use case',
        q1_kind: 'text',
        q1_options: '',
        tags: 'Demo booked, partner ,Partner, , Send pricing',
      }),
    );
    expect(out.fieldErrors).toEqual({});
    expect(out.qualifiers).toEqual([
      { id: 'q2', label: 'Timeline to buy', kind: 'choice', options: ['This quarter', 'This year', 'Just looking'] },
      { id: 'q1', label: 'Use case', kind: 'text' },
    ]);
    expect(out.tags).toEqual(['Demo booked', 'partner', 'Send pricing']);
  });

  it('skips empty slots', () => {
    const out = readLeadSettingsForm(form({ q0_label: '', q0_kind: 'choice', q0_options: '', tags: '' }));
    expect(out).toEqual({ qualifiers: [], tags: [], fieldErrors: {} });
  });

  it('refuses what the normaliser would drop without a word', () => {
    const out = readLeadSettingsForm(
      form({
        q0_label: 'Budget',
        q0_kind: 'choice',
        q0_options: 'Yes',
        q1_label: '',
        q1_kind: 'choice',
        q1_options: 'A\nB',
        q2_label: 'x'.repeat(201),
        q2_kind: 'text',
        q3_label: 'Size',
        q3_kind: 'dropdown',
        q4_label: 'Dupes',
        q4_kind: 'choice',
        q4_options: 'A\na',
        tags: 'y'.repeat(41),
      }),
    );
    expect(Object.keys(out.fieldErrors).sort()).toEqual(
      [
        qualifierField(0, 'options'),
        qualifierField(1, 'label'),
        qualifierField(2, 'label'),
        qualifierField(3, 'kind'),
        qualifierField(4, 'options'),
        'tags',
      ].sort(),
    );
    expect(out.qualifiers).toEqual([]);
  });

  it('refuses more than ten questions and more than ten tags', () => {
    const fields: Record<string, string> = {
      tags: Array.from({ length: 11 }, (_, i) => `t${i}`).join(','),
    };
    for (let i = 0; i < 11; i += 1) {
      fields[qualifierField(i, 'label')] = `Q${i}`;
      fields[qualifierField(i, 'kind')] = 'text';
    }
    const out = readLeadSettingsForm(form(fields));
    expect(out.fieldErrors.qualifiers).toMatch(/Up to 10/);
    expect(out.fieldErrors.tags).toMatch(/Up to 10/);
  });
});

describe('staff app status', () => {
  it('scanning only when the claim lists this sponsor', () => {
    expect(staffAppStatus(null, 'acme')).toBe('none');
    expect(staffAppStatus({ customClaims: { registered: true } }, 'acme')).toBe('account');
    expect(staffAppStatus({ customClaims: { exhibitorStaff: ['other'] } }, 'acme')).toBe('account');
    expect(staffAppStatus({ customClaims: { exhibitorStaff: ['acme', 'other'] } }, 'acme')).toBe('scanning');
  });

  it('says how many can scan', () => {
    expect(staffScanSentence([])).toBe('');
    expect(staffScanSentence(['none', 'account'])).toMatch(/^No staff can scan leads yet/);
    expect(staffScanSentence(['scanning'])).toBe('The one staff member can scan leads in the app.');
    expect(staffScanSentence(['scanning', 'scanning'])).toBe('All 2 staff can scan leads in the app.');
    expect(staffScanSentence(['scanning', 'scanning', 'none'])).toMatch(/^2 of 3 staff can scan leads/);
  });
});

describe('leads order and file name', () => {
  it('newest scan first, undated last', () => {
    const rows = [
      { name: 'B', scannedAtMs: 1 },
      { name: 'A' },
      { name: 'C', scannedAtMs: 5 },
    ];
    expect(leadRowsNewestFirst(rows).map((r) => r.name)).toEqual(['C', 'B', 'A']);
  });

  it('names the file after the sponsor and the day', () => {
    expect(sponsorLeadsFilename('acme', new Date('2026-12-12T10:00:00Z'))).toBe('kgc-leads-acme-2026-12-12.csv');
  });
});
