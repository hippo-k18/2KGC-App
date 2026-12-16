import { describe, expect, it } from 'vitest';

import { adminSettingsSavedSentence } from './admin-settings-core';

describe('adminSettingsSavedSentence', () => {
  const on = { listVisible: true, contactSharing: true, messaging: true };

  it('says everything works when all three are on', () => {
    expect(adminSettingsSavedSentence(on)).toBe(
      'Saved. Attendees can browse the attendee list, swap contact details and message each other.',
    );
  });

  it('names only what is off', () => {
    const list = adminSettingsSavedSentence({ ...on, listVisible: false });
    expect(list).toContain('attendee list is hidden');
    expect(list).not.toContain('Contact sharing');
    expect(list).not.toContain('Messaging');

    const contacts = adminSettingsSavedSentence({ ...on, contactSharing: false });
    expect(contacts).toContain('Contact sharing is off');
    expect(contacts).not.toContain('attendee list');
  });

  it('names all three when all are off, with no dashes', () => {
    const all = adminSettingsSavedSentence({ listVisible: false, contactSharing: false, messaging: false });
    expect(all).toContain('attendee list is hidden');
    expect(all).toContain('Contact sharing is off');
    expect(all).toContain('Messaging is off');
    expect(all).not.toMatch(/[–—]/);
  });
});
