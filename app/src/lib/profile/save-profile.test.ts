import { deleteField } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';

import { socialWrite } from './save-profile';

/**
 * The `social` merge write (T509). Under `merge` a nested map merges key by
 * key, so a cleared link has to be a delete, never a missing key (gotcha 9).
 */
describe('socialWrite', () => {
  it('stores what was typed in the canonical form', () => {
    const { field, links } = socialWrite('linkedin.com/in/ada-l/', '@ada_l');
    expect(links).toEqual({ linkedin: 'https://www.linkedin.com/in/ada-l', x: 'https://x.com/ada_l' });
    expect(field).toEqual({ linkedin: 'https://www.linkedin.com/in/ada-l', x: 'https://x.com/ada_l' });
  });

  it('names a cleared link as a delete, so the old one really goes', () => {
    const { field, links } = socialWrite('ada-l', '  ');
    expect(links).toEqual({ linkedin: 'https://www.linkedin.com/in/ada-l' });
    expect(field).toEqual({ linkedin: 'https://www.linkedin.com/in/ada-l', x: deleteField() });
  });

  it('deletes the whole map when both are empty', () => {
    const { field, links } = socialWrite('', '');
    expect(links).toEqual({});
    expect(field).toEqual(deleteField());
  });

  it('refuses an invalid link rather than saving it', () => {
    expect(() => socialWrite('https://evil.example/in/a', '')).toThrow();
    expect(() => socialWrite('', 'javascript:alert(1)')).toThrow();
  });
});
