import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HclsAttend } from './hcls-attend';

/** T583: the HCLS page points people at the Workshops ticket and All Access. */
describe('HclsAttend', () => {
  it('names the day and links both tickets to their checkout while sales are open', () => {
    const html = renderToStaticMarkup(createElement(HclsAttend, { salesOpen: true }));
    expect(html).toContain('The symposium is on Tuesday, May 4.');
    expect(html).toContain('href="/tickets/checkout?tier=workshops"');
    expect(html).toContain('href="/tickets/checkout?tier=all-access"');
    expect(html).toMatch(/>Workshops<\/a> ticket, and with <a[^>]*>All Access<\/a>\./);
    expect(html).not.toMatch(/—/);
  });

  it('keeps the names and drops the links when sales are closed', () => {
    const html = renderToStaticMarkup(createElement(HclsAttend, { salesOpen: false }));
    expect(html).not.toContain('<a');
    expect(html).toContain('It comes with the Workshops ticket, and with All Access.');
  });
});
