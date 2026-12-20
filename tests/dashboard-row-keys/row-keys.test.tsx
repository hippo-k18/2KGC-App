/**
 * T619: dashboard tables keyed rows by position, so state inside a row (an open
 * confirm, typed text, a tick) stayed at its place in the list when a row above
 * it was removed or moved, and then belonged to another record. The worst was
 * the reviewers rubric: after a Move, an open Edit panel saved its typed text
 * to the other criterion, and its Remove had no confirm.
 *
 * These pin three things: the table keeps a row's DOM with its record; every
 * table that had the bug passes record ids; and the rubric form holds the
 * version it was opened at and asks before it removes.
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const saved: FormData[] = [];
const decided: FormData[] = [];
vi.mock('@/app/(dash)/content/call-for-speakers-abstracts/reviewers/actions', () => ({
  saveCriterionAction: vi.fn(async (_prev: unknown, data: FormData) => {
    saved.push(data);
    return {};
  }),
  deleteCriterionAction: vi.fn(),
  defaultCriteriaAction: vi.fn(),
  sendInvitationAction: vi.fn(),
}));
vi.mock('@/app/(dash)/content/call-for-speakers-abstracts/submissions/actions', () => ({
  bulkDecideAction: vi.fn(async (_prev: unknown, data: FormData) => {
    decided.push(data);
    return {};
  }),
}));

import { Table } from '@/app/(dash)/ui';
import { CriterionForm } from '@/app/(dash)/content/call-for-speakers-abstracts/reviewers/criteria-forms';
import {
  BulkDecisionBar,
  RowCheckbox,
} from '@/app/(dash)/content/call-for-speakers-abstracts/submissions/bulk-decision';
import { confirmedExactly } from '@/app/(dash)/content/call-for-speakers-abstracts/submissions/bulk-confirm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(() => root.render(node));

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const cols = [
  { key: 'n', label: 'Name' },
  { key: 'x', label: '' },
];
type Rec = { id: string; name: string };

/** A row as the screens build them: a typed field and a confirm-style <details>. */
function table(recs: Rec[], keyed: boolean) {
  return (
    <Table
      cols={cols}
      rowKeys={keyed ? recs.map((r) => r.id) : undefined}
      rows={recs.map((r) => [
        <span key="n">{r.name}</span>,
        <span key="x">
          <input name="label" defaultValue={r.name} />
          <details>
            <summary>Remove</summary>
            <input type="hidden" name="id" value={r.id} />
          </details>
        </span>,
      ])}
    />
  );
}

const rowOf = (name: string) =>
  [...host.querySelectorAll('[role="row"]')].find((row) => row.textContent?.startsWith(name))!;
const typed = (name: string) => (rowOf(name).querySelector('input[name="label"]') as HTMLInputElement).value;
const open = (name: string) => (rowOf(name).querySelector('details') as HTMLDetailsElement).open;

const A = { id: 'a', name: 'Alpha' };
const B = { id: 'b', name: 'Beta' };
const C = { id: 'c', name: 'Gamma' };

describe('Table rowKeys', () => {
  it('keeps typed text with its record after a move', async () => {
    await render(table([A, B], true));
    (rowOf('Alpha').querySelector('input[name="label"]') as HTMLInputElement).value = 'Alpha, edited';
    await render(table([B, A], true));
    expect(typed('Alpha')).toBe('Alpha, edited');
    expect(typed('Beta')).toBe('Beta');
  });

  it('keeps an open confirm with its record after the row above is removed', async () => {
    await render(table([A, B, C], true));
    (rowOf('Alpha').querySelector('details') as HTMLDetailsElement).open = true;
    await render(table([B, C], true));
    expect(open('Beta')).toBe(false);
  });

  it('shows the old bug without ids, so the cases above test something', async () => {
    await render(table([A, B], false));
    (rowOf('Alpha').querySelector('input[name="label"]') as HTMLInputElement).value = 'Alpha, edited';
    (rowOf('Alpha').querySelector('details') as HTMLDetailsElement).open = true;
    await render(table([B, A], false));
    // The typed text and the open panel stayed on the first row, now Beta's.
    expect(typed('Beta')).toBe('Alpha, edited');
    expect(open('Beta')).toBe(true);
  });
});

describe('the rubric edit form', () => {
  const crit = { id: 'relevance', label: 'Relevance', min: 1, max: 5, order: 0 };

  const box = (name: string) => host.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  /** Type into a box the way a person does: the value changes and an input event bubbles. */
  const type = (name: string, text: string) =>
    act(() => {
      box(name).value = text;
      box(name).dispatchEvent(new Event('input', { bubbles: true }));
    });
  const save = async () => {
    saved.length = 0;
    await act(async () => box('label').form!.requestSubmit());
    return JSON.parse(String(saved[0].get('seen')));
  };

  it('sends what an untouched box shows now, after a refresh brought someone else’s edit', async () => {
    await render(<CriterionForm callId="call" existing={crit} />);
    await render(<CriterionForm callId="call" existing={{ ...crit, label: 'Changed elsewhere', description: 'New words' }} />);
    // A browser moves an untouched box on to the new value (jsdom may not). Either way the save is
    // checked against what each untouched box shows at the moment of saving.
    const shown = Object.fromEntries(['label', 'min', 'max', 'description'].map((n) => [n, box(n).value]));
    expect(await save()).toEqual(shown);
  });

  it('sends what a box showed when the person started typing in it', async () => {
    await render(<CriterionForm callId="call" existing={crit} />);
    await type('label', 'My new name');
    await render(<CriterionForm callId="call" existing={{ ...crit, label: 'Changed elsewhere' }} />);
    expect(box('label').value).toBe('My new name');
    // They never saw "Changed elsewhere" in that box, so the save must be checked against "Relevance".
    expect((await save()).label).toBe('Relevance');
  });

  it('asks before removing a criterion', async () => {
    await render(<CriterionForm callId="call" existing={crit} />);
    const remove = [...host.querySelectorAll('button[type="submit"]')].find((b) =>
      /remove/i.test(b.textContent ?? ''),
    )!;
    expect(remove).toBeTruthy();
    // The submit sits inside a closed disclosure: a click on "Remove this criterion" only opens it.
    const disclosure = remove.closest('details');
    expect(disclosure).not.toBeNull();
    expect(disclosure!.open).toBe(false);
    expect(disclosure!.querySelector('summary')!.textContent).toBe('Remove this criterion');
  });

  it('carries no version when adding', async () => {
    await render(<CriterionForm callId="call" />);
    expect(host.querySelector('input[name="seen"]')).toBeNull();
  });
});

describe('rolling Accept', () => {
  it('is confirmed for the exact ids, not their number', () => {
    expect(confirmedExactly(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(confirmedExactly(['a', 'c'], ['a', 'b'])).toBe(false);
    expect(confirmedExactly(['a'], ['a', 'b'])).toBe(false);
    expect(confirmedExactly([], [])).toBe(false);
  });

  it('names who will be accepted and posts their ids', async () => {
    await render(
      <>
        <RowCheckbox id="sub_1" title="Graphs in finance" />
        <RowCheckbox id="sub_2" title="Ontology drift" />
        <BulkDecisionBar selectable={2} rolling />
      </>,
    );
    const boxes = host.querySelectorAll<HTMLInputElement>('input[name="ids"]');
    boxes[1].checked = true;
    const press = (label: RegExp) =>
      act(async () => {
        [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''))!.click();
      });
    await press(/^Accept ticked$/);
    expect(host.querySelector('[aria-label="Submissions to accept"]')!.textContent).toBe('Ontology drift');

    decided.length = 0;
    await act(async () => (host.querySelector('form#bulk-decide') as HTMLFormElement).requestSubmit(
      [...host.querySelectorAll('button')].find((b) => /Accept and email 1/.test(b.textContent ?? ''))!,
    ));
    expect(decided[0].getAll('confirmIds')).toEqual(['sub_2']);
    expect(decided[0].getAll('ids')).toEqual(['sub_2']);
  });
});

describe('every table that had the bug passes record ids', () => {
  const dash = resolve(__dirname, '../../apps/organizer/src/app/(dash)');
  /** The `<Table` opening tag whose props include `rows` (as written), or throws. */
  const tableWith = (file: string, rows: string) => {
    const src = readFileSync(resolve(dash, file), 'utf8');
    const at = src.indexOf(rows);
    expect(at, `${file}: ${rows}`).toBeGreaterThan(-1);
    const start = src.lastIndexOf('<Table', at);
    return src.slice(start, at + rows.length);
  };

  const cases: [file: string, rows: string, keys: string][] = [
    ['content/call-for-speakers-abstracts/reviewers/page.tsx', 'rows={call.rubric.map(', 'rowKeys={call.rubric.map((c) => c.id)}'],
    ['attendees/call-for-volunteers/volunteer-manager/page.tsx', 'rows={pageRows.map((v) =>', 'rowKeys={pageRows.map((v) => v.id)}'],
    ['attendees/session-cap/page.tsx', 'rows={peopleRows(people.seated)}', 'rowKeys={people.seated.map((h) => h.uid)}'],
    ['attendees/session-cap/page.tsx', 'rows={peopleRows(people.waitlisted)}', 'rowKeys={people.waitlisted.map((h) => h.uid)}'],
    ['tickets/question-form-screen.tsx', 'rows={form.fields.map(', 'rowKeys={form.fields.map((f) => f.id)}'],
    ['content/call-for-speakers-abstracts/form-builder/page.tsx', 'rows={[\n                    ...layout.before', 'call.form.map((f) => `question:${f.id}`)'],
    ['content/sponsor-center/advanced-banners/page.tsx', 'rows={banners.map(', 'rowKeys={banners.map((b) => b.id)}'],
    ['content/exhibitor-center/exhibitor-manager/page.tsx', 'rows={rows.map((e) =>', 'rowKeys={rows.map((e) => e.id)}'],
    ['tickets/orders-and-transactions/attendee-orders/page.tsx', 'rows={rows.map((o) =>', 'rowKeys={rows.map((o) => o.id)}'],
    ['tickets/ticket-setup/discount-codes/page.tsx', 'rows={codes.map(', 'rowKeys={codes.map((c) => c.id)}'],
    ['content/call-for-speakers-abstracts/submissions/[id]/page.tsx', 'rows={reviews.map(', 'rowKeys={reviews.map((r) => r.reviewerId)}'],
    ['content/call-for-speakers-abstracts/submissions/page.tsx', 'rows={rows.map((s) =>', 'rowKeys={rows.map((s) => s.id)}'],
    ['content/call-for-speakers-abstracts/submissions/page.tsx', 'rows={g.rows.map(', 'rowKeys={g.rows.map((r) => r.id)}'],
    ['attendees/manage-attendees/attendees/page.tsx', 'rows={pageRows.map((a) =>', 'rowKeys={pageRows.map((a) =>'],
    ['attendees/categories/page.tsx', 'rows={pageRows.map((a) =>', 'rowKeys={pageRows.map((a) => a.registrationId ?? a.email)}'],
    ['content/speaker-center/speaker-manager/page.tsx', 'rows={pageRows.map((s) => [', 'rowKeys={pageRows.map((s) => s.id)}'],
    ['content/call-for-speakers-abstracts/reviewers/page.tsx', 'rows={reviewers.map((r) => [', 'rowKeys={reviewers.map((r) => r.id)}'],
    ['tickets/ticket-setup/1-7-registration-settings/page.tsx', 'rows={group.rows.map((r) => [', 'rowKeys={group.rows.map((r) => r.id)}'],
    ['tickets/exhibitor-ticket-setup/2-3-booth-selection/page.tsx', 'rows={booths.map((b) => [', 'rowKeys={booths.map((b) => b.id)}'],
    ['tools/moderator-tools/app-feedback/page.tsx', 'rows={rows.map((r) => [', 'rowKeys={rows.map((r) => r.id)}'],
    ['engagement/gathering-screen.tsx', 'rows={rows.map((g) => [', 'rowKeys={rows.map((g) => g.id)}'],
    ['content/exhibitor-center/passport-contest/page.tsx', 'rows={booths.map((b) => [', 'rowKeys={booths.map((b) => b.id)}'],
    ['tickets/orders-and-transactions/transaction-history/page.tsx', 'rows={wrapCol(rows.map((e) => [', 'rowKeys={rows.map((e) => e.id)}'],
  ];

  it.each(cases)('%s: %s', (file, rows, keys) => {
    expect(tableWith(file, rows)).toContain(keys);
  });

  // An edit form opened by a ?edit= link stayed mounted when the link changed, so typed text
  // from one record could be saved onto the next. Each is keyed by the record it edits.
  it.each([
    ['attendees/release-and-consent-forms/page.tsx', "<ConsentForm key={`ConsentForm:${editing?.id ?? 'new'}`}"],
    ['content/agenda-center/track-manager/page.tsx', "<TrackForm key={`TrackForm:${editing?.id ?? 'new'}`}"],
    ['content/logistics-center/page.tsx', "<RoomForm key={`RoomForm:${editing?.id ?? 'new'}`}"],
    ['content/exhibitor-center/exhibitor-manager/page.tsx', "<ExhibitorForm key={`ExhibitorForm:${editing?.id ?? 'new'}`}"],
    ['content/branding-center/customize-resources/page.tsx', "<PageForm key={`PageForm:${editing?.id ?? 'new'}`}"],
    ['content/sponsor-center/sponsor-manager/page.tsx', "<SponsorForm key={`SponsorForm:${formValues?.id ?? 'new'}`}"],
    ['content/project-management/projects-and-checklists/page.tsx', "<TaskForm key={`TaskForm:${editingRow?.id ?? 'new'}`}"],
    ['content/speaker-center/speaker-manager/page.tsx', "<SpeakerForm key={`SpeakerForm:${editing?.id ?? 'new'}`}"],
    ['content/call-for-speakers-abstracts/page.tsx', "<CallForm key={`CallForm:${editing?.id ?? 'new'}`}"],
    ['engagement/survey-screen.tsx', "<SurveyForm key={`SurveyForm:${editing?.id ?? 'new'}`}"],
  ])('%s keys its edit form by record', (file, tag) => {
    expect(readFileSync(resolve(dash, file), 'utf8')).toContain(tag);
  });

  it('builds the form builder keys from the same three parts as its rows', () => {
    const tag = tableWith('content/call-for-speakers-abstracts/form-builder/page.tsx', 'rows={[\n                    ...layout.before');
    expect(tag).toContain('...layout.before.map((f) => `built-in:${f.id}`)');
    expect(tag).toContain("call.form.length === 0 ? ['none-yet']");
    expect(tag).toContain('...layout.after.map((f) => `built-in:${f.id}`)');
  });
});
