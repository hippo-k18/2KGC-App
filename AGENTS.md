# Working in this repo

Read this before writing any code.

## What this is

A cross-platform native mobile app — a Whova alternative for Knowledge Graph
Conference 2027 — running on **both iPhone and Android** from one codebase.

It is **not** a web app. An earlier version was Next.js; it was replaced
entirely in July 2026. If you find advice referring to `proxy.ts`, App Router,
PWA manifests, service workers or `NEXT_PUBLIC_*`, it is describing the dead
version. Ignore it.

## Stack

Expo SDK **57.0.28** · React Native 0.86.3 · React 19.2.3 · expo-router 57.0.26
· TypeScript · Firebase (Firestore, Auth, Storage) · Zod · date-fns

**These versions are probably newer than your training data.** Verify APIs
against the installed type definitions under `node_modules/`, not from memory
and not from web tutorials. Tutorials written for SDK 54 and older will
mislead you — see gotcha 2.

## Current state

All five tabs are built and render real data from Firestore: Home (now/next,
announcements), Agenda (day tabs, track filters, search, session detail, add to
schedule), People (attendees / speakers / sponsors segments), Community (posting,
replies, reactions) and Me (profile, my schedule, privacy). Messages is a header
icon with an unread badge rather than a tab.

There is also a marketing/ticketing website at `apps/web/` (Next.js, Stripe
Checkout, port 3200) and the **organizer dashboard at `apps/organizer/`** — a
one-to-one rebuild of Whova's EMS chrome and information architecture, port
3100. **Neither is a root workspace member** — that is deliberate, and it means
you install and run each from its own directory.

`apps/organizer` replaced an earlier, deliberately-plain console at
`apps/console/`, which was **deleted in August 2026** once the dashboard carried
the same screens. A reference to `apps/console` anywhere is stale. The dashboard
has Whova's navigation tree (215 paths, lifted from Whova's own shipped bundle
rather than reconstructed from help articles) and Whova's visual chrome. Read
`apps/organizer/README.md` before touching it — in particular the note that
where `nav.ts` and `whova-rebuild/research/02-organizer-backend.md` §1 disagree
about tab order, **`nav.ts` wins**, because it came from the live product.

**The money path.** Ticketing came in-house in August 2026 and is real:
`ticketTypes` in Firestore is the single source of truth for prices (there is
**no hard-coded fallback** — an empty collection throws rather than charging a
stale price, so `npm run seed` is required for local work), Stripe hosted
Checkout and Stripe Invoicing both write `orders`, and the dashboard's Tickets
tab reads and refunds them. Three things are easy to get wrong here and are
documented in place: a webhook replay must not un-refund an order or restamp its
`purchasedAt`; a *partial* refund leaves the ticket valid; and an invoice is
**one** order with several `items`, not one order per seat.

Shared server-side domain logic — `ensureRegistration`, the email templates and
the order-token HMAC — lives in **`@kgc/scripts/src/lib/`**, not in either
website, because `apps/web` and `apps/organizer` both need it and neither can
import the other. The package's name is now a poor description of its job. A
second copy of `ensureRegistration` would own `qrSecret` and `claimCode`, and the
day the copies disagreed is the day a badge stops scanning while somebody holds
it at the desk. `SETUP-PAYMENTS.md` lists the accounts and keys that turn it on;
`PAYMENTS.md` records why Stripe rather than Eventbrite.

**Built end to end:** the check-in loop. Ticket purchase on the website →
account provisioned from that purchase → confirmation page behind an HMAC
capability token → sign-in → the badge QR at `me/badge` → a scan at the
dashboard's desk → an idempotent `checkIns` document, with the badge reflecting
it live. Verified as one continuous run, not screen by screen.

**Deployed, as of 2026-08-28.** This is no longer a localhost project. Firestore
rules, 16 composite indexes and 6 field overrides are **live** on
`kgc-conference-app-and-website`, applied through `scripts/ops/deploy-rules.mjs`
and `deploy-indexes.mjs`. Both websites are on Netlify and the attendee app is
hosted on the web. Any doc that says rules are "written but never applied" is
stale.

★ **The `serviceusage` 403 that forced those two scripts is gone, re-verified
2026-08-31.** Blaze was enabled on the project, and that enabled the APIs the
pre-flight was failing on — `serviceusage.services.list` now returns 51 enabled
services. `firebase deploy` gets past the pre-flight. The ops scripts still work
and are still the documented path for rules and indexes, but the reason given
for them here no longer holds; keep them because they are known-good, not
because the CLI is refused.

**Not built or only partly wired**, re-measured 2026-08-31:

- **Everything in `functions/` waits on one IAM grant, not on code.** There are
  now **14 deployable units** — 10 Firestore triggers, 2 Cloud Tasks handlers
  and the 2 public OTP callables — with **55 passing tests**. The grant is
  named precisely, re-verified 2026-08-31 by running the deploy: it is
  `iam.serviceAccounts.ActAs` on
  `kgc-conference-app-and-website@appspot.gserviceaccount.com`, and neither the
  signed-in account (`roles/firebase.admin`) nor the Admin SDK service account
  carries it. It is **not** the old `serviceusage` 403 and **not** Blaze — both
  of those are resolved. Only `roles/owner` can grant it, and the owner is
  `francois@knowledgegraph.tech`; `OWNER-ACTIONS.md` §3 has the exact ask. Until
  then Session Q&A and poll tallies stay inert on the live project, and the app
  works around the three counter cases by counting client-side.
- **Push (T562, build 12):** the app registers its raw APNs token (expo-notifications
  `getDevicePushTokenAsync`, no Expo push service) at `users/{uid}/pushTokens/{deviceId}`,
  and the servers send straight to APNs over HTTP/2 with a .p8 key
  (`scripts/src/lib/push/`): announcements and agenda changes from the dashboard,
  direct messages from www's `/api/push/message`. No `APNS_*` env means every send is
  logged and skipped. Android FCM is behind `PUSH_FCM=1`. Me › Notifications holds the
  four switches (`notificationPrefs`). `users/{uid}/fcmTokens` is the old, unused shape.
- **File upload works, end to end, as of 2026-09-01.**
  `apps/organizer/src/lib/uploads.ts` is the writer `storage.rules` never had,
  wired to exhibitor, sponsor and speaker images.
  ★ **The Storage blocker is gone.** For months this file said the bucket had
  never been created and that `firebasestorage.googleapis.com` was not enabled.
  Both were true and both were fixed on 2026-09-01: the bucket
  `kgc-conference-app-and-website.firebasestorage.app` exists, the API reports
  `ENABLED`, and `storage.rules` is published to it — proven by a round trip
  rather than by a console screen, a 70-byte PNG written with the Admin SDK,
  fetched anonymously through its token URL and deleted. `OWNER-ACTIONS.md` §1
  and §3b are the record.
  ⚠️ Do not reintroduce the old claim. Five dashboard screens still repeated
  "the bucket has never been created" a week after it had, because they were
  copied from each other and from this paragraph. If you are about to write on
  a screen that uploads are impossible, check `OWNER-ACTIONS.md` first.
  ⚠️ One fix went in with the bucket and is worth knowing: `storage.rules` had
  match blocks for `avatars`, `sessions`, `sponsors` and `exhibitors` but not
  `speakers`, which is the third folder `uploads.ts` writes to. Nothing had
  noticed because every render goes through the `?alt=media&token=` URL, which
  does not evaluate the rules file at all — so a rules gap in this project is
  invisible to the app that depends on it.
- **Badge *printing*** goes through the browser's print dialog, since T535:
  the attendee-facing kiosk (Attendees › Check-in › Kiosk Check-in) prints one
  badge per check-in, and the desk reprints from Attendee Check-in. Chrome's
  `--kiosk-printing` makes it silent. `badgeTemplates` and `badgePrintJobs`
  (ZPL over TCP) are still only modelled and nothing writes them.

**`BUILD-PLAN.md` is the current measurement (2026-08-31)** and supersedes
`ROADMAP.md`, which counted screens where the binding constraint was
capabilities. `whova-rebuild/` remains a research archive from 15–18 August.

**Demo mode is gone, as of 2026-08-31** (BUILD-PLAN 1.4–1.8). `DEMO_MODE`,
`EXPO_PUBLIC_DEMO_MODE`, both `demo-panel.tsx` files, the printed credentials,
the `demo`/`123` sign-in mapping, `OPEN_SIGNIN` and the in-memory fixture
Firestore have all been deleted. One thing survives by explicit request: the two
sign-in boxes on each login screen. **The three card boxes on `/tickets` were
removed on 2026-08-31**, also at the owner's request — a form that asks for a
PAN and then hands the buyer to Stripe to type it again reads as a bug, and a
field shaped like a card number is a field somebody eventually wires up.
Three consequences to know before you read older docs:

- **The purchase path fails closed.** With `STRIPE_SECRET_KEY` unset,
  `/tickets` says so on the page, the pay button is disabled and
  `startCheckout` refuses before it reads a tier. There is no branch that
  completes a sale without a processor any more. There is still no Stripe key in
  this repo, so **nothing can currently be bought** — that is the intended state,
  not a regression (`OWNER-ACTIONS.md` §2).
- **A missing service-account credential is now a startup failure** in
  `apps/organizer`, not a silent swap to `fixture.json`. `db()` throws with the
  three variables named.
- **There is no card entry on `/tickets` at all.** The three boxes that used to
  sit there reached no processor — no `name` attribute, nothing submitted — and
  are gone as of 2026-08-31, along with their `.card-fields` CSS. The real card
  entry is on `checkout.stripe.com` after the button. BUILD-PLAN 1.6 / D-2 is
  what would put card entry back on the page for real: a Stripe Payment Element
  bound to a PaymentIntent, which needs a publishable key this repo lacks.

**The demo recording at `demo/` is a build artefact of that removal.** It is
deliberately not a workspace member — the same arrangement as the two websites,
for the same reason — and it drove Playwright against the three **deployed**
sites and the live Firestore project. ⚠️ **Acts one and two no longer run**: act
one depended on the payment bypass and act two on the shared password. The
banner at the top of `demo/README.md` says exactly what fails and what would fix
it. The finished `.mp4` in `demo/out/` is unaffected. ⚠️ The earlier recorded run
left state on the live project — a demo order, and `ticketTypes/main-conference`
at the price the video changed it to (**$699 live against $799 in the seed**,
still unreconciled as of 2026-08-31; its `featured` flag was corrected to `true`
on that date so the tier renders as the second headline panel again). `scripts/ops/reset-demo-sales.mjs` clears
the order and not the price.

**Two decisions that are settled, so do not re-open them:**

- **Dashboard sign-in is an email and a six-digit code, since 2026-09-26.**
  The owner replaced the passphrase with the blog editor's scheme: an address
  not on the list is told "Email not recognised", no code is sent. Owners are
  `CONSOLE_ALLOWLIST` (the two owner addresses only); team members and blog
  writers are both managed on Attendees › Admin Settings. Refunds, erasures and
  mass sends ask for a fresh emailed code (`reauthenticate()` in
  `apps/organizer/src/lib/auth.ts`). The history below is kept for context.
  Earlier: **Dashboard sign-in stays email + passphrase.** No SSO, no MFA. Comments and
  docs that promised "Google SSO with enforced MFA (DECISIONS.md #5)" were
  withdrawn on 2026-08-28; what the shared secret costs is written down in
  `apps/organizer/src/lib/auth.ts`. ⚠️ On 2026-08-31 the allowlist was cut to
  the single address `demo@knowledgegraph.tech` and `MIN_LIVE_PASSPHRASE` was
  lowered from 12 to 7 for a short shared passphrase (since retired), at the owner's
  request. The live dashboard is therefore a seven-character shared secret in
  front of the Admin SDK; rotate it before the event runs on real attendees.
  ⚠️ **The app has a hand-made account as of 2026-09-09**:
  `demo@knowledgegraph.tech` (password: see orchestrator/reports/T223.md), a real Firebase Auth user provisioned
  by `scripts/ops/create-demo-account.ts` because the six-digit code only
  reaches `hartigandeely@gmail.com` until the Resend domain is verified, so a
  rehearsal on any other machine could not sign in at all. It is a plain
  attendee (`roles: ['attendee']`, no organizer claim) with
  `mustChangePassword: false` so it lands on Home rather than
  `/change-password`. **`login.tsx` is unchanged** — no mapping layer, no demo
  branch in the sign-in box; the account is the only thing that is special, and
  `--delete --email demo@knowledgegraph.tech` removes it. Do not re-add a
  client-side shortcut in its place: the one that turned `demo` / `123` into a
  live credential was removed for a reason. It deliberately reuses the **same
  address as the dashboard**, because that is the one already in muscle memory —
  a `.com` variant existed for a few hours on 2026-09-09 and was deleted for
  exactly that reason. The two remain unrelated credentials on unrelated surfaces: the
  dashboard checks an allowlist and a passphrase, the app checks Firebase Auth,
  and revoking one leaves the other standing.
- **The dashboard's gap notes are behind `SHOW_GAP_NOTES`.** 126 "Not built
  here" panels, 8 gap cards, 8 grey tags and the sign-in banner render only when
  it is `1`. Use `GapPanel` / `GapTag` from `(dash)/ui.tsx` for any new one —
  never a bare `Panel` — or it will show up unannounced. See
  `apps/organizer/src/lib/gap-notes.ts`. (BUILD-PLAN D-4 keeps this flag; it is
  not part of demo mode, and the notes are accurate statements about real gaps.)

As of WP-01 this is an **npm workspace monorepo**, not a single Expo project at the
repo root. `models.ts` and `collections.ts` moved out of the app into
`packages/shared`, because Cloud Functions (WP-02) and the future admin console need
the same document types and must not duplicate them.

```
package.json               workspaces: ["app", "functions", "packages/*", "scripts"]
firestore.rules · firestore.indexes.json · storage.rules · firebase.json · .firebaserc
tests/rules/                203 tests — the security boundary
tests/qr/                   9 tests — the badge QR encoder, against a reference encoder
functions/                  the aggregate triggers, written and tested against the
                            emulator. `npm run test:functions`. NOT deployed —
                            deploying needs Blaze; running them locally does not.
  SPEC.md                   what each trigger writes, and what it must not do
packages/shared/
  package.json              "@kgc/shared" — plain TS, no React, no Firebase SDK import.
                            "type": "module", so index.ts re-exports use `.js`
                            specifiers. Dropping them builds fine and breaks Node.
  src/
    models.ts               every Firestore document shape
    collections.ts          collection names — never spell them as string literals
    event.ts                EVENT_ID and TIME_ZONE — shared so they cannot drift
    index.ts                re-exports all three
scripts/                    "@kgc/scripts" — Admin SDK tooling, runs on a laptop
  src/
    seed-demo.ts            `npm run seed` — idempotent demo data
    import-whova.ts         `npm run import:whova` — the generic CSV importer
    lib/time.ts             wall clock → UTC + day key. The riskiest code here;
                            lib/time.test.ts pins it.
app/
  package.json
  app.json · tsconfig.json
  metro.config.js           extends watchFolders/nodeModulesPaths for the workspace —
                             see "How to verify a change"
  .env.example
  src/
    app/
      _layout.tsx            root stack, theme, auth providers, splash
      index.tsx              routes to /login or /home
      login.tsx              sign-in: Sign in with Apple (iPhone, T553) and with
                             Google (T477) first, then an emailed six-digit code
                             (which covers every address), then email + password
      +not-found.tsx
      (tabs)/
        _layout.tsx          Home · Agenda · People · Community · Me
        home/ agenda/ people/ community/ me/
                             agenda and people have [id]/[uid] detail routes;
                             community has [id]; me has schedule.tsx and
                             badge.tsx — the check-in QR
      messages/              inbox + [threadId] — deliberately NOT a tab
    components/              text, screen, tab-header, list-row, session-card,
                             filter-chip, avatar, empty-state, messages-button,
                             button, segmented-control, search-field, round-button
    config/event.ts          re-exports EVENT from @kgc/shared
    lib/data/                one hook module per domain; use-collection.ts is the
                             error-safe listener every one of them should use.
                             badge.ts holds the QR-payload decision — read its
                             header before touching anything check-in shaped.
    lib/qr/encode.ts         a dependency-free QR encoder. Hand-rolled because
                             every npm QR component needs react-native-svg, and
                             Expo Go ships a fixed set of native modules.
    constants/theme.ts       every colour (light and dark), spacing, radii: the
                             T458 redesign's tokens; screens read them via useTheme()
    hooks/use-theme.ts
    lib/
      auth/                  auth-provider.tsx — real Firebase auth
      firebase/              client.ts — collections now live in @kgc/shared
    types/
      firebase-auth-rn.d.ts  a type patch — see gotcha 5
```

Path aliases: `@/*` → `app/src/*`, `@/assets/*` → `app/assets/*`, both resolved from
inside the `app` workspace. `@kgc/shared` is a real npm workspace package — `npm
install` at the repo root symlinks it into the root `node_modules`, there is no
build step, and its `package.json` `main`/`types` point straight at `src/index.ts`.

`.env.local` lives at `app/.env.local`. Set `EXPO_PUBLIC_USE_EMULATOR=1` to run
against the local Firestore/Auth emulators with seeded data — that is the normal
way to develop, and it needs neither credentials nor the Blaze plan. On a physical
device set `EXPO_PUBLIC_EMULATOR_HOST` to your Mac's LAN IP, because `localhost` on
a phone means the phone. The emulators must also be bound to `0.0.0.0`
(`firebase.json` already does this) or the device cannot reach them.

**The emulator does not enforce composite indexes.** A query with no matching entry
in `firestore.indexes.json` works locally and fails with `failed-precondition` in
production. Two screens shipped broken this way and nobody noticed, because the
hooks render an empty state on error. Add the index when you add the query.

**It does not enforce `fieldOverrides` either, and that bit harder.** An override
of `"indexes": []` turns *single-field* indexing off for a field, which makes any
`orderBy` on it fail in production — and the emulator ignores index configuration
completely, so the query passes every local run. `scanEvents.scannedAt` was
overridden to `[]` while `recentScanEvents()` ordered by it: the console's scan log
would have failed the first time it was opened live. The override has been removed
(DESCENDING re-enabled) and the reasoning is recorded in the `recentScanEvents()`
docblock in `apps/organizer/src/lib/checkin.ts`, because JSON cannot hold a comment.
When you read an override, check nothing orders by that field.

## How to verify a change

Run from the repo root:

```bash
npm run typecheck                    # forwards to the app workspace
npm run typecheck --workspace=@kgc/scripts
npm run test:rules                   # 203 tests against firestore.rules
npm test                             # 362 unit tests — INCLUDES test:programme
npm run test:commerce                # 84 tests: fulfilment, refunds, provisioning, multi-seat
npm run test:cfa                     # 64 tests: the call-for-abstracts write paths, on the emulator
npm run test:programme               # 149 tests: conflicts, CSV, speed-networking, attendance
npm run test:functions               # 55 tests: the triggers and callables, on the emulator
npm run test:denormalise             # 25 tests: the session-cache fan-out and reconcile
npm run test:attendance              # 10 tests: scoped check-in lists
npm run test:programme-import        # 9 tests: the session/speaker/track importer
npm run smoke                        # all 173 dashboard screens, against a seeded emulator
```

**748 distinct tests**, green as of 2026-08-31. `npm test` already runs
`tests/programme`, so adding the two does not give a total.

⚠️ **Do not trust a test count you read in a doc — run the suite.** Every number
above was wrong on 2026-08-30, some by a wide margin: `test:functions` was
documented as 14 when the real baseline was 32, and three agents in one session
were handed a stale figure by a brief that quoted this file. If a count here
disagrees with what the runner prints, the runner is right and this line is the
bug.

⚠️ `npm run smoke` and
`npm run build` in `apps/organizer` both write `.next`, so a dev server running
on :3100 makes either of them fail with `Cannot find module for page: /_document`
or a `MODULE_NOT_FOUND` on `webpack-runtime`. Stop the dev server first; the
error names a page, not the collision, which is why this costs half an hour every
time somebody rediscovers it.

⚠️ **`apps/web` has the same collision, and it fails silently.** `npm run build`
there overwrites the `.next` a dev server on :3200 is serving from, and the
symptom is not an error at all — the build succeeds, the dev server keeps
answering 200, and every page renders as **unstyled HTML** because the CSS
chunk it is linking to no longer exists. Nothing in the terminal says so; you
find out by looking at a screenshot and thinking you have broken the
stylesheet. Stop the dev server before building, or restart it and `rm -rf
.next` afterwards.

**`server-only` and Vitest do not mix.** A module importing it throws outside a
Server Component, so logic worth testing has to live beside the fetch rather
than inside it — `lib/conflicts-core.ts` (pure, tested) versus
`lib/conflicts.ts` (`server-only`, fetches). Follow that split for anything with
arithmetic in it.

The two websites are not workspace members, so they are checked from their own
directories:

```bash
cd apps/web       && npm run typecheck && npm run build
cd apps/organizer && npm run typecheck && npm run build
```

`test:rules` runs the Firestore emulator, which **requires Java**. If you see
"Unable to locate a Java Runtime":

```bash
brew install openjdk
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"   # add to ~/.zshrc to persist
```

Then, from inside `app/` — Metro needs to run from the actual Expo project root,
there is no root-level equivalent:

```bash
npx expo export --platform ios
npx expo export --platform android   # do not skip this one
```

Typecheck alone is **not sufficient** — it does not catch module-resolution
failures. Bundling both platforms does. Android has been broken by iOS-only
code more than once here, and the monorepo move added a second way for that class
of bug to appear: `app/metro.config.js` has to explicitly add the workspace root to
`watchFolders` and `resolver.nodeModulesPaths`, because Metro (unlike `tsc`) does not
walk up the tree to find `@kgc/shared`'s hoisted symlink on its own. If that config
ever regresses, `tsc` stays green while both exports fail.

Setup and run instructions for humans are in `README.md`.

## Gotchas that have already caused real bugs

**1. Expo Go supports exactly one SDK — currently 57.**
The App Store and Play Store Expo Go (57.0.9 as of 2026-10-12) opens only SDK
57 projects; anything else gets "Project is incompatible with this version of
Expo Go", and it cannot be fixed from the Expo Go side. The app moved from 54
to 57 on 2026-10-12 (T222) so anyone can open it in store Expo Go
(`app/scripts/expo-go-share.sh`). When Expo Go moves to SDK 58, the shared
link stops opening until the project follows. Current Expo Go SDK:
<https://expo.dev/go>, or `expoGoSdkVersion` at
<https://api.expo.dev/v2/versions/latest>.
`EXPO_PUBLIC_PREVIEW_DEMO_EMAIL`/`_PASSWORD` (the preview click-through login: the real sign-in greyed out, one "Enter the app" button into the read-only demo account) must **never** be set in `app/.env*`, `eas.json` or EAS environment variables on expo.dev: Expo compiles them into every build made there, and a store build would then show every user the demo-only login. Export them in the shell only, for a preview or TestFlight preview build.

**2. Native tabs use the SDK 55+ API, which differs from older docs.**

```tsx
// SDK 55+ — correct here. Icon and Label hang off NativeTabs.Trigger.
import { NativeTabs } from 'expo-router/unstable-native-tabs';

<NativeTabs.Trigger name="home">
  <NativeTabs.Trigger.Icon sf="house.fill" md="home" />
  <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
</NativeTabs.Trigger>

// SDK 54 — WRONG here, will not compile
import { Icon, Label } from 'expo-router/unstable-native-tabs';
```

**3. Every tab icon must be specified twice.**
`sf` is SF Symbols and is **iOS-only**. Supplying only `sf` leaves Android with
labels and no icons at all. Always pair it with `md`, a Material Symbols name:

```tsx
<NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
```

Android icon names: <https://fonts.google.com/icons>.

**4. React Navigation now ships inside expo-router.**
There is no `@react-navigation/*` package in this app any more. Import
`ThemeProvider`, `DefaultTheme` and `DarkTheme` from `expo-router`, and the
lower-level pieces (`useNavigationState`, `HeaderBackContext`) from
`expo-router/react-navigation`.

**5. `getReactNativePersistence` is missing from `firebase/auth`'s types.**
It exists at runtime but not in the declarations, because the umbrella
package's `types` field points at a browser-only file.
`app/src/types/firebase-auth-rn.d.ts` patches this with a module augmentation.
**Do not "fix" it by adding `@firebase/auth` as a direct dependency** — a second
copy at a different version yields two separate auth instances and fails in
confusing ways.

**6. Firebase must stay lazily initialised.**
`app/src/lib/firebase/client.ts` initialises inside functions, never at module
scope. Eager initialisation crashes the app when `.env.local` is absent.

**8. Three copies of `firebase-admin` exist, and sentinels do not cross them.**
`apps/web`, `apps/organizer` and `scripts` each resolve their own install —
deliberate, because the two websites are not workspace members. But
`FieldValue.serverTimestamp()` and `Timestamp.now()` are **class instances** that
Firestore validates with `instanceof`, so one built in `@kgc/scripts` and handed
to a store created in `apps/web` fails the entire write:

```
Value for argument "data" is not a valid Firestore document.
Couldn't serialize object of type "l" (found in field "createdAt").
```

This took the whole purchase flow down in August 2026 and **the 205 tests did not
catch it**, because they resolve a single copy. Only running the real app found
it. Rule: **never construct a Firestore sentinel inside `@kgc/scripts`** — use a
native `Date`, which is a global and converts on write. Sentinels are fine inside
an app that owns its own store.

**9. `x || undefined` on a merge write means a field can never be cleared.**
The stores run with `ignoreUndefinedProperties`, so on a `set(…, { merge: true })`
an `undefined` value writes **no key at all**. The old value survives, and the
action still returns "Saved". An organizer who deletes a wrong contact email and
is told it saved still has the wrong contact email.

```ts
contactEmail: contactEmail || undefined,          // silently keeps the old value
contactEmail: contactEmail || FieldValue.delete(), // actually clears it
```

Found live in `exhibitor-manager/actions.ts` and `engagement/survey-actions.ts`
on 2026-08-31, both fixed; `lib/campaigns.ts` `saveLink()` had it right and is
the example to copy. It is easy to reintroduce because the broken form reads
more naturally and typechecks identically. ⚠️ It bites hardest on a field whose
*absence* is meaningful — a session's `roomId`, a survey's `sessionId` — where
"cannot be un-set" is a record permanently pointing at the wrong thing. Nested
maps need the same care: under `merge` they merge key by key, so name every key
on every write rather than sending a partial map. ⚠️ **That nested case was
found live on 2026-09-06**, in `apps/web/src/lib/submissions.ts`: the abstract
portal used `FieldValue.delete()` correctly in all four *top-level* places and
then wrote `answers` as the map the validator returned, which holds only the
questions that were answered — so an author who cleared an answer was told
"Saved" and carried the old text into review. Four correct uses in one file did
not prevent the fifth from being wrong, because the map does not look like a
field. `tests/cfa/portal.test.ts` now pins it, in both directions: an emptied
answer is deleted, and an answer to a question the organizers have since
withdrawn is kept.

**7. Env vars need the `EXPO_PUBLIC_` prefix** and are compiled into the bundle.
After changing them restart with `npx expo start -c`; a plain restart will not
pick them up.

## Data model

Typed in `packages/shared/src/models.ts`, imported as `@kgc/shared`. Collection
names live in `packages/shared/src/collections.ts` — **never** spell them as
string literals.

**Top-level:** `registrations`, `users`, `directory`, `sessions`, `speakers`,
`sponsors`, `tracks`, `rooms`, `threads`, `communityPosts`, `announcements`,
`ticketTypes`, `orders`, `emailLog`, `sessionSeats`, `pages`, plus the
modelled-but-unbuilt `checkInStations`, `badgeTemplates`, `badgePrintJobs`.

`pages` is the organizer's own content pages — venue notes, travel, an FAQ.
Authored on Content › Branding Center › Customize Resources, served by the
website at `/{slug}` and listed in the app on Home › Documents. The body is
Markdown in the subset `packages/shared/src/rich-text-core.ts` parses, and that
parser returns **blocks, never markup**: the website, the phone and the
dashboard preview each render the same array with their own leaf components, so
there is no HTML path for a `<script>` typed into the editor to travel down. Do
not add an `html` block kind, and do not render a span's text with
`dangerouslySetInnerHTML`.

Added by the August 2026 dashboard build-out, all **server-only** and all
without a `firestore.rules` match block — every write is Admin-SDK, and they
must not get one:

- `booths` — the exhibition floor plan. Keyed by booth number, so a double
  assignment is a failed transaction rather than a race. This is the one
  allocation in the product that is **not** an optimistic counter.
- `contacts` — marketing contacts who hold no ticket. ⚠️ `unsubscribedAt` is
  never cleared by an import; mailing somebody who opted out takes the *ticket
  receipts* down with the newsletter.
- `campaignLinks` — tracked short links, counted by the `/r/{code}` redirect
  itself rather than by a trigger, so none of it waits on Blaze.
- `questionForms` — one document per audience. Field ids are assigned once and
  **never regenerated**: the id is what answers are stored under.
- `pendingAnswers` — question answers held between the checkout form and the
  webhook that confirms payment. Holds dietary and accessibility data.
- `gatherings` — round tables and bookable meeting slots. An organizer's plan;
  nothing in the app reads it, and the screens say so.
- `sponsorContacts` and `sponsorInvites` (T523) — a sponsor's staff names and
  emails, and the onboarding links with the drafts behind them. The www form at
  `/sponsor-onboarding/{token}` writes a draft; only a sponsor manager's
  approval on the dashboard copies it to `sponsors/{id}`.
  ⚠️ **Switched off since 2026-12-12 (T551):** `SPONSOR_SELF_ONBOARDING` in
  `packages/shared/src/sponsor-self-onboarding.ts` is `false`, so the KGC team
  fills in every sponsor's details on Sponsor Manager's own form (booth needs
  and talk title included, kept in `sponsorContacts`). The invite buttons,
  links panel and draft review are hidden, the actions refuse, the email never
  sends and `/sponsor-onboarding/{token}` is a 404. Flip the one constant to
  bring it all back; nothing stored was deleted.

**Sponsors and exhibitors are one list in the app (T523).** `SponsorDoc` gained
optional `exhibitor`, `hidden`, `archivedAt` and `links`; `SessionDoc` and
`AnnouncementDoc` gained optional `sponsorId`. Absent means the old behaviour,
so no document needs rewriting: read them only through
`packages/shared/src/sponsors-core.ts` (`isSponsorListed`, `isSponsorExhibitor`,
`mergeSponsorList`, `sessionSponsor`). `exhibitorListings` is now written by the
dashboard itself on every exhibitor and booth change (`lib/exhibitor-listing.ts`),
not only by the undeployed trigger. The dashboard role `sponsorManager` opens the
Sponsor Center and nothing else (`team-core.ts`).

`ticketTypes`, `orders` and `emailLog` are **live, not modelled** as of August
2026 — see "The money path" under Current state. They have no `match` block in
`firestore.rules` and must not get one: every write is Admin-SDK, and
`tests/rules/firestore.test.ts` asserts that no client can read or list them.
An `orders` `list` is the entire buyer database in one query.

**Subcollections:** `users/{uid}/savedSessions`, `savedContacts`,
`notifications`, `pushTokens`, `fcmTokens` (unused), `entitlements`; `sessions/{id}/questions`
(`/upvotes`), `/polls` (`/votes`), `/qaBoard`, `/materials`;
`threads/{id}/messages`; `communityPosts/{id}/replies`, `/reactions`;
`sponsors/{id}/leads`; `checkInLists/{id}/checkIns`;
`sessionSeats/{sessionId}/seats`.

**`sessionSeats/{sessionId}` is the one client-moved counter in the product.**
It holds `taken` and the waitlist as an *ordered list of uids*, with one
`seats/{uid}` document per person. The list is on the counter rather than
derived from the seat documents because rules cannot run a query, and "is this
uid first in line" has to be one field read. The arithmetic is in
`packages/shared/src/session-seats.ts` — plain functions, no Firestore import —
so the app's transaction, the dashboard's Admin-SDK write and the rules cannot
disagree about who is next. Do not add a second copy of that planning code.

Decisions worth preserving — do not "simplify" these:

- **Thread ids are deterministic** — the two uids sorted and joined with `_`, so
  a pair maps to one conversation. **Membership is *not* derivable from that id.**
  An earlier version proved membership by splitting the id on `_`, on the stated
  assumption that "Firebase uids are alphanumeric, so the separator is
  unambiguous". Uids are not: the demo accounts are `demo_000`, `demo_001`, so
  `demo_000_demo_001` split into four pieces containing neither participant and
  **every message read and send was denied**. Membership comes from the
  `participantIds` array on the thread document, and nothing anywhere parses a
  thread id to find a person. The same mistake was made independently in the
  thread-title code. ⚠️ **Two more were found on 2026-08-31** — in
  `threadIdFor`'s own docblock and in `ThreadDoc`'s — bringing it to four, so
  correcting the comment has demonstrably stopped working. The claim keeps
  coming back because `threadIdFor` *looks* like it encodes membership and the
  next author reaches for the obvious thing.

  **`isThreadParticipant()` and `correspondentIn()` now live in
  `packages/shared/src/collections.ts`, immediately below `threadIdFor`**, and
  every surface routes through them. Use those. If you are about to write
  `id.split('_')`, the function you want is one line further down the file.
- **Sessions carry a denormalised `day` string** so day tabs query by equality
  rather than timezone-aware ranges. Local wall time (`startsAtLocal` +
  `timeZone`) is the authoring truth; `startsAt`/`endsAt`/`day` are derived from
  it **server-side**. A 21:00 reception is 01:00 UTC the next day.
- **Reactions, upvotes and poll votes are uid-keyed subcollections**, never maps
  or arrays, because rules cannot verify that a writer touched only their own
  entry inside one. Poll votes were a `Record<uid, number>` map once: 1,000
  voters against a ~1 write/sec/document limit took **16m40s** to drain.
- **Counters and tallies are function-owned.** `replyCount`, `reactionCount`,
  `upvoteCount`, `tallies`, `totalVotes` appear in no client allowlist.
- **`eventId` is on every top-level document** and leads every composite index.
  Firestore cannot add a field to an existing index, so this is not retrofittable
  without a full rebuild and backfill.
- **Ids that leave the building are opaque.** `registrations` is keyed by a
  server-minted id, and only `qrSecret` — never a uid — goes into a badge QR.
- **`checkIns` and `scanEvents` are keyed for idempotency**
  (`{listId}/{registrationId}`, `{deviceId}_{clientScanId}`). A duplicate scan is
  a `create` that fails with `already-exists`, and *that failure is the
  mechanism* — there is no read-then-write race to lose.

### The badge QR payload, and the threat it accepts

The payload is the registration's `qrSecret`, alone — no email, no uid, no
`registrationId`, no envelope. The full argument is in the header of
`app/src/lib/data/badge.ts`; this is the summary, because it is the one decision
on this path that is expensive to revisit.

Rejected: an **email** turns a badge held up in a hall into a thousand harvestable
addresses. A **`registrationId`** is worse than it looks — it is
`reg_` + sha256(email), so anyone who knows an address can compute it, which is
also why `/order/{token}` exists on the website. A **uid** would join one
photograph to the profile, the messages and the saved sessions.

Rejected with more regret: a **short-lived signed token**. Verifying a signature
needs a key at the door; a key in the app bundle is not a secret, and a
per-attendee key is `qrSecret` again — so the honest form is TOTP, which requires
the phone's clock and the reader's clock to agree *while both are offline*, which
is the exact situation the badge exists for. Every offline verifier must tolerate
skew, and the skew window **is** the replay window, so the scheme widens the thing
it was adopted to narrow. Offline and replay resistance are in genuine tension
here and this resolves in favour of offline: a badge that fails in a basement
fails at the only moment it is ever used.

**The accepted threat, plainly: `qrSecret` is a long-lived bearer credential for
attendance.** Photograph the screen and you can be checked in as that attendee.
Bounded by four things — it grants attendance and nothing else (it is not a
sign-in credential; `claimCode` is, and is deliberately separate); the theft is
detected rather than silent, because the real attendee's scan returns "already
checked in at 09:12 at Front desk 1" and `scanEvents` names the device; it is
revocable by rotating the secret, which no client may do; and at 192 random bits
it is neither guessable nor enumerable. **Not** accepted, and closed in the rules:
identity disclosure, enumeration of the ticket list, and self-check-in.

If `expo-crypto` is ever added, revisit one detail: the badge finds its
registration with a filtered *query* on `email` only because the client cannot
compute sha256 and therefore cannot address the document directly. A `getDoc` on
the derived id would need no `list` rule at all.

## Security model

`firestore.rules` is default-closed and is **the entire security boundary**.

The gate is `isRegistered()`, which checks the **`registered` custom claim** on
the ID token. Being signed in is not sufficient — anyone can create a Firebase
account, but the claim is minted only by trusted server code. Since T477
(2026-12-01) that is every app sign-in through the website (Sign in with Google
or an emailed code), ticket or not: every app account is the same. `roles` is a claim too,
and it is a **list**, because a speaker is also an attendee.

Nothing in the file reads a document to decide who you are. An earlier version
looked up `registrations` and `users` on every evaluation; besides being billed
per read, that counts against the cap of 10 access calls per single-document
request and 20 per query, which is a hard error rather than a slowdown.

Four things to know before editing it:

- **Counters and tallies are server-owned.** `replyCount`, `reactionCount`,
  `upvoteCount`, poll `tallies` and `totalVotes` appear in no client allowlist.
  Cloud Function triggers write them and bypass rules.
- **Rules filter documents, not fields.** The attendee directory is therefore a
  separate `directory/{uid}` projection written by a trigger, not a filtered view
  of `users/{uid}`. Opting out deletes the projection, so a hidden attendee's
  record never leaves the server.
- **Thread membership is read from the thread document**, never inferred from the
  thread id. See the data-model note above for why — it is the worst bug this repo
  has had, and the comment justifying it read as entirely reasonable.
- **A `get()` on the parent is required on the `messages` path**, and it is one of
  four in the file. The second is on the poll-vote write path, checking that a
  poll is still open. The third is on `checkInLists/{id}/checkIns/{registrationId}`,
  resolving whether that check-in belongs to the caller — the id is
  `reg_` + sha256(email) and rules cannot hash, so the registration has to be read.
  The fourth, added 2026-08-31, is on `consentForms/{formId}/responses/{id}`: it
  reads the parent form so that `formVersion` and `bodyHash` on a signature are
  pinned to what was actually published, rather than to whatever the client sent.
  Without it a signature could name wording nobody ever agreed to, which is the
  one property the whole record exists to have.
  The fifth, added 2026-09-20, is the seat path: `sessionSeats/{sessionId}` and
  its `seats/{uid}` documents read the session for the cap and the ticket list,
  the caller's registration for the ticket type, and each other with `get` and
  `getAfter`, because a seat and the counter that admits it are written in one
  transaction and each has to check the other. Its heaviest branch — giving up a
  seat and promoting the first person waiting — reaches five, and
  `tests/rules/session-seats.test.ts` runs every branch on the emulator, which
  does enforce the limit.
  All five are deliberate and documented in place. Adding a sixth is a decision,
  not a detail: the cap is 10 access calls per single-document request and 20 per
  query, and exceeding it is a hard error, not a slowdown.
- **The ticket list is no longer closed outright.** `registrations` was
  `allow read, write: if false`; it is now readable, and *only* readable, by the
  holder, matched on the token's email address folded to lower case. That is forced:
  `qrSecret` is the badge, there is no Cloud Function to hand it over on Spark, and
  the rules are the entire read path. It stays unenumerable — a query must be
  filtered to the caller's own address — and the only writable field is
  `claimedByUid`.
- **Attendees cannot check themselves in.** Every write under `checkInLists`,
  `scanEvents` and `checkInStations` is denied to every client including organizers,
  because the console writes them with the Admin SDK and bypasses rules entirely.
  If the console ever stops using the Admin SDK, those paths need a rule, not a
  loosening.
- **`list` and `get` are not the same rule.** A predicate reading `resource.data`
  works on a single-document `get` and evaluates against null on a `list`, denying
  the whole query. The inbox broke this way once. If a rule guards a collection
  anyone queries, test both verbs.

`tests/rules/firestore.test.ts` has **203 tests, one per invariant**. It has been
mutation-checked: breaking `isRegistered()` fails exactly the test that names that
guarantee. Add a test whenever you add a rule — the suite is the only thing
standing between this file and 1,000 attendees' data.

## Conventions

- **Never add Claude attribution to commits or PRs.** No `Co-Authored-By`, no
  `Claude-Session` trailer, no "Generated with Claude Code" footer. This is a
  standing instruction from the owner.
- Commit messages: imperative subject, then prose explaining *why*, not a
  bulleted restatement of the diff.
- Colours come from `useTheme()`. Never hard-code a hex value in a screen.
- Match the surrounding style. Comments explain reasoning, not mechanics.
- Prefer editing existing files over adding new ones.
- **Everything that ends up in a file is written in English** — code,
  comments, identifiers, commit messages, and documentation such as
  `functions/SPEC.md`. This holds even when the person you're working with
  writes to you in another language; reply to them in their language, but
  write the file in English, for consistency with the rest of the project.

## Known gaps

- **The shipping sign-in is written but undeployed.** Accounts, the `registered`
  / `roles` custom claims and the rules that read them are genuine, and the app's
  login screen now offers the production design first — a six-digit code from
  `requestOtp` / `verifyOtp` (`functions/src/callable/`), exercised end to end
  against the emulators. Deploying those two callables needs Blaze *and* the
  `serviceusage` grant (`OWNER-ACTIONS.md` §3), so against the live project the
  callable 404s and the screen says so. Email + password stays beside it, at the
  owner's request; nothing this project provisions has a password, so in practice
  it only works for an account somebody gave one to by hand.
- **Nothing creates `users/{uid}`.** The seed writes 50 profiles, which is why
  the demo works; a real attendee signing in has no profile document, so their
  name and privacy switches fall back to defaults. `AuthProvider` should create
  it on first sign-in — the rules already permit exactly that shape.
- **Offline does not work yet.** Several comments claim it does; they are
  aspirational. The Firebase **JS** SDK has no disk persistence on React Native,
  so the cache is memory-only and a cold start with no network renders nothing.
  Real offline needs the `@react-native-firebase/*` migration in WP-06 — which
  is also the single most persuasive moment in the demo script.
- **The Firebase project is provisioned and live.** `kgc-conference-app-and-website`
  (display name "KGC conference app and website", project number `446276480921`)
  exists. Two facts this file asserted for months were simply wrong and are
  corrected here: the project number was never `669841225737`, and the
  `(default)` Firestore database **did not exist** — `firestore:databases:list`
  returned nothing until it was created on 2026-08-27. It is now **Native mode,
  Standard edition, location `nam5`** (US multi-region), which is permanent.
  `app/.env.local` holds all six `EXPO_PUBLIC_FIREBASE_*` values and points at
  the live project. **Rules and all 16 indexes are deployed** as of 2026-08-27,
  and the project holds the seeded demo event — 483 documents. **The project is
  still on the Spark plan**, so Cloud Functions cannot be deployed; that blocks
  WP-02 and nothing else. See `DEMO.md`.
- **Deploys do not go through the `firebase` CLI.** Every CLI deploy pre-flights
  against `serviceusage.googleapis.com`, and no identity on this project holds
  `serviceusage.services.use` — not the signed-in owner, not the Admin SDK
  service account. `scripts/ops/deploy-rules.mjs` and
  `scripts/ops/deploy-indexes.mjs` call the underlying Firebase Rules and
  Firestore Admin APIs directly, which do not require that permission. Rules
  take two identities: the service account may create a ruleset, only the human
  may publish one.
- **The aggregate triggers exist and are not deployed**, which is a narrower
  gap than this file claimed for months. `replyCount`, `reactionCount`,
  `upvoteCount`, `tallies`, `totalVotes` and `directory/{uid}` are all
  function-owned, the rules enforce that no client may write them, and the
  triggers that do write them are in `functions/`, covered along with the
  other nine functions/SPEC.md functions by `npm run test:functions`'s 32
  tests. They run against the **emulator**, which needs no Blaze plan — see
  `BACKEND-ROADMAP.md`, which makes the point that everything
  through Phase 4 is free and local. What Blaze buys is *deployment*, and until
  that happens these fields stay at their seeded values in the real project.
  `scripts/src/seed-demo.ts` therefore still dual-writes `directory/{uid}`, so
  the demo works whether or not the functions emulator is running.
- **`SessionDoc` carries denormalised caches** (`speakerNames`, `roomName`,
  `primaryTrackName`, `primaryTrackColor`) so the agenda list renders without N
  extra reads. Nothing is ever *decided* from them — they are display-only, and
  the importer owns them.
- **Push needs the APNs key on the servers** (`APNS_KEY_ID`, `APNS_TEAM_ID`,
  `APNS_KEY_FILE`, `APNS_TOPIC`, `APNS_ENV`) and a native build with the push
  entitlement (build 12). Expo Go cannot receive it.
- **The app claims capabilities it does not have.** This is the recurring defect
  class here, not an occasional slip: **fourteen** cases have been found, three of
  them introduced by agents cleaning up the other eleven. A privacy switch that
  said it blocked messages, an offline story that cannot work on this SDK, a
  comment asserting an id format that the seed data contradicts. Before you write
  reassuring microcopy, exercise the path. Before you trust a comment, check it
  against the data.

## Suggested next steps

1. Deploy rules and indexes, which are written but have **never been applied**.
   Then decide about Blaze — but note the plan question is narrower than this
   file used to claim. **Blaze is required to deploy a Cloud Function and for
   nothing else here**; since February 2026 that is unconditional, even at zero
   traffic. Firestore, Auth, Storage and FCM all work on Spark. Specifically:
   **push is not blocked** — FCM's send API is in the Admin SDK and
   `apps/organizer/src/lib/push.ts` now sends from the dashboard itself; OTP
   sign-in and custom claims need *a trusted server*, which `apps/web` and
   `scripts/` already are. What genuinely wants a trigger is reacting to a write
   made by *a client*: the counters (`replyCount`, `reactionCount`,
   `upvoteCount`) and the `directory/{uid}` mirror, and of those the counters
   have a Spark-compatible substitute in Firestore `count()` aggregation at read
   time. Poll `tallies` are the one feature that is genuinely worse without a
   trigger. Blaze's free quotas equal Spark's, so the real cost of upgrading is
   a card on file, not money.
2. **`ROADMAP.md` is the current parity plan** — 173 real screens, all 173 built
   and reading real data, and the capabilities that still gate the rest. Phase 2's
   "generic entity CRUD" is done, by a different route than planned: the CSV
   importer, the export registry, and a shared component per screen *family*
   rather than one table for everything.

   The organizer dashboard lives at `apps/organizer/` and is "almost
   identical to Whova's" as the owner asked: the dark utility bar, the 1060px
   boxed layout, the nine-tab strip at `#2180b2`, the three-box 200px rail, and
   Whova's own `.whova-table` / `.whova-btn-main` design system, all transcribed
   from Whova's production CSS. **All 173 leaf screens exist and every one of
   them reads or writes real data**; the other 42 paths are section headers
   served by the catch-all. The thirty `GapScreen` stubs were finished on
   2026-08-26 and that component is deleted.

   That is not "parity is complete" — five capabilities are still genuinely
   absent (Cloud Functions, Storage uploads, streaming, and two smaller ones).
   What changed is that the screens waiting on them now **measure** the gap
   against live data rather than describing it. Read `ROADMAP.md` before picking
   anything up; the binding constraint is now file upload, not screen count.

   `npm run smoke` proves every screen renders against a seeded emulator in one
   command — use it after any change to the dashboard, because `tsc` and
   `next build` both pass on a screen that throws the moment it reads Firestore.
3. Nothing creates `users/{uid}` on first sign-in, which is the gap between the
   seeded demo working and a real attendee working. See the note above.
4. Finish check-in: `checkInLists`, `checkIns`, `scanEvents` and `checkInStations`
   are modelled and have **no rules at all**, so default-deny is currently the
   only thing protecting them.
5. Session Q&A and live polls exist as components but their tallies are inert
   until (1).
