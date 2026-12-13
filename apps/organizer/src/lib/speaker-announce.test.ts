import { describe, expect, it } from 'vitest';
import { TEAM_ROLES, canOpen, canRunAction } from './team-core';
import { announceSummary, planAnnounce } from './speaker-announce-core';
import { describeAction } from './audit-action';

/** The bundle that imports `bulkAnnounceAction`: only Speaker Manager. */
const SPEAKER_MANAGER_BUNDLE = 'app/(dash)/content/speaker-center/speaker-manager/page';

describe('who may announce speakers (T549)', () => {
  it('lets owners and the Agenda role run the Speaker Manager actions', () => {
    expect(canRunAction(['owner'], [SPEAKER_MANAGER_BUNDLE])).toBe(true);
    expect(canRunAction(['agenda'], [SPEAKER_MANAGER_BUNDLE])).toBe(true);
    expect(canOpen(['agenda'], 'content/speaker-center/speaker-manager')).toBe(true);
  });

  it('refuses every other role, including a track owner and the program chair', () => {
    const others = TEAM_ROLES.filter((r) => r !== 'owner' && r !== 'agenda');
    expect(others.length).toBeGreaterThan(5);
    for (const role of others) {
      expect(canRunAction([role], [SPEAKER_MANAGER_BUNDLE]), role).toBe(false);
    }
  });

  it('refuses an action whose bundle is unknown', () => {
    expect(canRunAction(['agenda'], [])).toBe(false);
  });

  it('reads well in the audit log', () => {
    expect(describeAction('speaker.announce')).toBe('Announced speaker');
    expect(describeAction('speaker.unannounce')).toBe('Unannounced speaker');
  });
});

describe('planAnnounce', () => {
  const speakers = [
    { id: 'new', name: 'New' },
    { id: 'hidden', name: 'Hidden', unlisted: true },
    { id: 'on', name: 'On', announced: true },
    { id: 'onHidden', name: 'On but hidden', announced: true, unlisted: true },
  ];

  it('announces, clears unlisted, and stamps the time only on a change from off to on', () => {
    const plan = planAnnounce(speakers, ['new', 'hidden', 'on', 'onHidden', 'gone'], true);
    expect(plan.writes).toEqual([
      { id: 'new', announced: true, unlisted: false, stampAnnouncedAt: true },
      { id: 'hidden', announced: true, unlisted: false, stampAnnouncedAt: true },
      { id: 'onHidden', announced: true, unlisted: false, stampAnnouncedAt: false },
    ]);
    expect(plan.unchanged.map((s) => s.id)).toEqual(['on']);
    expect(plan.missing).toEqual(['gone']);
  });

  it('un-announces only those announced, and leaves unlisted alone', () => {
    const plan = planAnnounce(speakers, ['new', 'on', 'onHidden', 'on'], false);
    expect(plan.writes).toEqual([
      { id: 'on', announced: false },
      { id: 'onHidden', announced: false },
    ]);
    expect(plan.unchanged.map((s) => s.id)).toEqual(['new']);
  });

  it('says what happened, plainly', () => {
    expect(announceSummary(planAnnounce(speakers, ['new', 'on'], true), true)).toBe(
      'Announced 1 speaker on the website. 1 speaker already announced.',
    );
    expect(announceSummary(planAnnounce(speakers, ['on'], false), false)).toBe(
      'Took 1 speaker off the announced list. Anyone on a published session still shows on the website.',
    );
    const text = announceSummary(planAnnounce(speakers, ['new'], true), true);
    expect(text).not.toMatch(/—/);
  });
});
