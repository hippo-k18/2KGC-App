/**
 * T619 round 3: switching `?edit=` from one record to another, as a client-side
 * link does, must leave exactly one set of forms on screen, for the new record,
 * with nothing typed for the old one. Rendered the way the page renders them:
 * the group component, keyed by record once.
 */
// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/(dash)/tickets/ticket-setup/1-1-create-tickets/actions', () => ({
  saveTicketTypeAction: vi.fn(async () => ({})),
  adjustSoldCountAction: vi.fn(async () => ({})),
  toggleTicketVisibilityAction: vi.fn(async () => {}),
}));
vi.mock('@/app/(dash)/content/sponsor-center/sponsor-manager/area-actions', () => ({
  approveInviteAction: vi.fn(async () => ({})),
  archiveSponsorAction: vi.fn(async () => ({})),
  emailInviteAction: vi.fn(async () => ({})),
  inviteSponsorAction: vi.fn(async () => ({})),
  newInviteLinkAction: vi.fn(async () => ({})),
  postSponsorMessageAction: vi.fn(async () => ({})),
  revokeInviteAction: vi.fn(async () => ({})),
  saveSponsorSessionsAction: vi.fn(async () => ({})),
}));
vi.mock('@/app/(dash)/content/sponsor-center/sponsor-manager/lead-actions', () => ({
  saveLeadSettingsAction: vi.fn(async () => ({})),
}));

import { TicketEditForms } from '@/app/(dash)/tickets/ticket-setup/1-1-create-tickets/edit-forms';
import { SponsorRecordSections } from '@/app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections';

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

const all = (sel: string) => [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(sel)];
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('1.1 Create tickets: switching the ticket being edited', () => {
  const ticket = (id: string, name: string) =>
    ({
      id,
      name,
      audience: 'attendee',
      priceCents: 79900,
      currency: 'usd',
      quantityTotal: 100,
      quantitySold: 3,
      visible: true,
      inPerson: true,
      featured: false,
      includes: [],
      pricePhases: [],
      groups: [],
      sortOrder: 0,
    }) as never;
  const page = (t: { id: string }) => (
    <TicketEditForms key={`TicketEditForms:${t.id}`} ticket={t as never} sold={3} extraTargets={[]} />
  );

  it('leaves one ticket form, for the new ticket, with nothing typed for the old one', async () => {
    const allAccess = ticket('all-access', 'All Access (VIP)');
    await render(page(allAccess));
    await type(all('input[name="name"]')[0], 'VIP renamed by T619 test');
    await render(page(ticket('main-conference', 'Main Conference')));

    const names = all('input[name="name"]');
    expect(names).toHaveLength(1);
    expect(names[0].value).toBe('Main Conference');
    expect(all('input[name="id"]').map((i) => i.value).every((v) => v === 'main-conference')).toBe(true);
    expect(host.textContent).not.toContain('VIP renamed');
  });
});

describe('Sponsor manager: switching the sponsor being edited', () => {
  const page = (id: string, name: string) => (
    <SponsorRecordSections
      key={`SponsorRecordSections:${id}`}
      sponsor={{ id, name, archived: false, hidden: false }}
      onboarding={null}
      sessions={{ choices: [{ id: 's1', title: 'Graphs in pharma', when: 'Day 1' }], sponsorNames: {} }}
      leadSettings={{ qualifiers: [], tags: [] }}
      staffBlock={null}
      leadsBlock={null}
    />
  );

  it('leaves one set of forms, all for the new sponsor, with no message typed for the old one', async () => {
    await render(page('abbvie', 'AbbVie'));
    await type(all('textarea[name="body"]')[0], 'Message typed for AbbVie');
    const formsPerSponsor = host.querySelectorAll('form').length;
    await render(page('stardog', 'Stardog'));

    expect(host.querySelectorAll('form').length).toBe(formsPerSponsor);
    const bodies = all('textarea[name="body"]');
    expect(bodies).toHaveLength(1);
    expect(bodies[0].value).toBe('');
    const ids = all('input[type="hidden"][name="id"]').map((i) => i.value);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids)).toEqual(new Set(['stardog']));
  });
});
