import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { OverLimitWarning } from '../app/(dash)/content/call-for-speakers-abstracts/reviewers/over-limit';

/**
 * T595 (T586 advisory 4): the "Assign past their limit" box is HTML-required
 * while the warning shows, so the browser will not submit without it. The
 * server refusal stays (`tests/cfa/committee-load.test.ts`).
 */
const overLimitInput = (html: string) => /<input[^>]*name="overLimit"[^>]*>/.exec(html)?.[0] ?? '';

describe('OverLimitWarning', () => {
  it('shows a required box for a reviewer at their limit', () => {
    const html = renderToStaticMarkup(
      <OverLimitWarning reviewer={{ id: 'r1', name: 'Rex Review', assignedCount: 2, maxAssignments: 2 }} />,
    );
    expect(html).toContain('Assign past their limit');
    expect(overLimitInput(html)).toContain('required=""');
  });

  it('shows the box, required, for a refusal from the server too', () => {
    const html = renderToStaticMarkup(
      <OverLimitWarning
        reviewer={{ id: 'r1', name: 'Rex Review', assignedCount: 1, maxAssignments: 2 }}
        serverWarning="Rex Review already has 2 submissions and said they would take 2."
      />,
    );
    expect(overLimitInput(html)).toContain('required=""');
  });

  it('shows nothing under the limit', () => {
    expect(
      renderToStaticMarkup(
        <OverLimitWarning reviewer={{ id: 'r1', name: 'Rex Review', assignedCount: 1, maxAssignments: 2 }} />,
      ),
    ).toBe('');
  });
});
