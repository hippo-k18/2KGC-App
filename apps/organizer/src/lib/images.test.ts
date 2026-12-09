/**
 * The image census counts attendee profile photos, not every app account
 * (T477/T478): a profile flagged `appOnly` with no ticket for its address is
 * left out, as on every other attendee view.
 */
import { describe, expect, it, vi } from 'vitest';

const data: Record<string, Record<string, unknown>[]> = {
  speakers: [],
  sponsors: [],
  exhibitors: [],
  users: [
    { email: 'buyer@example.com', photoURL: 'https://a.example/1.jpg' },
    { email: 'Staff@example.com', photoURL: 'https://a.example/2.jpg' },
    { email: 'later@example.com', appOnly: true, photoURL: 'https://a.example/3.jpg' },
    { email: 'nobody@example.com', appOnly: true, photoURL: 'https://a.example/4.jpg' },
    { email: 'plain@example.com', appOnly: true },
  ],
  registrations: [{ email: 'buyer@example.com' }, { email: 'x@example.com', altEmails: ['later@example.com'] }],
};

function snap(name: string) {
  const docs = (data[name] ?? []).map((d, i) => ({ id: `${name}-${i}`, data: () => d }));
  return { docs, size: docs.length };
}

vi.mock('./firestore', () => ({
  db: () => ({
    collection: (name: string) => {
      const q = { where: () => q, select: () => q, get: async () => snap(name) };
      return q;
    },
  }),
}));
vi.mock('./errors', () => ({
  recordError: (where: string, err: unknown) => {
    throw new Error(`${where}: ${String(err)}`);
  },
}));

const { imageCensus } = await import('./images');

describe('imageCensus attendee profile photos', () => {
  it('leaves out app accounts with no ticket', async () => {
    const census = await imageCensus();
    const profiles = census.sources.find((s) => s.field === 'users.photoURL')!;
    // buyer, staff (no flag), later (ticket by alt address). Not nobody or plain.
    expect(profiles.total).toBe(3);
    expect(profiles.withImage).toBe(3);
    expect(census.totalImages).toBe(3);
  });
});
