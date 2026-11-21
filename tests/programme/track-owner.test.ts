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
  parseTrackIds,
  seesEventStats,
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
    const a = cfpScope(TO, ['a']);
    const ab = cfpScope(TO, ['a', 'b']);
    expect(inCfpScope(a, 'a')).toBe(true);
    expect(inCfpScope(a, 'b')).toBe(false);
    expect(inCfpScope(ab, 'b')).toBe(true);
    expect(inCfpScope(ab, 'c')).toBe(false);
    // No track, or an "Other" topic, belongs to no track owner.
    expect(inCfpScope(ab, undefined)).toBe(false);
    expect(inCfpScope(ab, '')).toBe(false);
    expect(inCfpScope(cfpScope(TO, []), 'a')).toBe(false);
    expect(inCfpScope(cfpScope(['agenda'], ['a']), 'a')).toBe(false);
    expect(inCfpScope(null, undefined)).toBe(true);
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

  it('keeps only sane track ids from a form', () => {
    expect(parseTrackIds(['a', 'a', ' b ', '', '../x', 'c d'])).toEqual(['a', 'b']);
    expect(parseTrackIds('a')).toEqual([]);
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
const GUARD = /await (requireSubmissionActor\(|requireCfpAdmin\(\)|requireTrackMover\(\))/;

describe('every call-for-papers server action checks the track or the role', () => {
  it('finds the six action files', () => {
    expect(serverFiles.map((f) => path.relative(ROOT, f)).sort()).toEqual([
      'actions.ts',
      'form-builder/actions.ts',
      'review/actions.ts',
      'reviewers/actions.ts',
      'rolling-review/actions.ts',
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
    ]) {
      const body = subs.split(`export async function ${name}(`)[1].split('export async function')[0];
      expect(body, name).toMatch(/requireSubmissionActor\(/);
    }
    const move = subs.split('export async function moveTrackAction(')[1];
    expect(move).toMatch(/await requireTrackMover\(\)/);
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
