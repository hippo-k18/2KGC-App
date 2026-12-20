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
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scan } from './scan-keys';

const SRC = resolve(__dirname, '../../apps/organizer/src');
const EXCLUDED = (rel: string) => /^app\/\(dash\)\/(form|ui)\.tsx$|learn-page\//.test(rel);

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
const real = () => new Map(walk(SRC).map((f) => [f, readFileSync(f, 'utf8')]));

const NO_RECORD = 'holds no record: an add, invite, import or one-off action form';
const SETTINGS = 'the one settings document for the event; there is no other record to switch to';
const CONTROL = 'a page control (menu, search, scope picker, export, refresh timer) with no record of its own';
const CHROME = 'dashboard chrome, the same for every page';
const ROW_CELL = 'a cell of a Table whose rows are keyed by record id (rowKeys)';
const EDITOR_BY_ID = 'controlled inputs that hold every edit by record id inside the editor';
const SCREEN = 'a shared screen rendered once by its own route; another route remounts it';
const INSIDE_KEYED = (by: string) => `one of a group inside a component the page keys by ${by}, so the group remounts together`;
const AUDIENCE = 'one draft whose audience the person picks; the confirm names the audience it will send to';

/** `file|Component` → why an unkeyed render cannot carry one record's state onto another. */
const SAFE: Record<string, string> = {
  'app/(dash)/content/exhibitor-center/message-exhibitors/page.tsx|MessageScreen': SCREEN,
  'app/(dash)/content/speaker-center/message-speakers/page.tsx|MessageScreen': SCREEN,
  'app/(dash)/content/sponsor-center/message-sponsors/page.tsx|MessageScreen': SCREEN,
  'app/(dash)/engagement/1-1-meeting-scheduler/page.tsx|GatheringScreen': SCREEN,
  'app/(dash)/engagement/round-table/page.tsx|GatheringScreen': SCREEN,
  'app/(dash)/engagement/session-feedback/page.tsx|SurveyScreen': SCREEN,
  'app/(dash)/engagement/surveys/page.tsx|SurveyScreen': SCREEN,
  'app/(dash)/tickets/exhibitor-ticket-setup/2-2-question-forms/page.tsx|QuestionFormScreen': SCREEN,
  'app/(dash)/tickets/sponsor-ticket-setup/question-forms/page.tsx|QuestionFormScreen': SCREEN,
  'app/(dash)/tickets/ticket-setup/1-2-question-forms/page.tsx|QuestionFormScreen': SCREEN,
  'app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections.tsx|SponsorOnboardingPanel': INSIDE_KEYED('sponsor'),
  'app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections.tsx|SponsorSessionsForm': INSIDE_KEYED('sponsor'),
  'app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections.tsx|SponsorMessageForm': INSIDE_KEYED('sponsor'),
  'app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections.tsx|LeadSettingsForm': INSIDE_KEYED('sponsor'),
  'app/(dash)/content/sponsor-center/sponsor-manager/sponsor-record-sections.tsx|ArchiveSponsorForm': INSIDE_KEYED('sponsor'),
  'app/(dash)/tickets/ticket-setup/1-1-create-tickets/edit-forms.tsx|TicketForm': INSIDE_KEYED('ticket'),
  'app/(dash)/tickets/ticket-setup/1-1-create-tickets/edit-forms.tsx|SoldCountForm': INSIDE_KEYED('ticket'),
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
  const { sites, duplicateKeys } = scan(real(), { src: SRC, excluded: EXCLUDED });

  it('finds the forms (the scan works)', () => {
    expect(sites.length).toBeGreaterThan(100);
    expect(sites.some((s) => s.component === 'TicketEditForms')).toBe(true);
    expect(sites.some((s) => s.component === 'SponsorRecordSections')).toBe(true);
  });

  it('keys every one, or lists it as safe with a reason', () => {
    const unkeyed = sites.filter((s) => !s.key && !SAFE[`${s.file}|${s.component}`]);
    expect(unkeyed.map((s) => `${s.file}:${s.line} <${s.component}>`)).toEqual([]);
  });

  it('lists nothing as safe that is no longer rendered unkeyed', () => {
    const live = new Set(sites.filter((s) => !s.key).map((s) => `${s.file}|${s.component}`));
    expect(Object.keys(SAFE).filter((k) => !live.has(k))).toEqual([]);
  });

  // Two siblings with one key make React keep the old record's forms on screen beside the new
  // ones (the T619 round-3 gate: AbbVie's message form under "Edit Stardog").
  it('never gives a stateful form a key used elsewhere in the same file', () => {
    expect(duplicateKeys).toEqual([]);
  });

  it.each([
    ['app/(dash)/tickets/ticket-setup/1-1-create-tickets/page.tsx', 'TicketEditForms', "key={`TicketEditForms:${editing?.id ?? 'new'}`}"],
    ['app/(dash)/content/documents-and-videos/documents/page.tsx', 'DocumentForm', "key={`DocumentForm:${editing?.id ?? 'new'}`}"],
    ['app/(dash)/content/sponsor-center/sponsor-manager/page.tsx', 'SponsorRecordSections', 'key={`SponsorRecordSections:${editing.id}`}'],
  ])('%s keys <%s> by the record', (file, component, key) => {
    const src = readFileSync(join(SRC, file), 'utf8');
    expect(src.replace(/\s+/g, ' ')).toContain(`<${component} ${key}`);
  });
});

describe('the scanner itself', () => {
  const root = '/v/src';
  const files = (entries: Record<string, string>) => new Map(Object.entries(entries).map(([k, v]) => [`${root}/${k}`, v]));
  const FORM = `'use client';\nimport { useState } from 'react';\nconst seeded = () => useState(0);\n`;
  const run = (entries: Record<string, string>) => scan(files(entries), { src: root, excluded: () => false });
  const unkeyed = (entries: Record<string, string>) => run(entries).sites.filter((s) => !s.key).map((s) => s.component);

  it('flags an unkeyed `export function` form', () => {
    expect(unkeyed({ 'f.tsx': `${FORM}export function PlantForm() { useState(0); }`, 'p.tsx': `import { PlantForm } from './f';\n<PlantForm existing={x} />` })).toEqual(['PlantForm']);
  });
  it('treats a literal key as no key', () => {
    expect(unkeyed({ 'f.tsx': `${FORM}export function PlantForm() {}`, 'p.tsx': `import { PlantForm } from './f';\n<PlantForm key="fixed" />` })).toEqual(['PlantForm']);
  });
  it('sees `export const` arrow components', () => {
    expect(unkeyed({ 'f.tsx': `${FORM}export const ArrowForm = () => null;`, 'p.tsx': `import { ArrowForm } from './f';\n<ArrowForm />` })).toEqual(['ArrowForm']);
  });
  it('sees a client wrapper with no state of its own', () => {
    expect(
      unkeyed({
        'f.tsx': `${FORM}export function PlantForm() {}`,
        'w.tsx': `'use client';\nimport { PlantForm } from './f';\nexport function Wrapper() { return <PlantForm />; }`,
        'p.tsx': `import { Wrapper } from './w';\n<Wrapper />`,
      }),
    ).toEqual(['Wrapper']);
  });
  it('sees a server wrapper, and the forms inside it', () => {
    expect(
      unkeyed({
        'f.tsx': `${FORM}export function PlantForm() {}`,
        'w.tsx': `import { PlantForm } from './f';\nexport function Group() { return <PlantForm />; }`,
        'p.tsx': `import { Group } from './w';\n<Group />`,
      }).sort(),
    ).toEqual(['Group', 'PlantForm']);
  });
  it('sees namespace imports', () => {
    expect(unkeyed({ 'f.tsx': `${FORM}export function PlantForm() {}`, 'p.tsx': `import * as G from './f';\n<G.PlantForm />` })).toEqual(['PlantForm']);
  });
  it('sees re-exports through a barrel', () => {
    expect(
      unkeyed({
        'f.tsx': `${FORM}export function PlantForm() {}`,
        'index.ts': `export { PlantForm as Renamed } from './f';`,
        'p.tsx': `import { Renamed } from './index';\n<Renamed />`,
      }),
    ).toEqual(['Renamed']);
  });
  it('flags one key on two sibling forms, and passes distinct ones', () => {
    const f = { 'f.tsx': `${FORM}export function A() {}\nexport function B() {}` };
    expect(run({ ...f, 'p.tsx': `import { A, B } from './f';\n<><A key={x.id} /><B key={x.id} /></>` }).duplicateKeys).toHaveLength(1);
    expect(run({ ...f, 'p.tsx': `import { A, B } from './f';\n<><A key={\`A:\${x.id}\`} /><B key={\`B:\${x.id}\`} /></>` }).duplicateKeys).toEqual([]);
  });
});
