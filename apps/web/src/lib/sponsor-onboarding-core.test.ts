import { describe, expect, it } from 'vitest';

import { MAX_LOGO_BYTES, logoPath, logoProblem, readDraftForm, sniffLogoType } from './sponsor-onboarding-core';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const GIF = new TextEncoder().encode('GIF89a......');
const WEBP = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe('readDraftForm', () => {
  it('reads the eight form fields and nothing else', () => {
    const fd = new FormData();
    fd.set('name', 'Acme');
    fd.set('description', 'We make graphs.');
    fd.set('website', 'acme.com');
    fd.set('links', 'LinkedIn, https://linkedin.com/company/acme');
    fd.set('wantsBooth', 'on');
    fd.set('boothNeeds', 'Power');
    fd.set('staff', 'Ana Diaz, ana@acme.com');
    fd.set('sessionTitle', 'Graphs at scale');
    fd.set('sponsorId', 'globex');
    fd.set('tier', 'platinum');
    fd.set('status', 'approved');
    fd.set('logoURL', 'https://evil.example/logo.png');

    const form = readDraftForm(fd);
    expect(Object.keys(form).sort()).toEqual(
      ['boothNeeds', 'description', 'links', 'name', 'sessionTitle', 'staff', 'wantsBooth', 'website'],
    );
    expect(form.wantsBooth).toBe(true);
    expect(form.name).toBe('Acme');
  });

  it('treats a missing or non-text field as empty, and an unticked box as no', () => {
    const fd = new FormData();
    fd.set('name', new Blob(['x']));
    const form = readDraftForm(fd);
    expect(form.name).toBe('');
    expect(form.description).toBe('');
    expect(form.wantsBooth).toBe(false);
  });

  it('cuts an oversized field before it reaches the validator', () => {
    const fd = new FormData();
    fd.set('description', 'x'.repeat(50_000));
    expect(readDraftForm(fd).description.length).toBe(10_000);
  });
});

describe('sniffLogoType', () => {
  it('knows the four image types from their bytes', () => {
    expect(sniffLogoType(PNG)).toBe('image/png');
    expect(sniffLogoType(JPEG)).toBe('image/jpeg');
    expect(sniffLogoType(GIF)).toBe('image/gif');
    expect(sniffLogoType(WEBP)).toBe('image/webp');
  });

  it('refuses SVG and anything else, whatever the file was called', () => {
    expect(sniffLogoType(SVG)).toBeUndefined();
    expect(sniffLogoType(new TextEncoder().encode('%PDF-1.7'))).toBeUndefined();
    expect(sniffLogoType(new Uint8Array())).toBeUndefined();
  });
});

describe('logoProblem', () => {
  it('passes a small real image', () => {
    expect(logoProblem(PNG.length, PNG)).toBeNull();
  });

  it('refuses an empty file, an oversized one and a non-image', () => {
    expect(logoProblem(0, new Uint8Array())).toMatch(/empty/);
    expect(logoProblem(MAX_LOGO_BYTES + 1, null)).toMatch(/limit is 2 MB/);
    expect(logoProblem(SVG.length, SVG)).toMatch(/not a PNG/);
  });
});

describe('logoPath', () => {
  it('puts the logo in the invite folder', () => {
    expect(logoPath('inv-acme_1', 'image/webp')).toBe('sponsorInvites/inv-acme_1/logo.webp');
  });

  it('refuses an id that could leave the folder', () => {
    expect(() => logoPath('../sponsors/acme', 'image/png')).toThrow();
    expect(() => logoPath('', 'image/png')).toThrow();
  });
});
