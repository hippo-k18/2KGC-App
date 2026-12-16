import { describe, expect, it } from 'vitest';
import { extraAddedMessage, purchaseConfirmationMessage } from './email.js';
import { HCLS_BADGE, HCLS_DAY, HCLS_INCLUDED_LINE, HCLS_TICKETS, ticketIncludesHcls, workshopsHclsPatch } from './hcls-ticket.js';

/** T583: the Workshops ticket includes the HCLS Symposium (Thomas, Dec 9). */

const base = {
  to: 'ada@example.com',
  name: 'Ada Nakamura',
  amountCents: 34_900,
  currency: 'usd',
  orderUrl: 'https://www.knowledgegraph.tech/order/tok',
};

describe('ticketIncludesHcls', () => {
  it('is true for a Workshops ticket, alone or added to a conference ticket', () => {
    expect(ticketIncludesHcls('Workshops')).toBe(true);
    expect(ticketIncludesHcls('Main Conference + Workshops')).toBe(true);
    expect(ticketIncludesHcls('workshops')).toBe(true);
  });

  it('is false for every other ticket, and for nothing', () => {
    for (const t of ['Main Conference', 'All Access (VIP)', 'Virtual', 'Main Conference + Continuing education units', 'Workshop', '', null, undefined]) {
      expect(ticketIncludesHcls(t)).toBe(false);
    }
  });
});

describe('the wording', () => {
  it('names the day, Tuesday, May 4 (2027), and both tickets', () => {
    expect(HCLS_DAY).toBe('Tuesday, May 4');
    // May 4, 2027 is a Tuesday: the day and the date agree.
    expect(new Date(Date.UTC(2027, 4, 4)).getUTCDay()).toBe(2);
    expect(HCLS_INCLUDED_LINE).toBe('HCLS Symposium, Tuesday, May 4');
    expect(HCLS_TICKETS.map((t) => t.id)).toEqual(['workshops', 'all-access']);
    expect(HCLS_BADGE).toBe('Includes HCLS');
  });

  it('has no em dashes', () => {
    for (const s of [HCLS_DAY, HCLS_INCLUDED_LINE, HCLS_BADGE]) expect(s).not.toMatch(/—/);
  });
});

describe('the confirmation email', () => {
  it('a Workshops ticket gets an Includes row naming HCLS, in the HTML and the text', () => {
    const m = purchaseConfirmationMessage({ ...base, ticketType: 'Workshops' }, null);
    expect(m.html).toContain('>Includes</td>');
    expect(m.html).toContain('HCLS Symposium, Tuesday, May 4');
    expect(m.text).toContain('Ticket:        Workshops\nIncludes:      HCLS Symposium, Tuesday, May 4\nPaid:');
  });

  it('Workshops added to a conference ticket says it too', () => {
    const m = extraAddedMessage({ ...base, ticketType: 'Main Conference + Workshops', addedExtra: 'Workshops' });
    expect(m.html).toContain('HCLS Symposium, Tuesday, May 4');
    expect(m.text).toContain('Includes:      HCLS Symposium, Tuesday, May 4');
  });

  it('other tickets are unchanged: no Includes row', () => {
    for (const ticketType of ['Main Conference', 'All Access (VIP)', 'Virtual']) {
      const m = purchaseConfirmationMessage({ ...base, ticketType }, null);
      expect(m.html).not.toContain('HCLS');
      expect(m.text).not.toContain('Includes:');
    }
  });
});

describe('workshopsHclsPatch', () => {
  const seed = {
    tagline: 'Both workshop days, Monday and Tuesday, and the HCLS Symposium on Tuesday.',
    includes: ['Every in-person workshop, Monday and Tuesday', 'The Healthcare and Life Sciences (HCLS) Symposium, Tuesday, May 4', 'Materials'],
  };

  it('on the live document as read on 2026-12-15 (tagline and list already say HCLS), sets only the badge', () => {
    const live = {
      badge: '',
      tagline: 'Both workshop days, Monday and Tuesday, and the HCLS Symposium on Tuesday. Buy it on its own or with a conference ticket.',
      includes: ['Every in-person workshop, Monday and Tuesday', 'The Healthcare and Life Sciences (HCLS) Symposium, Tuesday, May 4', 'Labs'],
    };
    expect(workshopsHclsPatch(live, seed)).toEqual({ badge: 'Includes HCLS' });
  });

  it('on the old wording, fills in all three, the list line second', () => {
    const old = { tagline: 'Both workshop days, Monday and Tuesday.', includes: ['Every in-person workshop, Monday and Tuesday', 'Labs'] };
    expect(workshopsHclsPatch(old, seed)).toEqual({
      badge: 'Includes HCLS',
      tagline: seed.tagline,
      includes: ['Every in-person workshop, Monday and Tuesday', 'The Healthcare and Life Sciences (HCLS) Symposium, Tuesday, May 4', 'Labs'],
    });
  });

  it('writes nothing when it is all there already, so a second run is a no-op', () => {
    expect(workshopsHclsPatch({ badge: 'Includes HCLS', tagline: seed.tagline, includes: seed.includes }, seed)).toEqual({});
  });

  it('handles a missing list', () => {
    expect(workshopsHclsPatch({ badge: 'Includes HCLS', tagline: seed.tagline }, seed)).toEqual({
      includes: ['The Healthcare and Life Sciences (HCLS) Symposium, Tuesday, May 4'],
    });
  });
});
