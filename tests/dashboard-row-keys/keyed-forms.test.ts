/**
 * T619: a client form seeded from a record keeps its typed text, ticks and
 * messages when the page hands it a different record without unmounting it.
 * Client-side links (`?edit=`, `?call=`, sort, page) do exactly that, and so
 * does a list that reorders. The 1.1 ticket form renamed Main Conference with
 * text typed for All Access that way, and a sponsor message typed for one
 * sponsor would have gone out as another.
 *
 * This is the lint for that class. Every place a server-rendered page renders a
 * client component that holds state (`useState`, `useActionState`,
 * `useFormAction`, `useReducer`, `defaultValue`, `defaultChecked`) must give it
 * `key={...}` naming the record, or be listed in SAFE below with the reason it
 * cannot carry one record's state onto another. A new unkeyed form fails here
 * until someone decides which it is.
 *
 * Not covered, on purpose: the shared primitives in `form.tsx` and `ui.tsx`
 * (their parent form is what gets keyed), the learn-page editor (one document,
 * its own block ids), and client components rendering other client components
 * (the outermost one, rendered by a page, is the unit that remounts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../apps/organizer/src');
const APP = join(SRC, 'app');

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
const rel = (p: string) => p.slice(SRC.length + 1);
const isClient = (s: string) => /^\s*['"]use client['"]/.test(s);
const HOLDS_STATE = /defaultValue|defaultChecked|useState\(|useFormAction\(|useActionState\(|useReducer\(/;
const PRIMITIVES = /^app\/\(dash\)\/(form|ui)\.tsx$|learn-page\//;

/** Client modules that hold state, and the components each exports. */
function statefulComponents(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const f of walk(SRC)) {
    const s = readFileSync(f, 'utf8');
    if (!isClient(s) || !HOLDS_STATE.test(s) || PRIMITIVES.test(rel(f))) continue;
    out.set(f, new Set([...s.matchAll(/export (?:default )?function ([A-Z]\w*)/g)].map((m) => m[1])));
  }
  return out;
}

export interface RenderSite {
  file: string;
  component: string;
  line: number;
  keyed: boolean;
}

/** Every render, by a server file under app/, of a stateful client component. */
export function renderSites(): RenderSite[] {
  const stateful = statefulComponents();
  const target = (from: string, spec: string) => {
    const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const ext of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) if (stateful.has(base + ext)) return base + ext;
    return null;
  };
  const sites: RenderSite[] = [];
  for (const f of walk(APP).filter((x) => x.endsWith('.tsx'))) {
    const s = readFileSync(f, 'utf8');
    if (isClient(s) || PRIMITIVES.test(rel(f))) continue;
    const names = new Set<string>();
    for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const t = target(f, m[2]);
      if (!t) continue;
      for (const raw of m[1].split(',')) {
        const n = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!;
        if (n && stateful.get(t)!.has(n)) names.add(n);
      }
    }
    for (const m of s.matchAll(/import\s+([A-Z]\w*)\s+from\s*['"]([^'"]+)['"]/g)) {
      const t = target(f, m[2]);
      if (t && stateful.get(t)!.size > 0) names.add(m[1]);
    }
    for (const name of names) {
      for (const m of s.matchAll(new RegExp(`<${name}(?=[\\s/>])`, 'g'))) {
        let i = m.index! + name.length + 1;
        for (let depth = 0; i < s.length; i++) {
          const c = s[i];
          if (c === '{') depth++;
          else if (c === '}') depth--;
          else if (c === '>' && depth === 0) break;
        }
        const tag = s.slice(m.index!, i + 1);
        sites.push({
          file: rel(f),
          component: name,
          line: s.slice(0, m.index!).split('\n').length,
          keyed: /\bkey=\{/.test(tag),
        });
      }
    }
  }
  return sites;
}

const NO_RECORD = 'holds no record: an add, invite, import or one-off action form';
const SETTINGS = 'the one settings document for the event; there is no other record to switch to';
const CONTROL = 'a page control (menu, search, scope picker, export, refresh timer) with no record of its own';
const CHROME = 'dashboard chrome, the same for every page';
const ROW_CELL = 'a cell of a Table whose rows are keyed by record id (rowKeys)';
const EDITOR_BY_ID = 'controlled inputs that hold every edit by record id inside the editor';
const AUDIENCE = 'one draft whose audience the person picks; the confirm names the audience it will send to';

/** `file|Component` → why an unkeyed render cannot carry one record's state onto another. */
const SAFE: Record<string, string> = {
  'app/(dash)/attendees/admin-settings/page.tsx|AdminSettingsForm': SETTINGS,
  'app/(dash)/attendees/admin-settings/page.tsx|InviteForm': NO_RECORD,
  'app/(dash)/attendees/admin-settings/page.tsx|BlogInviteForm': NO_RECORD,
  'app/(dash)/attendees/admin-settings/page.tsx|AppPeopleTable': 'a list keyed by uid inside the component',
  'app/(dash)/attendees/admin-settings/page.tsx|AppRoleSearch': CONTROL,
  'app/(dash)/attendees/call-for-volunteers/volunteer-manager/page.tsx|VolunteerForm': NO_RECORD,
  'app/(dash)/attendees/categories/page.tsx|AssignBar': 'the bulk bar; it posts whatever is ticked, and the ticks sit in rows keyed by rowKeys',
  'app/(dash)/attendees/categories/page.tsx|RowCheckbox': ROW_CELL,
  'app/(dash)/attendees/categories/page.tsx|CategoryEditor': EDITOR_BY_ID,
  'app/(dash)/attendees/certificates/page.tsx|EmailCertificatesForm': NO_RECORD,
  'app/(dash)/attendees/check-in-and-checkout/check-in/page.tsx|Dropdown': CONTROL,
  'app/(dash)/attendees/check-in-and-checkout/check-in/page.tsx|CreateListForm': NO_RECORD,
  'app/(dash)/attendees/check-in-and-checkout/check-in/page.tsx|DayScopeForm': CONTROL,
  'app/(dash)/attendees/check-in-and-checkout/check-in/page.tsx|SessionScopeForm': CONTROL,
  'app/(dash)/attendees/check-in-and-checkout/kiosk-check-in/page.tsx|KioskSetupForm': NO_RECORD,
  'app/(dash)/attendees/check-in-and-checkout/session-self-check-in/page.tsx|RoomDoorForm': CONTROL,
  'app/(dash)/attendees/manage-attendees/attendees/page.tsx|Dropdown': CONTROL,
  'app/(dash)/attendees/manage-attendees/attendees/page.tsx|RowActions': ROW_CELL,
  'app/(dash)/attendees/manage-attendees/attendees/page.tsx|AssignBar': 'the bulk bar; it posts whatever is ticked, and the ticks sit in rows keyed by rowKeys',
  'app/(dash)/attendees/manage-attendees/attendees/page.tsx|RowCheckbox': ROW_CELL,
  'app/(dash)/attendees/manage-attendees/attendees/page.tsx|ImportForm': NO_RECORD,
  'app/(dash)/attendees/name-badges/page.tsx|BadgeLayoutForm': SETTINGS,
  'app/(dash)/attendees/ticket-session-mapping/page.tsx|RestrictWorkshopsForm': NO_RECORD,
  'app/(dash)/content/agenda-center/session-manager/new/page.tsx|SessionForm': NO_RECORD,
  'app/(dash)/content/basics/page.tsx|BasicsForm': SETTINGS,
  'app/(dash)/content/basics/website-copy/page.tsx|CallPageForm': 'two fixed instances, one per page key, always in the same place',
  'app/(dash)/content/basics/website-copy/page.tsx|CodeOfConductForm': SETTINGS,
  'app/(dash)/content/branding-center/app-branding/page.tsx|AppContentForm': SETTINGS,
  'app/(dash)/content/branding-center/app-branding/page.tsx|DemoConferenceForm': SETTINGS,
  'app/(dash)/content/branding-center/app-branding/page.tsx|AppBrandingForm': SETTINGS,
  'app/(dash)/content/branding-center/branded-event-url/page.tsx|BrandedUrlForm': SETTINGS,
  'app/(dash)/content/call-for-speakers-abstracts/review/page.tsx|RefreshWhenStale': CONTROL,
  'app/(dash)/content/call-for-speakers-abstracts/reviewers/page.tsx|InviteReviewerForm': NO_RECORD,
  'app/(dash)/content/call-for-speakers-abstracts/rolling-review/page.tsx|CopyBlock': 'fixed text with a copy button',
  'app/(dash)/content/call-for-speakers-abstracts/submissions/[id]/page.tsx|CopyBlock': 'fixed text with a copy button',
  'app/(dash)/content/call-for-speakers-abstracts/submissions/page.tsx|BulkDecisionBar':
    'the bulk bar; it posts whatever is ticked, closes its confirm on any page change, and rolling Accept checks the exact ids',
  'app/(dash)/content/call-for-speakers-abstracts/submissions/page.tsx|SelectAllCheckbox': CONTROL,
  'app/(dash)/content/exhibitor-center/passport-contest/page.tsx|CsvDownload': CONTROL,
  'app/(dash)/content/exhibitor-center/passport-contest/page.tsx|DrawForm': NO_RECORD,
  'app/(dash)/content/exhibitor-center/passport-contest/page.tsx|MakeCodesForm': NO_RECORD,
  'app/(dash)/content/exhibitor-center/passport-contest/print/page.tsx|PrintCodesButton': CONTROL,
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|Dropdown': CONTROL,
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|RowActions': ROW_CELL,
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|RevokeLinkForm': 'the person picks the speaker in the form; it is seeded from no record',
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|SendLinkForm': 'the person picks the speaker in the form; it is seeded from no record',
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|AnnounceBar': 'the bulk bar; it posts whatever is ticked, and the ticks sit in rows keyed by rowKeys',
  'app/(dash)/content/speaker-center/speaker-manager/page.tsx|AnnounceSelectAll': CONTROL,
  'app/(dash)/content/sponsor-center/sponsor-manager/page.tsx|InviteNewSponsorForm': NO_RECORD,
  'app/(dash)/content/sponsor-center/sponsor-manager/page.tsx|PendingInvites': 'a list keyed by invite id inside the component',
  'app/(dash)/content/sponsor-center/sponsor-tiering/page.tsx|TierEditor': EDITOR_BY_ID,
  'app/(dash)/engagement/gamification/page.tsx|GamificationForm': SETTINGS,
  'app/(dash)/engagement/gamification/page.tsx|RecomputeButton': NO_RECORD,
  'app/(dash)/engagement/gamification/page.tsx|ResetScoresForm': NO_RECORD,
  'app/(dash)/layout.tsx|AccountMenu': CHROME,
  'app/(dash)/layout.tsx|AccountProvider': CHROME,
  'app/(dash)/layout.tsx|Sidebar': CHROME,
  'app/(dash)/layout.tsx|TopNav': CHROME,
  'app/(dash)/layout.tsx|FeatureSearch': CHROME,
  'app/(dash)/layout.tsx|Dropdown': CHROME,
  'app/(dash)/messaging/message-screen.tsx|MessageForm': AUDIENCE,
  'app/(dash)/messaging/page.tsx|DeskComposer': 'a new message; the person picks the recipient in the form',
  'app/(dash)/tickets/attendee-customization/attendee-categories/page.tsx|RuleEditor': 'each rule form inside is keyed by ticket type and category',
  'app/(dash)/tickets/exhibitor-ticket-setup/2-3-booth-selection/page.tsx|AddBoothForm': NO_RECORD,
  'app/(dash)/tickets/exhibitor-ticket-setup/2-3-booth-selection/page.tsx|AssignBoothForm': 'the person picks the booth and exhibitor in the form; seeded from no record',
  'app/(dash)/tickets/exhibitor-ticket-setup/2-6-offline-payment/page.tsx|ManualOrderForm': NO_RECORD,
  'app/(dash)/tickets/exhibitor-ticket-setup/pre-paid-exhibitors/page.tsx|ManualOrderForm': NO_RECORD,
  'app/(dash)/tickets/hubspot-connection-guide/page.tsx|ConnectionControls': SETTINGS,
  'app/(dash)/tickets/hubspot-connection-guide/page.tsx|MappingPanel': SETTINGS,
  'app/(dash)/tickets/hubspot-connection-guide/page.tsx|SyncAllButton': NO_RECORD,
  'app/(dash)/tickets/sponsor-ticket-setup/sponsor-tickets/page.tsx|PassCountForm': 'one form over every tier, each box named by tier id',
  'app/(dash)/tickets/ticket-marketing/email-campaign/page.tsx|CampaignForm': AUDIENCE,
  'app/(dash)/tickets/ticket-setup/1-3-confirmation-emails/page.tsx|NoteForm': SETTINGS,
  'app/(dash)/tickets/ticket-setup/1-3-confirmation-emails/page.tsx|WordingForm': SETTINGS,
  'app/(dash)/tickets/ticket-setup/1-6-abandoned-registration/page.tsx|ReminderForm': SETTINGS,
  'app/(dash)/tickets/ticket-setup/1-7-registration-settings/page.tsx|PolicyForm': SETTINGS,
  'app/(dash)/tickets/ticket-setup/discount-codes/page.tsx|CodeForm': NO_RECORD,
  'app/(dash)/tickets/ticket-setup/ticket-add-ons/page.tsx|MerchForm': 'the unkeyed one is the add form; each edit form is keyed by item id',
  'app/(dash)/tools/admin-control/code-access-control/page.tsx|CodeAccessForm': SETTINGS,
  'app/(dash)/tools/admin-control/post-event-access-duration/page.tsx|PostEventForm': SETTINGS,
  'app/(dash)/tools/moderator-tools/app-feedback/page.tsx|FeedbackThumb': ROW_CELL,
  'app/(dash)/tools/moderator-tools/app-feedback/page.tsx|NoScreenshot': ROW_CELL,
  'app/(dash)/tools/moderator-tools/session-chats/page.tsx|LiveRefresh': CONTROL,
  'app/(dash)/virtual-and-hybrid/logistics-management/emergency-manager/page.tsx|EmergencyForm': SETTINGS,
  'app/(screen)/attendees/check-in-and-checkout/kiosk-check-in/station/page.tsx|KioskApp': 'the station comes from the kiosk sign-in and cannot change on this page',
  'app/(screen)/engagement/live-polling/room/[sessionId]/[pollId]/page.tsx|RoomRefresh': CONTROL,
  'app/login/page.tsx|LoginForm': NO_RECORD,
  'app/request/page.tsx|RequestForm': NO_RECORD,
};

describe('stateful client forms are keyed by the record they show', () => {
  const sites = renderSites();

  it('finds the forms (the scan works)', () => {
    expect(sites.length).toBeGreaterThan(100);
    expect(sites.some((s) => s.component === 'TicketForm')).toBe(true);
  });

  it('keys every one, or lists it as safe with a reason', () => {
    const unkeyed = sites.filter((s) => !s.keyed && !SAFE[`${s.file}|${s.component}`]);
    expect(unkeyed.map((s) => `${s.file}:${s.line} <${s.component}>`)).toEqual([]);
  });

  it('lists nothing as safe that is no longer rendered unkeyed', () => {
    const live = new Set(sites.filter((s) => !s.keyed).map((s) => `${s.file}|${s.component}`));
    expect(Object.keys(SAFE).filter((k) => !live.has(k))).toEqual([]);
  });

  // The three the T619 re-gate drove in a browser.
  it.each([
    ['app/(dash)/tickets/ticket-setup/1-1-create-tickets/page.tsx', 'TicketForm', "key={editing?.id ?? 'new'}"],
    ['app/(dash)/content/documents-and-videos/documents/page.tsx', 'DocumentForm', "key={editing?.id ?? 'new'}"],
    ['app/(dash)/content/sponsor-center/sponsor-manager/page.tsx', 'SponsorMessageForm', 'key={editing.id}'],
    ['app/(dash)/content/sponsor-center/sponsor-manager/page.tsx', 'SponsorSessionsForm', 'key={editing.id}'],
    ['app/(dash)/content/sponsor-center/sponsor-manager/page.tsx', 'LeadSettingsForm', 'key={editing.id}'],
    ['app/(dash)/content/sponsor-center/sponsor-manager/page.tsx', 'ArchiveSponsorForm', 'key={editing.id}'],
  ])('%s keys <%s> by the record', (file, component, key) => {
    expect(readFileSync(join(SRC, file), 'utf8')).toContain(`<${component} ${key}`);
  });
});
