/**
 * Single source of truth for Firestore paths, so collection names are never
 * spelled out as string literals at call sites.
 */
export const COLLECTIONS = {
  users: "users",
  directory: "directory",
  registrations: "registrations",
  sessions: "sessions",
  speakers: "speakers",
  sponsors: "sponsors",
  tracks: "tracks",
  rooms: "rooms",
  threads: "threads",
  communityPosts: "communityPosts",
  /** The boards posts are filed under (T541). See `community-topics.ts`. */
  communityTopics: "communityTopics",
  /** One per person: topics created today (T541). */
  communityTopicQuota: "communityTopicQuota",
  /** User reports of posts, replies, messages, profiles and jobs. Create-only for clients. */
  reports: "reports",
  announcements: "announcements",
  /**
   * Drafts, scheduled sends and the delivery record of announcements (T569).
   * Admin SDK only; no `match` block in `firestore.rules`. See `AnnouncementQueueDoc`.
   */
  announcementQueue: "announcementQueue",
  checkInLists: "checkInLists",
  checkInStations: "checkInStations",
  scanEvents: "scanEvents",
  /**
   * An unattended kiosk set up on Kiosk Check-in (T535): its name, list, badge
   * choice and a hash of the PIN that ends it. Server-only: no `firestore.rules`
   * match block, so every client read and write is refused.
   */
  kioskStations: "kioskStations",
  badgeTemplates: "badgeTemplates",
  badgePrintJobs: "badgePrintJobs",
  ticketTypes: "ticketTypes",
  orders: "orders",
  /** Merch sold at checkout and on /tickets/merch (T380). Server-only, like `ticketTypes`. */
  merchItems: "merchItems",
  /** The priced merch cart a Checkout session points at by `merchRef` (T387). Server-only. */
  merchCarts: "merchCarts",
  /**
   * One free-item code per ticket on the merch page (T594): a hold per holder
   * and code, taken before the Stripe session is made. Server-only.
   */
  merchPromoHolds: "merchPromoHolds",
  /**
   * One remake at a time per discount code (T601): a double click on the
   * dashboard's Remake must not run two. Keyed by the old promotion code id.
   * Server-only.
   */
  discountCodeRemakes: "discountCodeRemakes",
  /**
   * Server-only. Written by the website when it sends a transactional email,
   * read by the dashboard to answer "did the confirmation actually go out?".
   */
  emailLog: "emailLog",
  /** The rendered message behind one `emailLog` row, keyed by the same id (T274). */
  emailBodies: "emailBodies",
  /**
   * A change somebody asked for on the public form at `/request` on the
   * dashboard host (T428). Server-only: no `firestore.rules` match block, so
   * every client read and write is refused, and the dashboard reads it with the
   * Admin SDK. Screenshots sit in Storage under `change-requests/{id}/`.
   */
  changeRequests: "changeRequests",
  /**
   * What an attendee sent from the app with the three-finger long press
   * (T481): a marked-up screenshot and a comment. The attendee may create
   * their own and nothing else; organizers read it and move `status`. The
   * image is in Storage at `feedback/{uid}/{id}.png`.
   */
  feedback: "feedback",
  /**
   * One per attendee: when they last sent feedback and how many in the
   * current day (T481 round 2). Written in the same batch as each
   * `feedback/{id}`; `firestore.rules` holds the 30 s gap and 20 a day.
   */
  feedbackLimits: "feedbackLimits",
  /** Organizer-authored preference bags, one document per feature area. */
  settings: "settings",
  /**
   * Editable copy for the public website's prose pages, one document per page.
   *
   * Server-only, and it must stay that way: the website renders it with the
   * Admin SDK and no client anywhere reads it, so it has no `firestore.rules`
   * match block. See `page-content.ts` for which fields of which pages are
   * editable and — more usefully — which are deliberately not.
   */
  pageContent: "pageContent",
  /**
   * Whole website pages laid out as blocks in the dashboard, one document per
   * page: `pageLayouts/learn` holds the KGC | Learn page's draft and published
   * copies, with each publish kept under `versions`. See `learn-page.ts`.
   *
   * Server-only like `pageContent`: the website renders it with the Admin SDK,
   * so it has no `firestore.rules` match block and must not get one.
   */
  pageLayouts: "pageLayouts",
  /**
   * Server-only. Third-party connections (T333): `integrations/hubspot` is the
   * HubSpot sync settings, `integrations/hubspotSecret` the encrypted token,
   * and `integrations/hubspot/runs` the sync log. See `hubspot.ts`.
   */
  integrations: "integrations",
  /**
   * Server-only. The checkout reminder's record, one per person (T363): who
   * was reminded, when, or why not. See `CheckoutReminderDoc`.
   */
  checkoutReminders: "checkoutReminders",
  /** Server-only. Contacts waiting to be sent to HubSpot, one per registration (T333). */
  hubspotQueue: "hubspotQueue",
  /**
   * Server-only. Carries the booking contact, the staff-pass allocation and
   * whether the space is confirmed or merely provisional — none of which an
   * attendee may see. The app reads `exhibitorListings` instead.
   */
  exhibitors: "exhibitors",
  /**
   * The slim, attendee-readable projection of `exhibitors/{id}` — the same
   * relationship `directory` has to `users`. See `ExhibitorListingDoc`.
   */
  exhibitorListings: "exhibitorListings",
  /**
   * `connectCodes/{token}` (T563): the token in a person's connect QR, mapped
   * to their uid. Anybody registered may `get` one by id; only the owner lists.
   */
  connectCodes: "connectCodes",
  /** `connections/{lo_hi}` (T563): one contact exchange per pair. See `ConnectionDoc`. */
  connections: "connections",
  /**
   * T566 (B4). Sponsor banner artwork, placements, weight and dates. Read by
   * registered attendees (the app renders them); written only by the
   * dashboard. See `sponsor-roi.ts`.
   */
  sponsorBanners: "sponsorBanners",
  /**
   * T566. Server-only. `{day}_{uid}` (or `{day}_web`): one person's capped
   * banner impressions, taps, profile views and document opens for one day,
   * written by the website's `/api/app/sponsor-events`.
   */
  sponsorEvents: "sponsorEvents",
  /** T566. Server-only. The roll-up the sponsor ROI report reads, one per sponsor. */
  sponsorStats: "sponsorStats",
  /** T566. Server-only. `{token}` → sponsor: the shareable report link. Delete to revoke. */
  sponsorReportLinks: "sponsorReportLinks",
  /** T566 (B5). Server-only. `{code}` → the booth a printed passport QR stamps. */
  boothCodes: "boothCodes",
  /**
   * T566. `{uid}_{boothId}`: one passport stamp. Its owner and organizers
   * read; only the website writes (it checks the booth code).
   */
  passportStamps: "passportStamps",
  /** T566. Server-only. The record of each Passport Contest prize draw. */
  passportDraws: "passportDraws",
  /** Server-only (T523). A sponsor's staff names and emails. See `SponsorContactsDoc`. */
  sponsorContacts: "sponsorContacts",
  /** Server-only (T523). Onboarding links and the drafts behind them. See `SponsorInviteDoc`. */
  sponsorInvites: "sponsorInvites",
  /**
   * Server-only (T540). A Zoom session's meeting number and passcode, keyed by
   * session id. Kept out of `sessions/{id}/watch/stream`, which every entitled
   * attendee can read; `POST /api/zoom/signature` hands it out one attendee at
   * a time. See `SessionZoomDoc` and `zoom-core.ts`.
   */
  sessionZoom: "sessionZoom",
  /** The exhibition floor plan, one document per sellable space. Server-only. */
  booths: "booths",
  /**
   * Complimentary passes, one document per *issued* seat. Server-only.
   *
   * Keyed `{orderId}__seat-{n}` so that issuing one is a `create` that fails
   * rather than a counter that races — the same reason `booths` is keyed by
   * booth number. What remains on a sponsorship is the tier's
   * `complimentaryPasses` minus the number of these that exist, and is never
   * stored anywhere.
   */
  compPasses: "compPasses",
  /** Round tables and bookable meeting slots — an organizer's plan, not an app feature. */
  gatherings: "gatherings",
  /** Marketing contacts — people to email who hold no ticket. */
  contacts: "contacts",
  /** Tracked short links, counted by the redirect route itself. */
  campaignLinks: "campaignLinks",
  /**
   * Server-only. `referralCodes/{code}` → the registration that owns the code.
   * A reservation table, so two attendees can never be handed the same code.
   * No rules match block: nothing outside the Admin SDK reads it.
   */
  referralCodes: "referralCodes",
  /** Registration question forms, one document per audience. */
  questionForms: "questionForms",
  /**
   * Server-only. Question answers held between the checkout form and the
   * webhook that confirms payment. Holds dietary and accessibility data; it has
   * no rules match block and must not get one.
   */
  pendingAnswers: "pendingAnswers",
  /** The organizing team's own checklist — not attendee-facing. */
  tasks: "tasks",
  surveys: "surveys",
  documents: "documents",
  /**
   * Organizer-authored content pages — the venue note, travel, the FAQ.
   *
   * Not `pageContent`: that is editable copy slotted into website pages whose
   * layout is code, one document per existing page. These are whole pages that
   * exist only because somebody wrote them, addressed by their own `slug`, and
   * they appear on the phone as well as the site. See `custom-pages-core.ts`.
   */
  pages: "pages",
  /** Hotel booking links, for `/hotels` and the app's Hotels screen. See `hotels-core.ts`. */
  hotels: "hotels",
  /**
   * Photo, video and recording releases — the published wording, with the
   * signatures underneath at `consentForms/{id}/responses/{responseId}`.
   *
   * The only collection in this file whose contents are a legal record rather
   * than event data, which is why the responses are append-only in
   * `firestore.rules`: no client, organizer included, may update or delete one.
   */
  consentForms: "consentForms",
  /**
   * The call for abstracts, one document per call — `CFA-PLAN.md` §2.
   *
   * Server-only, along with `submissions` and `reviewers` below, and the three
   * of them must stay that way. The people this feature is for hold no ticket,
   * so the `registered` claim that gates `firestore.rules` is false for them and
   * has to stay false; they reach their own work through a capability link and a
   * server action instead. There is no client identity here for a rule to check.
   */
  calls: "calls",
  /**
   * One abstract each, minus its author — the identity lives underneath at
   * `submissions/{id}/identity/{SUBMISSION_IDENTITY_DOC}` so that blind review
   * is a read decision rather than a rewrite. See `SubmissionDoc`.
   */
  submissions: "submissions",
  /**
   * People who score submissions. Deliberately not `users`: a reviewer need not
   * hold a ticket, and most external committee members never buy one.
   */
  reviewers: "reviewers",
  /**
   * The volunteer roster — people working a shift, with the shift on the row.
   *
   * Server-only, like `contacts`, and for a sharper reason: a volunteer row
   * carries a phone number and a shift, which together say where a named person
   * will be standing at a given hour. It has no `firestore.rules` match block
   * and must not get one.
   *
   * ⚠️ Deliberately **not** `contacts`. That collection is a mailing list whose
   * `unsubscribedAt` suppresses sends, and a volunteer who opted out of the
   * newsletter still has to be told which door to stand at.
   */
  volunteers: "volunteers",
  /**
   * Issued attendance certificates, one document per registration per issue.
   *
   * Server-only. The record is the point: a certificate names hours somebody may
   * claim professional credit for, so what was issued, to whom, on which
   * evidence and by which organizer has to survive the next recount. Re-issuing
   * the same registration overwrites its own document rather than appending, so
   * a corrected certificate has one authoritative version.
   */
  certificates: "certificates",
  /**
   * Server-only (T567). The certificate kinds an organizer issues, each with
   * its wording, signatory and issue rule. See `CertificateTemplateDoc`. No
   * `firestore.rules` match block, like `certificates`.
   */
  certificateTemplates: "certificateTemplates",
  /** Server-only (T567). The history of ticket transfers. See `TicketTransferDoc`. */
  ticketTransfers: "ticketTransfers",
  /** Server-only (T567). People waiting for a seat on a sold-out ticket. See `WaitlistEntryDoc`. */
  waitlist: "waitlist",
  /** Server-only: written and read by Cloud Functions with the Admin SDK. */
  otpCodes: "otpCodes",
  rateLimits: "rateLimits",
  /**
   * Server-only (T553). One document per Sign in with Apple identity, keyed by
   * Apple's `sub`, naming the app account it signs in to. Apple's address can
   * be a Hide My Email relay that matches no ticket, so the account is found by
   * this link rather than by address once the person has linked a ticket under
   * another email. May hold Apple's refresh token, kept only so deleting the
   * account can revoke it. No `firestore.rules` match block, and it must not
   * get one.
   */
  appleSignIns: "appleSignIns",
  /** One document per push send (T562). Server-only, no rules match block. */
  pushLog: "pushLog",
  auditLog: "auditLog",
  /**
   * Server-only. Stripe activity the ticketing webhook saw and deliberately
   * ignored, because the KGC Stripe account also takes money that is not
   * tickets (sponsorships, Payment Links, invoices raised by hand). See
   * `StripeIgnoredDoc`.
   */
  stripeIgnored: "stripeIgnored",
  /**
   * Server-only, no rules match block. What a chargeback withdrew, one
   * document per Stripe dispute, so a won dispute can put it back exactly
   * (T599). See `apps/web/src/lib/dispute-hold.ts`.
   */
  disputeHolds: "disputeHolds",
  /** Seat counters for capped or ticket-restricted sessions. See `SessionSeatsDoc`. */
  sessionSeats: "sessionSeats",
  /**
   * Session chat (T555): one document per person, the send limit (3 s apart,
   * 20 a minute). Moved in the same batch as each chat message; see
   * `firestore.rules` and `session-chat.ts`.
   */
  sessionChatLimits: "sessionChatLimits",
  /**
   * Session chat (T555): one document per muted person, `all` for event-wide
   * and `sessions` for single sessions. Written by the dashboard only.
   */
  sessionChatMutes: "sessionChatMutes",
  /**
   * Gamification (T555): one private document per person, their points and
   * rank. Written by the server recompute only; see `engagement.ts`.
   */
  engagementScores: "engagementScores",
  /** Gamification (T555): the public top 50, one document (`ENGAGEMENT_BOARD_DOC`). */
  engagementBoard: "engagementBoard",
  /**
   * Server-only: the people invited to the organizer dashboard, their roles and
   * their hashed passphrases. No `match` block in `firestore.rules`, and it must
   * not get one — a client that could read this could read who holds the keys.
   */
  teamMembers: "teamMembers",
  /**
   * One doc per dashboard owner (id: sha256 of the address), holding the
   * session epoch. Signing out rotates it, so a copied owner cookie dies with
   * the sign-out (T263). Server-only: no rules block, so clients are denied.
   */
  ownerSessions: "ownerSessions",
  /**
   * What a speaker sent back through their own profile link, waiting for an
   * organizer to approve it. One document per speaker, at the speaker's own id.
   *
   * Server-only, with no `match` block in `firestore.rules`, and it must not get
   * one. The obvious alternative — holding the draft on `speakers/{id}` — puts
   * unapproved text about a person inside a document every ticket holder may
   * read, which is the opposite of what "waiting for approval" means. Here the
   * only readers are the dashboard and the website's own server, both of which
   * hold the Admin SDK.
   */
  speakerProfileEdits: "speakerProfileEdits",
  /**
   * `speakerContacts/{speakerId}`: the address the programme committee writes
   * to. Server-only, no rules match block. It used to be `contactEmail` on the
   * speaker, which every ticket holder can read (T250 F3).
   */
  speakerContacts: "speakerContacts",
  /**
   * Server-only. One document per bulk send that is running right now, so that
   * two organizers pressing the same button at the same moment do not both mail
   * the same people.
   *
   * It exists because the guard underneath it is not enough on its own. A send
   * skips whoever is already in `emailLog` under its campaign id, which makes a
   * second press an hour later safe — but two presses in the same second both
   * read that log before either has written to it, and both see nobody. The
   * document id is the campaign id, so taking the lock is a `create` that fails
   * rather than a check that races, the same shape `booths` and `compPasses`
   * use.
   *
   * A lock is abandoned rather than held: it carries the time it was taken, and
   * one older than the longest a send can live is taken over. Nothing here is a
   * queue, and a caller that cannot have the lock is told to wait rather than
   * made to.
   *
   * No `match` block in `firestore.rules`, and it must not get one.
   */
  sendLocks: "sendLocks",
  /** One background bulk send and its progress. Admin SDK only. See `SendJobDoc`. */
  sendJobs: "sendJobs",
  /**
   * The blog at blog.knowledgegraph.tech: new posts, and edits of the archive
   * in `apps/web/src/content/blog`. Server-only, like `pageContent`: the website
   * reads and writes it with the Admin SDK and nothing else touches it.
   */
  blogPosts: "blogPosts",
  /** Who may sign in to the blog editor, and as what. Server-only. */
  blogMembers: "blogMembers",
  /** One pending blog sign-in code per address, stored hashed. Server-only. */
  blogSignInCodes: "blogSignInCodes",
  /**
   * One pending website ticket sign-in code per address, stored hashed. The
   * code lets a ticket holder watch gated streams on session pages. Server-only.
   */
  ticketSignInCodes: "ticketSignInCodes",
  /**
   * One pending organizer-dashboard code per address, stored hashed: to sign
   * in, or `{email}__confirm` to confirm a refund, erasure or mass send.
   * Server-only.
   */
  consoleSignInCodes: "consoleSignInCodes",
} as const;

export const SUBCOLLECTIONS = {
  savedSessions: "savedSessions",
  savedContacts: "savedContacts",
  /** `users/{uid}/blocks/{blockedUid}`: people this user has blocked. Owner-only. */
  blocks: "blocks",
  notifications: "notifications",
  fcmTokens: "fcmTokens",
  /** `users/{uid}/pushTokens/{deviceId}`: one per installed app (T562). Owner-only. */
  pushTokens: "pushTokens",
  entitlements: "entitlements",
  messages: "messages",
  replies: "replies",
  reactions: "reactions",
  questions: "questions",
  upvotes: "upvotes",
  qaBoard: "qaBoard",
  polls: "polls",
  votes: "votes",
  materials: "materials",
  leads: "leads",
  /** `sponsors/{id}/leadSettings/config` (T563): qualifier questions. */
  leadSettings: "leadSettings",
  /** `connections/{id}/notes/{uid}` (T563): one person's private note. */
  notes: "notes",
  checkIns: "checkIns",
  responses: "responses",
  /**
   * `submissions/{id}/identity` — the author, held apart from the abstract.
   * One document, at the fixed id `SUBMISSION_IDENTITY_DOC`.
   */
  identity: "identity",
  /** `submissions/{id}/reviews/{reviewerId}` — one document per assigned reviewer. */
  reviews: "reviews",
  /**
   * `users/{uid}/gatherings/{gatheringId}` — the attendee's own seat, as a
   * projection of the organizer's plan. Deliberately NOT the top-level
   * `gatherings` collection, which carries every other name at the table and
   * the organizer's notes; see `GatheringPlacementDoc`.
   */
  gatherings: "gatherings",
  /** `sessionSeats/{sessionId}/seats/{uid}` — one attendee's seat or waitlist place. */
  seats: "seats",
  /**
   * `sessions/{id}/watch/{stream|recording}` — where to watch this session, and
   * who may. Two fixed ids, never a generated one, so a reader fetches the
   * document it wants instead of listing a collection it may not be allowed to
   * list. Gated by ticket type in `firestore.rules`; see `SessionStreamDoc`.
   */
  watch: "watch",
  /** `sessions/{id}/chat/{messageId}`: the live session chat (T555). See `SessionChatMessageDoc`. */
  chat: "chat",
  /** `submissions/{id}/contactMessages/{auto}`: organizer messages to the author (T378). */
  contactMessages: "contactMessages",
} as const;

/** The two documents inside `sessions/{id}/watch`. */
export const WATCH_STREAM_DOC = "stream";
export const WATCH_RECORDING_DOC = "recording";

/** The single document inside `sessions/{id}/qaBoard`. */
export const QA_BOARD_DOC = "current";

/**
 * The single document inside `submissions/{id}/identity` — the author's name,
 * affiliation, address and co-authors.
 *
 * A fixed id, so a submission's identity is addressable without a query and
 * "does this submission have an author on file yet?" is a `get`. There is one
 * author record per submission and there never needs to be a second: co-authors
 * are a field on it, because a co-author is not a separate account of who
 * submitted.
 *
 * It is a subcollection rather than fields on the submission because that split
 * *is* the blind review (`CFA-PLAN.md` §1.1). Rules filter documents and not
 * fields, and neither does a dashboard query — so the only reliable way to hand
 * a reviewer an anonymous abstract is for the identity to be somewhere they were
 * not sent. Turning double-blind on is then a decision about which of two
 * documents the review screen loads, rather than a migration of every submission
 * ever written.
 */
export const SUBMISSION_IDENTITY_DOC = "author";

/**
 * `checkInLists/{DOOR_CHECK_IN_LIST_ID}` — the main entrance.
 *
 * A fixed id rather than a generated one, for two reasons. Two console tabs
 * racing to seed the door list produce one document, because the second
 * `create()` fails with `already-exists`. And the attendee app has to be able to
 * read its own check-in status without first listing every check-in list — it
 * knows the path because the id is a constant, which is also what keeps the
 * `checkInLists` read rule closed to attendees.
 *
 * It lives here rather than in either app because both sides must agree: the
 * console writes `checkInLists/event-door/checkIns/{registrationId}` and the
 * badge reads it. Two copies of the string would drift, and the failure would be
 * a badge that says "not checked in" to somebody who was.
 */
export const DOOR_CHECK_IN_LIST_ID = "event-door";

/**
 * A pair of uids always maps to the same thread id, so a pair maps to one
 * conversation. That is the whole of what this function guarantees.
 *
 * ⚠️ **Membership is NOT derivable from this id, and nothing may try.** The
 * `messages` rules prove membership by reading `participantIds` on the thread
 * document — one of only four `get()`s in `firestore.rules`, and deliberate.
 *
 * This docblock previously claimed the opposite: that the rules prove
 * membership from the path, because "Firebase uids are alphanumeric, so `_` is
 * an unambiguous separator". Both halves are false. Uids are not alphanumeric —
 * the demo accounts are `demo_000` and `demo_001`, so `demo_000_demo_001`
 * splits into four pieces containing neither participant, and **every message
 * read and send was denied**. It is the worst bug this repo has had, and the
 * comment justifying it read as entirely reasonable.
 *
 * `AGENTS.md` records that the same mistake was made independently in the
 * thread-title code and says a third instance is a bug. This comment was the
 * third instance, found 2026-08-31. If you find a fourth, the fix is not to
 * correct the comment.
 */
export function threadIdFor(uidA: string, uidB: string) {
  return [uidA, uidB].sort().join("_");
}

/** How long an inbox preview may be, in UTF-16 units (what JS `length` counts). */
export const THREAD_PREVIEW_MAX = 140;

/**
 * Whether a code point joins the character before it rather than starting a
 * new one: combining marks, variation selectors, the emoji skin-tone
 * modifiers, tag characters (subdivision flags) and the zero-width joiner.
 * A deliberately small slice of Unicode's grapheme rules, written out so the
 * phone (Hermes, no `Intl.Segmenter`), the tests and the server cut the same
 * place. A cluster this misses is still cut on a code-point boundary, which
 * the rules accept; it only looks odd.
 */
function extendsPrevious(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    cp === 0x200d ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0020 && cp <= 0xe007f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

const isRegionalIndicator = (cp: number) => cp >= 0x1f1e6 && cp <= 0x1f1ff;

/**
 * The inbox preview of a message: as much of its start as fits in
 * `THREAD_PREVIEW_MAX` UTF-16 units, cut only between whole characters.
 *
 * UTF-16 units because that is what `size()` counts in `firestore.rules`,
 * where `previewIsClean()` caps `lastMessage` at 200 (T461). An earlier
 * version cut 140 *code points*, so 61 emoji made a 202-unit preview, the
 * thread write failed, and the message batched with it failed too.
 *
 * Whole characters because the preview is shown: it never ends in half a
 * surrogate pair, half a flag, a face without its skin tone, or part of a
 * ZWJ family. It backs off to the last character that fits whole.
 *
 * The rules require `lastMessage` to be a prefix of the message named by
 * `lastMessageId` (T459). Every cut here is a prefix of `body`.
 */
export function threadPreview(body: string): string {
  if (body.length <= THREAD_PREVIEW_MAX) return body;
  let lastBoundary = 0; // end of the last whole character that fits
  let i = 0;
  let prevCp = -1;
  let riRun = 0; // regional indicators in the current run, to pair flags
  while (i < body.length) {
    const cp = body.codePointAt(i)!;
    const width = cp > 0xffff ? 2 : 1;
    const joins =
      i > 0 &&
      (extendsPrevious(cp) || prevCp === 0x200d || (isRegionalIndicator(cp) && riRun % 2 === 1));
    if (!joins) {
      // A new character starts at `i`, so everything before it is whole.
      if (i > THREAD_PREVIEW_MAX) break;
      lastBoundary = i;
    }
    riRun = isRegionalIndicator(cp) ? riRun + 1 : 0;
    prevCp = cp;
    i += width;
  }
  if (lastBoundary > 0) return body.slice(0, lastBoundary);
  // One character longer than the whole budget (a long ZWJ chain or stacked
  // marks): fall back to whole code points, which the rules still accept.
  let out = "";
  for (const ch of body) {
    if (out.length + ch.length > THREAD_PREVIEW_MAX) break;
    out += ch;
  }
  return out;
}

/**
 * Whether a uid is in a thread — the sanctioned answer, deliberately sitting
 * one line below the tempting one.
 *
 * ⚠️ These two helpers exist because correcting the comment stopped working.
 * The "membership is provable from the thread id" claim has now been written
 * four separate times in this repo: in the rules, in the thread-title code, in
 * `threadIdFor`'s own docblock, and in `ThreadDoc`'s. Each was corrected; each
 * time it came back, because `threadIdFor` *looks* like it encodes membership
 * and the next author reaches for the obvious thing.
 *
 * So the fix is no longer a comment. It is having the right function in the
 * same file as the misleading one, so "how do I tell if this person is in this
 * thread" has an answer that is easier to find than `id.split('_')`.
 *
 * Takes the array rather than the document, so this file keeps its promise of
 * importing nothing.
 */
export function isThreadParticipant(
  participantIds: readonly string[] | undefined,
  uid: string,
): boolean {
  return participantIds?.includes(uid) ?? false;
}

/**
 * The other person in a two-party thread, or `undefined` if `uid` is not in it.
 *
 * Returns `undefined` rather than falling back to `uid` on a non-member: a
 * caller that renders the fallback shows somebody their own name where a
 * correspondent should be, which reads as a display bug rather than as the
 * access error it is.
 */
export function correspondentIn(
  participantIds: readonly string[] | undefined,
  uid: string,
): string | undefined {
  if (!isThreadParticipant(participantIds, uid)) return undefined;
  return participantIds!.find((p) => p !== uid);
}

/**
 * A scan is identified by the device that made it plus that device's own
 * counter, so replaying an offline queue writes to the same ids twice and the
 * second `create` fails with `already-exists` rather than double-counting.
 */
export function scanEventIdFor(deviceId: string, clientScanId: string) {
  return `${deviceId}_${clientScanId}`;
}

/**
 * `consentForms/{formId}/responses/{responseId}` — one signature, addressed by
 * who signed and *which version of the wording they signed*.
 *
 * The version belongs in the id rather than only in the document, and that is
 * the whole design of the consent store:
 *
 * **A second signature of the same version is refused by Firestore itself.**
 * The same mechanism `checkIns` and `scanEvents` use — a `create` at an id that
 * already exists fails with `already-exists`, so a double-submitted form is a
 * failed write rather than a read-then-write race to lose. The rules close
 * `update` and `delete` outright, so there is no other way to touch it.
 *
 * **Re-signing a new version is a new document, not an edit.** When the wording
 * changes the organizer publishes version 2, and everybody's version-1
 * signature stays exactly as it was written — which is the only reason it is
 * worth anything. "Jane consented" without the wording she saw records nothing
 * that could be relied on, and a store that lets the record be updated in place
 * is a store where that wording can be quietly changed afterwards.
 *
 * `signatory` is a uid for somebody signing in the app, and `spk_{speakerId}`
 * for a speaker signing through a capability link with no account at all — see
 * `scripts/src/lib/consent-token.ts`. `firestore.rules` only ever permits the
 * uid form from a client, because it can only prove the uid form.
 */
export function consentResponseId(signatory: string, formVersion: number) {
  return `${signatory}_v${formVersion}`;
}
