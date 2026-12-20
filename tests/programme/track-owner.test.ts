import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TeamRole } from '@kgc/shared';
import {
  ROLE_LABELS,
  TEAM_ROLES,
  canExport,
  canMoveTrack,
  canOpen,
  canRunAction,
  cfpScope,
  homeFor,
  inCfpScope,
  isDocId,
  parseRoles,
  matchesKey,
  parseScopeKeys,
  splitScopeKey,
  seesEventStats,
  typesInScope,
} from '../../apps/organizer/src/lib/team-core';
import { NAV, allPaths } from '../../apps/organizer/src/lib/nav';

/**
 * The track owner role (T444): somebody who sees and manages the call for
 * papers submissions of their own tracks, and nothing else in the dashboard.
 * The path map keeps them to three screens; `cfpScope()` cuts what is on those
 * screens down to their tracks; and every action those screens can reach
 * checks the submission's track before it touches it.
 */

const CFA = 'content/call-for-speakers-abstracts';
const TO: TeamRole[] = ['trackOwner'];

describe('what a track owner can open', () => {
  it('is a role an owner can hand out, labelled Track owner', () => {
    expect(TEAM_ROLES).toContain('trackOwner');
    expect(ROLE_LABELS.trackOwner.label).toBe('Track owner');
    expect(parseRoles(['trackOwner', 'nope'])).toEqual(['trackOwner']);
    // The existing reviewer manager role is the program chair now.
    expect(ROLE_LABELS.reviews.label).toBe('Program chair');
  });

  it('opens the submissions, the weekly review and the speakers, and lands on the submissions', () => {
    for (const p of [`${CFA}/submissions`, `${CFA}/submissions/abc123`, `${CFA}/review`, `${CFA}/speakers`]) {
      expect(canOpen(TO, p), p).toBe(true);
    }
    expect(homeFor(TO)).toBe(`/${CFA}/submissions`);
  });

  it('opens nothing that acts on the whole call', () => {
    for (const p of [CFA, `${CFA}/reviewers`, `${CFA}/rolling-review`, `${CFA}/form-builder`, `${CFA}/reviewx`]) {
      expect(canOpen(TO, p), p).toBe(false);
    }
  });

  it('opens no other screen in the whole dashboard', () => {
    const allowed = allPaths().filter((p) => canOpen(TO, p));
    expect(allowed.sort()).toEqual([`${CFA}/review`, `${CFA}/speakers`, `${CFA}/submissions`]);
    // The section headers above them are closed too: their index lists every sibling.
    for (const p of ['', 'content', 'tickets', 'attendees', 'tools', 'pay', 'marketing', 'engagement']) {
      expect(canOpen(TO, p), p || 'home').toBe(false);
    }
    // Spot-check the areas the request named.
    for (const p of [
      'tickets/orders-and-transactions/attendee-orders',
      'attendees/manage-attendees/attendees',
      'attendees/admin-settings',
      'content/sponsor-center/sponsor-manager',
      'content/speaker-center/speaker-manager',
      'tools/change-requests',
    ]) {
      expect(canOpen(TO, p), p).toBe(false);
    }
  });

  it('downloads no CSV, the call for papers one included', () => {
    for (const kind of ['cfp-submissions', 'orders', 'speakers', 'person', 'attendees', 'checked-in']) {
      expect(canExport(TO, kind), kind).toBe(false);
    }
  });

  it('runs an action only when it is bundled into one of their three screens', () => {
    expect(canRunAction(TO, [`app/(dash)/${CFA}/submissions/[id]/page`])).toBe(true);
    expect(canRunAction(TO, [`app/(dash)/${CFA}/rolling-review/page`])).toBe(false);
    expect(canRunAction(TO, ['app/(dash)/tickets/orders-and-transactions/attendee-orders/page'])).toBe(false);
    expect(canRunAction(TO, [])).toBe(false);
  });

  it('sees no ticket or attendee numbers in the masthead, unless they also hold another role', () => {
    expect(seesEventStats(TO)).toBe(false);
    expect(seesEventStats(['trackOwner', 'agenda'])).toBe(true);
    expect(seesEventStats(['owner'])).toBe(true);
  });

  it('has a Speakers screen in the nav', () => {
    const cfa = NAV.find((n) => n.slug === 'content')?.children?.find((n) => n.slug === 'call-for-speakers-abstracts');
    expect(cfa?.children?.map((c) => c.slug)).toContain('speakers');
  });
});

describe('which tracks somebody sees', () => {
  it('is every track for an owner and the program chair', () => {
    expect(cfpScope(['owner'], [])).toBeNull();
    expect(cfpScope(['reviews'], [])).toBeNull();
    // The program chair who also owns a track still sees every track.
    expect(cfpScope(['reviews', 'trackOwner'], ['a'])).toBeNull();
  });

  it('is only their tracks for a track owner, and none for anyone else', () => {
    const a = cfpScope(TO, ['track:a']);
    const ab = cfpScope(TO, ['track:a', 'track:b']);
    expect(inCfpScope(a, { trackId: 'a' })).toBe(true);
    expect(inCfpScope(a, { trackId: 'b' })).toBe(false);
    expect(inCfpScope(ab, { trackId: 'b' })).toBe(true);
    expect(inCfpScope(ab, { trackId: 'c' })).toBe(false);
    // No track, or an "Other" topic, belongs to no track owner.
    expect(inCfpScope(ab, {})).toBe(false);
    expect(inCfpScope(ab, { trackId: '' })).toBe(false);
    expect(inCfpScope(ab, undefined)).toBe(false);
    expect(inCfpScope(cfpScope(TO, []), { trackId: 'a' })).toBe(false);
    expect(inCfpScope(cfpScope(['agenda'], ['track:a']), { trackId: 'a' })).toBe(false);
    expect(inCfpScope(null, undefined)).toBe(true);
  });

  it('owns a session type on a call with no tracks, which is the live call (T446)', () => {
    const hcls = cfpScope(TO, ['type:hcls']);
    expect(inCfpScope(hcls, { sessionType: 'hcls' })).toBe(true);
    expect(inCfpScope(hcls, { sessionType: 'talk' })).toBe(false);
    // A track id that happens to be spelled like a type is not that type.
    expect(inCfpScope(hcls, { trackId: 'hcls' })).toBe(false);
    expect(inCfpScope(hcls, {})).toBe(false);
    const both = cfpScope(TO, ['type:poster', 'track:metadata']);
    expect(inCfpScope(both, { sessionType: 'poster' })).toBe(true);
    expect(inCfpScope(both, { sessionType: 'talk', trackId: 'metadata' })).toBe(true);
    expect(inCfpScope(both, { sessionType: 'talk', trackId: 'other' })).toBe(false);
    expect(matchesKey({ sessionType: 'hcls' }, 'type:hcls')).toBe(true);
    expect(matchesKey({ sessionType: 'hcls' }, 'type:demo')).toBe(false);
    // A bare id, or a type no call can offer, is dropped: it would match nothing safely.
    expect([...(cfpScope(TO, ['hcls', 'type:nope', 'type:demo']) ?? [])]).toEqual(['type:demo']);
  });

  it('moves a submission between tracks only as an owner or the program chair', () => {
    expect(canMoveTrack(['owner'])).toBe(true);
    expect(canMoveTrack(['reviews'])).toBe(true);
    expect(canMoveTrack(TO)).toBe(false);
    expect(canMoveTrack(['agenda', 'trackOwner'])).toBe(false);
  });

  it('takes only a plain document id, so a slash cannot reach another document', () => {
    for (const id of ['gB1', 'subA1', 'a_b-C9', 'x'.repeat(128)]) expect(isDocId(id), id).toBe(true);
    for (const id of [
      '',
      'gB1/identity/author',
      'gB1/',
      '/gB1',
      '..',
      '%2e%2e',
      'gB1%2Fidentity%2Fauthor',
      '%67B1',
      ' gB1',
      'gB1;x',
      'gB1\0',
      '__proto__.x',
      'x'.repeat(129),
    ]) {
      expect(isDocId(id), JSON.stringify(id)).toBe(false);
    }
    for (const v of [undefined, null, 1, ['gB1'], { id: 'gB1' }]) expect(isDocId(v)).toBe(false);
  });

  it('checks the id in the move itself, before anything is read', () => {
    const src = readFileSync(path.resolve(import.meta.dirname, '../../apps/organizer/src/lib/submissions.ts'), 'utf8');
    const body = src.split('export async function moveSubmissionTrack(')[1].split('\nexport ')[0];
    const check = body.indexOf('if (!isDocId(input.id))');
    expect(check).toBeGreaterThan(-1);
    expect(body.indexOf('isDocId(input.trackId)')).toBeGreaterThan(-1);
    expect(check).toBeLessThan(body.indexOf('db()'));
  });

  it('keeps only well-formed scope keys from a form', () => {
    expect(
      parseScopeKeys(['type:hcls', 'type:hcls', ' track:a ', '', 'track:../x', 'track:c d', 'a', 'type:x', 'track:'])
    ).toEqual(['type:hcls', 'track:a']);
    expect(parseScopeKeys('type:hcls')).toEqual([]);
    expect(splitScopeKey('type:demo')).toEqual({ kind: 'type', id: 'demo' });
    expect(splitScopeKey('track:gB1/identity')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The source, pinned: every call-for-papers action and page checks the track
// ---------------------------------------------------------------------------

const ROOT = path.resolve(import.meta.dirname, '../../apps/organizer/src/app/(dash)', CFA);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

const files = walk(ROOT);
const serverFiles = files.filter((f) => /^\s*['"]use server['"]/.test(readFileSync(f, 'utf8')));
// `requireCfpAccess()` is a guard only where the action then works out
// everything from `scope` on the server: the email to a track's speakers (T446),
// pinned below.
const GUARD = /await (requireSubmissionActor\(|requireCfpAdmin\(\)|requireTrackMover\(\)|requireCfpAccess\(\))/;

describe('every call-for-papers server action checks the track or the role', () => {
  it('finds the eight action files', () => {
    expect(serverFiles.map((f) => path.relative(ROOT, f)).sort()).toEqual([
      'actions.ts',
      'form-builder/actions.ts',
      'reminder-actions.ts',
      'review/actions.ts',
      'reviewers/actions.ts',
      'rolling-review/actions.ts',
      'speakers/actions.ts',
      'submissions/actions.ts',
    ]);
  });

  for (const file of serverFiles) {
    const rel = path.relative(ROOT, file);
    it(`${rel}: each exported action calls a track-aware guard, never the bare requireOrganizer()`, () => {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/requireOrganizer|requireAccess\(/);
      const chunks = src.split('export async function ').slice(1);
      expect(chunks.length).toBeGreaterThan(0);
      for (const chunk of chunks) {
        const name = chunk.slice(0, chunk.indexOf('('));
        // The guard comes before any read or write: within the first six lines.
        const head = chunk.split('\n').slice(0, 8).join('\n');
        expect(head, `${rel} ${name}`).toMatch(GUARD);
      }
    });
  }

  it('lets a track owner act on one submission only after checking it is in their tracks', () => {
    const subs = readFileSync(path.join(ROOT, 'submissions/actions.ts'), 'utf8');
    for (const name of [
      'decideAction',
      'undoDecisionAction',
      'bulkDecideAction',
      'excludeReviewerAction',
      'liftExclusionAction',
      'contactDraftAction',
      'contactAuthorAction',
      'assignHereAction',
      'unassignHereAction',
    ]) {
      const body = subs.split(`export async function ${name}(`)[1].split('export async function')[0];
      expect(body, name).toMatch(/requireSubmissionActor\(/);
    }
    const move = subs.split('export async function moveTrackAction(')[1];
    expect(move).toMatch(/await requireTrackMover\(\)/);
  });

  it('uses requireCfpAccess() only in the speakers email, which passes the scope on', () => {
    for (const file of serverFiles) {
      const src = readFileSync(file, 'utf8');
      const rel = path.relative(ROOT, file);
      if (rel === 'speakers/actions.ts') continue;
      expect(src, rel).not.toMatch(/requireCfpAccess\(/);
    }
    const sp = readFileSync(path.join(ROOT, 'speakers/actions.ts'), 'utf8');
    for (const name of ['previewSpeakerEmailAction', 'sendSpeakerEmailAction']) {
      const body = sp.split(`export async function ${name}(`)[1].split('export async function')[0];
      expect(body, name).toMatch(/const \{ (access, )?scope \} = await requireCfpAccess\(\)/);
      expect(body, name).toMatch(/\bscope[,)\s}]/);
    }
  });

  it('keeps the whole-call actions away from a track owner', () => {
    const rolling = readFileSync(path.join(ROOT, 'rolling-review/actions.ts'), 'utf8');
    for (const name of ['saveCfpSettingsAction', 'sendCloseDecisionsAction', 'sendStillOpenAction']) {
      const body = rolling.split(`export async function ${name}(`)[1].split('export async function')[0];
      expect(body, name).toMatch(/await requireCfpAdmin\(\)/);
    }
    const review = readFileSync(path.join(ROOT, 'review/actions.ts'), 'utf8');
    expect(review.split('export async function finishPassAction(')[1]).toMatch(/await requireCfpAdmin\(\)/);
  });

  it('cuts every page down to the person’s tracks, or closes it to a track owner', () => {
    for (const page of files.filter((f) => f.endsWith('page.tsx'))) {
      const src = readFileSync(page, 'utf8');
      const rel = path.relative(ROOT, page);
      expect(src, rel).toMatch(/requireCfpAccess\(\)|requireCfpAdmin\(\)/);
      if (/requireCfpAccess\(\)/.test(src) && !/requireCfpAdmin\(\)/.test(src)) {
        // A scoped page filters what it reads by the scope.
        expect(src, rel).toMatch(/inCfpScope\(scope,/);
      }
    }
  });
});

describe('the session types a person can filter by (T609)', () => {
  const CALL_TYPES = ['talk', 'workshop', 'hcls', 'poster'] as const;

  it('is every type of the call for the program chair and an owner, the multi-role case included', () => {
    for (const roles of [['reviews'], ['owner'], ['trackOwner', 'reviews']] as TeamRole[][]) {
      expect(typesInScope(cfpScope(roles, ['type:hcls']), CALL_TYPES, []), roles.join()).toEqual([...CALL_TYPES]);
    }
  });

  it('is only their own types for a track owner, in the order of the call', () => {
    const scope = cfpScope(['trackOwner', 'agenda'], ['type:poster', 'type:hcls']);
    expect(typesInScope(scope, CALL_TYPES, [])).toEqual(['hcls', 'poster']);
    // A type they own that this call does not offer is not a filter on it.
    expect(typesInScope(cfpScope(TO, ['type:demo']), CALL_TYPES, [])).toEqual([]);
    expect(typesInScope(cfpScope(TO, []), CALL_TYPES, [])).toEqual([]);
  });

  it('reads the types off the visible submissions when the key is a real track', () => {
    const scope = cfpScope(TO, ['track:t1', 'type:poster']);
    expect(typesInScope(scope, CALL_TYPES, [{ sessionType: 'talk' }, { sessionType: null }, {}])).toEqual(['talk', 'poster']);
  });
});
