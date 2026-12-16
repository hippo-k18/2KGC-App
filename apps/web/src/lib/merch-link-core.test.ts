import { describe, expect, it, vi } from 'vitest';
import {
  MERCH_LINK_BAD_EMAIL,
  MERCH_LINK_SENT,
  MERCH_LINK_TOO_MANY,
  requestMerchLinkCore,
  type MerchLinkDeps,
} from './merch-link-core';

function deps(over: Partial<MerchLinkDeps> = {}) {
  const deferred: (() => Promise<void>)[] = [];
  const d = {
    ipAllowed: vi.fn(async () => true),
    emailAllowed: vi.fn(async () => true),
    findTicket: vi.fn(async (email: string) =>
      email === 'ada@example.com' ? { registrationId: 'reg_ada', email: 'ada@example.com', name: 'Ada' } : null,
    ),
    merchUrl: (rid: string) => `https://www.knowledgegraph.tech/tickets/merch?t=tok-${rid}`,
    send: vi.fn(async () => 'sent'),
    defer: (task: () => Promise<void>) => void deferred.push(task),
    ...over,
  } satisfies MerchLinkDeps;
  const flush = async () => {
    for (const t of deferred.splice(0)) await t();
  };
  return { d, flush };
}

describe('requestMerchLinkCore (T582)', () => {
  it("mails a ticket holder their own merch link, after answering", async () => {
    const { d, flush } = deps();
    const out = await requestMerchLinkCore({ email: '  Ada@Example.com ', ip: '1.2.3.4' }, d);
    expect(out).toEqual({ sent: true, message: MERCH_LINK_SENT });
    // Nothing looked up or sent before the answer went back.
    expect(d.findTicket).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    await flush();
    expect(d.findTicket).toHaveBeenCalledWith('ada@example.com');
    expect(d.send).toHaveBeenCalledWith({
      to: 'ada@example.com',
      name: 'Ada',
      merchUrl: 'https://www.knowledgegraph.tech/tickets/merch?t=tok-reg_ada',
      registrationId: 'reg_ada',
    });
  });

  it('gives the same answer for an address with no ticket, and sends nothing', async () => {
    const { d, flush } = deps();
    const holder = await requestMerchLinkCore({ email: 'ada@example.com', ip: '1.2.3.4' }, deps().d);
    const stranger = await requestMerchLinkCore({ email: 'nobody@example.com', ip: '1.2.3.4' }, d);
    expect(stranger).toEqual(holder);
    await flush();
    expect(d.send).not.toHaveBeenCalled();
  });

  it('gives the same answer when the address has asked too often, and sends nothing', async () => {
    const { d, flush } = deps({ emailAllowed: vi.fn(async () => false) });
    const out = await requestMerchLinkCore({ email: 'ada@example.com', ip: '1.2.3.4' }, d);
    expect(out).toEqual({ sent: true, message: MERCH_LINK_SENT });
    await flush();
    expect(d.findTicket).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it('refuses a connection that has asked too often, whatever the address', async () => {
    for (const email of ['ada@example.com', 'nobody@example.com']) {
      const { d, flush } = deps({ ipAllowed: vi.fn(async () => false) });
      expect(await requestMerchLinkCore({ email, ip: '1.2.3.4' }, d)).toEqual({ error: MERCH_LINK_TOO_MANY });
      await flush();
      expect(d.emailAllowed).not.toHaveBeenCalled();
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it('refuses a malformed address before counting anything', async () => {
    for (const email of ['', 'ada', 'ada@', '@example.com', 'a b@example.com', undefined, `${'a'.repeat(250)}@x.co`]) {
      const { d } = deps();
      expect(await requestMerchLinkCore({ email, ip: '1.2.3.4' }, d)).toEqual({ error: MERCH_LINK_BAD_EMAIL });
      expect(d.ipAllowed).not.toHaveBeenCalled();
    }
  });

  it('swallows a failed lookup or send, so the page never shows it', async () => {
    const { d, flush } = deps({ send: vi.fn(async () => Promise.reject(new Error('resend down'))) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await requestMerchLinkCore({ email: 'ada@example.com', ip: undefined }, d)).toEqual({ sent: true, message: MERCH_LINK_SENT });
    await expect(flush()).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
