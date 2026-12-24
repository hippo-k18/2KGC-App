import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HCLS_ORGANIZERS, initials, linkLabel } from './hcls-organizers';

describe('HCLS organizers (T381)', () => {
  it('lists the organizers in the order they were given', () => {
    expect(HCLS_ORGANIZERS.map((o) => o.name)).toEqual([
      'Helena Deus',
      'Tom Plasterer',
      'Deborah McGuinness',
      'Jamie McCusker',
      'Ted Slater',
      'Analee Etheredge',
      'Eric Little',
    ]);
  });

  it('uses exactly the verified links', () => {
    expect(Object.fromEntries(HCLS_ORGANIZERS.map((o) => [o.name, o.link]))).toEqual({
      'Helena Deus': 'https://www.linkedin.com/in/helenadeus/',
      'Tom Plasterer': 'https://www.linkedin.com/in/tplasterer',
      'Deborah McGuinness': 'https://en.wikipedia.org/wiki/Deborah_McGuinness',
      'Jamie McCusker': 'https://www.linkedin.com/in/jpmccu',
      'Ted Slater': 'https://www.linkedin.com/in/tedslater',
      'Analee Etheredge': 'https://www.linkedin.com/in/aetheredge/',
      'Eric Little': 'https://www.linkedin.com/in/eric-little-71b2a0b/',
    });
  });

  it('shows no out-of-date affiliation for Tom Plasterer', () => {
    expect(HCLS_ORGANIZERS.find((o) => o.name === 'Tom Plasterer')?.affiliation).toBeNull();
  });

  it('names the site each link goes to', () => {
    expect(linkLabel('https://www.linkedin.com/in/tedslater')).toBe('LinkedIn');
    expect(linkLabel('https://en.wikipedia.org/wiki/Deborah_McGuinness')).toBe('Wikipedia');
    expect(linkLabel('https://example.org/x')).toBe('Profile');
  });

  it('gives every organizer a photo that exists under public/ (T414)', () => {
    for (const o of HCLS_ORGANIZERS) {
      expect(o.photo, o.name).toMatch(/^\/kgc\//);
      expect(existsSync(join(__dirname, '../../public', o.photo ?? '')), o.name).toBe(true);
    }
    expect(HCLS_ORGANIZERS.find((o) => o.name === 'Analee Etheredge')?.photo).toBe(
      '/kgc/organizers/analee-etheredge.webp',
    );
    // The newer photo and employer she sent (T607), not the old past-speaker ones.
    const jamie = HCLS_ORGANIZERS.find((o) => o.name === 'Jamie McCusker');
    expect(jamie?.photo).toBe('/kgc/organizers/jamie-mccusker.webp');
    expect(jamie?.affiliation).toBe('Genpact');
    // The colour photo he sent (T439), not the black and white speaker one.
    expect(HCLS_ORGANIZERS.find((o) => o.name === 'Ted Slater')?.photo).toBe(
      '/kgc/organizers/ted-slater.webp',
    );
  });

  it('makes initials for the avatar', () => {
    expect(initials('Analee Etheredge')).toBe('AE');
  });
});
