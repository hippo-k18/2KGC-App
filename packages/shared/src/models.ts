import type { PricePhase } from "./price-phases.js";
import type { SettingsKey, SettingsValues } from "./settings.js";
import type { StreamProvider, StreamState } from "./stream-core.js";
import type { ReportReason, ReportTargetType } from "./moderation-core.js";

/**
 * A structural stand-in for `firebase/firestore`'s `Timestamp` (and the
 * Admin SDK's `firebase-admin/firestore` `Timestamp`, which has the same
 * shape). This package is consumed by the Expo app *and*, from WP-02 on, by
 * Cloud Functions — those load the client SDK and the Admin SDK
 * respectively, and the two are different classes that must never both end
 * up in one bundle. Depending on either here would force that choice on
 * every consumer. Both real classes have only public members (verified
 * against `@firebase/firestore-types`), so TypeScript's structural typing
 * accepts a real `Timestamp` wherever this alias is expected — this is a
 * type-only shape, not a runtime implementation.
 */
export interface Timestamp {
  readonly seconds: number;
  readonly nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: Timestamp): boolean;
}

/**
 * Firestore document shapes. Each interface is the stored document *without*
 * its id — `WithId<T>` adds the document id when a doc is read.
 */
export type WithId<T> = T & { id: string };

/**
 * Carried by every top-level document.
 *
 * `eventId` costs about fifteen bytes today and cannot be added cheaply later:
 * Firestore has no way to add a field to an existing composite index, so
 * introducing it in 2028 means rebuilding every index and backfilling every
 * collection. It is here so that KGC 2028 can ship without last year's app
 * breaking, and so a one-day satellite event is a data question rather than a
 * second Firebase project.
 */
export interface BaseDoc {
  eventId: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * The four tiers the real conference actually sells, in descending order.
 *
 * This was `diamond | platinum | gold | silver | startup`, which was invented.
 * The live site's sponsor strip is a Whova widget, and its public design payload
 * (`event_webpage/sponsor/public/get_sponsor_design`) names exactly four tiers
 * with a size weight each — Platinum 3, Gold 2, Silver 1, Bronze 1. There is no
 * Diamond tier and no startup tier. Read in that order, this union is also the
 * sort order, so nothing needs a separate ranking table beyond `TIER_ORDER`.
 *
 * Those four are now the defaults rather than the whole set. The tier list is
 * `settings/sponsorTiers`, edited on Sponsor Tiering, and this field holds the
 * `id` of one entry — so the type is a string, and order and display name come
 * from `sponsor-tiers.ts`, never from this value.
 */
export type SponsorTier = string;
export type SkillLevel = "beginner" | "intermediate" | "advanced";
export type SessionFormat =
  | "keynote"
  | "talk"
  | "panel"
  | "workshop"
  | "poster"
  | "social";

/**
 * What a submitter can offer work as on a call (T276). The agenda's own
 * formats plus two the call for speakers takes and the agenda has no format
 * for: the HCLS symposium and tools and demonstrations. Promotion onto the
 * agenda maps those two onto a talk (`agendaFormat` in cfp-core).
 */
export type CallSessionType = SessionFormat | "hcls" | "demo";

/**
 * A person may hold several of these at once, which is why this is a list and
 * not a scalar. With 150+ speakers among ~1,000 attendees, roughly one in seven
 * users needs two, and an organizer who also gives a talk should not have to
 * pick. Mirrored into the `roles` custom claim, which is what `firestore.rules`
 * actually reads.
 */
export type Role =
  | "attendee"
  | "speaker"
  | "organizer"
  | "reviewer"
  | "exhibitor"
  | "checkin";

/** Published state. Nothing an attendee may have saved is ever hard-deleted. */
export type PublishStatus = "draft" | "published" | "cancelled";

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** `users/{uid}` — the full profile. Readable only by its owner and organizers. */
export interface UserDoc extends BaseDoc {
  email: string;
  name: string;
  /**
   * Made by an app sign-in (Google or emailed code) for an address with no
   * ticket (T477/T478). Written by the server only; no client may set or clear
   * it (it is not on the `users` update allowlist). Organizer attendee views
   * leave such a profile out unless a registration exists for its address, so
   * the attendee list, segments, exports and "all attendees" mail stay ticket
   * holders plus the staff and speaker profiles they always included. Cleared
   * when the address gets a ticket.
   */
  appOnly?: boolean;
  photoURL?: string;
  title?: string;
  company?: string;
  bio?: string;
  interests: string[];
  /**
   * LinkedIn and X (T509), each in the one canonical form `social-links.ts`
   * produces and the rules require. `github` and `website` were never written
   * by anything and the rules refuse them.
   */
  social?: { linkedin?: string; x?: string; github?: string; website?: string };
  /** False until onboarding is completed. */
  onboarded: boolean;
  /**
   * Opting out does not filter this profile out of the directory — it causes
   * `directory/{uid}` to be deleted outright, so the record never reaches
   * another device. Rules can hide documents but not fields, which is why the
   * directory is a separate projection at all.
   */
  visibleInDirectory: boolean;
  /** Separate from directory visibility: you may be findable but not messageable. */
  messagingEnabled: boolean;
  notificationPrefs: {
    announcements: boolean;
    messages: boolean;
    /** Schedule changes: shown as "Schedule changes" on Me › Notifications. */
    sessionReminders: boolean;
    /** Meeting requests (T562). Absent means on; see `wantsPush` in push.ts. */
    meetings?: boolean;
  };
  /** Written only by Cloud Functions; mirrored into the custom claim. */
  roles: Role[];
  /**
   * This account's own registration, as an id — the pointer `firestore.rules`
   * needs to find out which ticket the caller holds.
   *
   * ── Why a pointer the client writes, and why that is safe ──────────────────
   *
   * Gating a stream by ticket type means a rule has to answer "what ticket does
   * this token hold", and nothing in the token says. The ticket is on
   * `registrations/{id}`, whose id is `reg_` + sha256(email) — and the rules
   * language has no hash function, so a rule cannot address the caller's own
   * registration from their address. The seat rules get around it by having the
   * client name the registration *in the write*; a read has no such field, only
   * the document path, so the pointer has to be stored.
   *
   * It is written by the app, so it is not trusted, and it does not need to be:
   * the rule reads the registration this points at and then checks that it
   * belongs to the caller with `registrationIsMine()` — the same address fold
   * the badge uses. Pointing it at somebody else's registration gets a denial,
   * not their ticket.
   *
   * Absent on every profile written before 2026-09-23, and absent reads as "no
   * ticket type known", which passes an unrestricted stream and is refused by a
   * restricted one. That is the safe direction.
   */
  registrationId?: string;
  /**
   * Gamification (T555): true hides this person from the public leaderboard.
   * Their own score stays visible to them alone.
   */
  leaderboardOptOut?: boolean;
  /**
   * True while this account still holds the temporary password it was
   * provisioned with, and the app must not let the attendee past the change
   * screen until it is false.
   *
   * ⚠️ The flag is what makes handing out a weak password defensible at all
   * — see `@kgc/scripts/src/lib/temporary-password.ts` for the argument. Set to
   * `true` by `provisionAttendeeAccount` on the accounts it *creates*, never on
   * one that already existed, because an attendee who has already chosen a
   * password must not be told to change it by somebody else's second purchase.
   *
   * `firestore.rules` lets the owner move it to `false` and to nothing else, so
   * a client can clear the flag it has satisfied and cannot raise it on anyone,
   * itself included. Absent on every account provisioned before 2026-09-02 and
   * on every account that never had a password, and absent reads as "nothing to
   * change" — the safe direction, since the alternative is locking existing
   * attendees out of the app behind a prompt they cannot satisfy.
   */
  mustChangePassword?: boolean;
  /**
   * True when the account has **no password at all** and the attendee is being
   * asked to choose their first one, rather than replace a temporary one.
   *
   * Set by `verifySignInCode` on the sign-in that creates the account: an
   * account minted from a six-digit email code is created with an address and
   * no credential, so there is nothing for `/change-password` to reauthenticate
   * against. That screen asks for the current password and would otherwise
   * present a required field nobody can fill.
   *
   * Always accompanied by `mustChangePassword: true` — that is the flag
   * `_layout.tsx` gates the redirect on, and this one only says *which* of the
   * two situations the attendee is in. Cleared together with it.
   */
  mustSetPassword?: boolean;
  /**
   * When this attendee answered the event code prompt.
   *
   * Its presence is the whole of it: the prompt is asked once, and this is how
   * the app remembers it was. It is not a credential and nothing gates on it —
   * `firestore.rules` lets the owner write it once and never move it, so a
   * client can record its own answer and cannot un-join anybody, itself
   * included.
   *
   * Absent on every account that signed in before a code was set, and on every
   * account while no code is required. An organizer who switches the code on
   * mid-event is asking the whole room, not only the people who arrive after —
   * so absent means "ask", and that is the intended direction.
   */
  joinedAt?: Timestamp;
  /**
   * When this account finished or dismissed the first-run welcome (T498), so
   * it is shown once per account. Absent until then. Written once by the app.
   */
  welcomedAt?: Timestamp;
  /**
   * @deprecated Since T498 there is one graph avatar for everyone and no
   * picker, so the app neither writes nor reads this. Older builds wrote an
   * integer from 0 to 3, and the rules still accept it so they keep saving.
   */
  avatarVariant?: number;
}

/**
 * `directory/{uid}` — the slim projection every attendee may read.
 *
 * Deliberately small: ~450 bytes, so all 1,000 load in one fetch (~450 KB) and
 * search happens in memory. That is faster and better than any Firestore query
 * could be, works offline, and needs no search service. Written only by the
 * `mirrorDirectory` trigger, which deletes the document when the owner opts out.
 */
export interface DirectoryDoc {
  eventId: string;
  uid: string;
  name: string;
  title?: string;
  company?: string;
  photoURL?: string;
  interests: string[];
  /** @deprecated See `UserDoc.avatarVariant`. Older builds still write it. */
  avatarVariant?: number;
  /**
   * The profile's LinkedIn and X links (T509), canonical URLs only
   * (`publicSocial` in social-links.ts). Absent when there are none.
   */
  social?: { linkedin?: string; x?: string };
  updatedAt: Timestamp;
}

/**
 * `registrations/{opaqueId}` — the imported ticket list.
 *
 * Keyed by an opaque server-minted id rather than the email address, for three
 * reasons: addresses change; `"a/b@example.com"` is a legal address and an
 * illegal Firestore path segment; and an email-keyed collection is a membership
 * oracle — anyone who can attempt a read learns who holds a ticket.
 */
/** One extra ticket on a registration. See `RegistrationDoc.extras`. */
export interface RegistrationExtra {
  /** `ticketTypes` id, e.g. `workshops`. */
  tierId: string;
  /** The tier's name when it was added, e.g. "Workshops". */
  name: string;
  /** The order that paid for it. Absent on one an organizer added by hand. */
  orderId?: string;
  /** The seat on that order, for a cart that bought it beside other tickets. */
  seat?: number;
  addedAt: Date | Timestamp;
}

export interface RegistrationDoc extends BaseDoc {
  /**
   * The paid order and seat this ticket came from, when it came from one.
   * Written by `ensureRegistration` when a purchase passes them, and read back
   * so a replayed webhook updates this ticket rather than issuing another. One
   * address can hold several tickets, each with its own `orderId` and `seat`.
   * Absent on imported, hand-added and pre-2026-09-26 registrations.
   */
  orderId?: string;
  seat?: number;
  /**
   * The six-digit password this registration's account was provisioned with,
   * held only until the attendee replaces it.
   *
   * ⚠️ A plaintext Auth credential at rest. It exists because the password is
   * random per buyer and therefore cannot be recomputed, and the confirmation
   * page at `/order/{token}` has to be able to show it. `clearTemporaryPassword`
   * deletes it as soon as `users/{uid}.mustChangePassword` is false, so the
   * window is "until first sign-in" rather than the life of the event.
   *
   * Same document and same rule as `qrSecret` and `claimCode`: readable by the
   * registration's owner and by nothing else on the client. Absent on every
   * registration created before 2026-09-04, on every account that already
   * existed at purchase, and whenever `ISSUE_TEMPORARY_PASSWORDS=0`.
   */
  tempPassword?: string;

  email: string;
  /** Lowercased-and-hashed, so lookup never requires the plaintext as a key. */
  emailHash: string;
  /** Addresses an attendee may also sign in with — assistants, forwards, aliases. */
  altEmails: string[];
  name?: string;
  /**
   * What an organizer typed for a badge, from Attendees. The attendee's own
   * profile (`users/{uid}`) wins wherever both exist; these are what a ticket
   * holder who never opens the app is printed with.
   */
  title?: string;
  company?: string;
  ticketType?: string;
  /**
   * Extra tickets added to this badge after it was issued, such as Workshops
   * bought in December by somebody who bought Main Conference in October. One
   * person keeps one registration, one QR code and one claim code; each extra
   * names the tier and the order that paid for it, so refunding that order
   * takes off exactly this entry. `ticketType` stays the admission ticket.
   * Written only by the server (`ensureRegistration`, `removeOrderExtras` and
   * `releaseAdmission` in `@kgc/scripts`). Absent on a badge with no extras.
   *
   * A Workshops-only badge (2026-10-07) has `ticketType: "Workshops"` and no
   * extras. A conference ticket bought later joins it: `ticketType` becomes
   * the conference ticket and Workshops moves in here, keeping its order.
   */
  extras?: RegistrationExtra[];
  /**
   * `extras[].name`, kept in step with `extras` by the same writes. A plain
   * list because `firestore.rules` checks session access with
   * `hasAny`, and rules cannot map over a list of maps.
   */
  extraNames?: string[];
  /**
   * Orders whose admission ticket was refunded or disputed while the badge
   * stayed active for an extra still paid for: Main Conference refunded on a
   * "Main Conference + Workshops" badge, leaving it Workshops-only
   * (2026-10-07). Written by `releaseAdmission`, and what makes a replay of
   * that refund leave the badge alone.
   */
  releasedAdmissions?: string[];
  status: "active" | "cancelled" | "transferred";
  /**
   * The two ends of a transfer, or of a corrected address. A registration's id
   * is derived from its email, so moving a ticket to another address is a new
   * document rather than an edit, and these are the only link between the two.
   */
  transferredTo?: string;
  transferredFrom?: string;
  /**
   * Present while an organizer's cancellation is holding a paid seat out of
   * `quantitySold`. Names the order and tier it was taken from, so reinstating
   * puts back exactly what cancelling released. See `OrderDoc.releasedSeats`.
   */
  seatRelease?: { orderId: string; ticketTypeId: string };
  /**
   * The same for the extras on the badge (Workshops), each from the order that
   * paid for it: cancelling a Main Conference + Workshops badge gives both
   * seats back, and reinstating takes both again.
   */
  extraSeatReleases?: { orderId: string; ticketTypeId: string }[];
  /** Set once the holder has signed in and claimed the registration. */
  claimedByUid?: string;
  /**
   * The shared demo login handed out with the Expo Go QR code (T223). Its badge
   * works in the app, but it is not a person coming to the event, so the
   * dashboard leaves it out of attendee counts and check-in totals.
   */
  demo?: boolean;
  /** Six characters, typed at check-in or a lead desk in place of the QR. Not printed or emailed since 2026-09-26, and not a sign-in code. */
  claimCode?: string;
  /**
   * This attendee's own referral code, e.g. `KGC27-7QF2`. Minted at fulfilment
   * by `ensureReferralCode` and reserved in `referralCodes/{code}`, which is what
   * keeps it unique. It goes into the personal link in the confirmation email's
   * "Bring your team" block.
   */
  referralCode?: string;
  /**
   * Who brought this attendee: the referral code their buyer arrived with. Only
   * ever written for a code that resolved to somebody else, and never
   * overwritten, so a replayed webhook cannot move the credit. See
   * `scripts/src/lib/referrals.ts`.
   *
   * ⚠️ The code only, never the referrer's registration id. The holder can read
   * this document, and a registration id is a hash of an email address, so it
   * would let them confirm a guessed address for their referrer. The owner is
   * resolved server-side through `referralCodes/{code}`, which no client reads.
   */
  referredBy?: { code: string; at: Date | Timestamp };
  /**
   * The `utm_*` values on the link the buyer arrived through, kept as a backup
   * to `referredBy` for links shared onward or pasted without the code.
   */
  utm?: { source?: string; medium?: string; campaign?: string };
  /**
   * Random and opaque, and the only thing that goes into a badge QR. A uid in a
   * QR payload would let anyone who photographs a badge learn an identity.
   */
  qrSecret: string;

  /**
   * The organizer's label for this person: an id from `settings/
   * attendeeCategories`, the name it had when it was set, and who set it.
   *
   * `category` is a copy on purpose. The holder's phone can read this document
   * and cannot read the settings bag, so the name travels with the ticket; a
   * rename on the dashboard rewrites it. `categorySource: "manual"` is what
   * stops a repeat purchase from undoing a hand assignment. Not a role and not
   * a claim: nothing in `firestore.rules` reads it.
   */
  categoryId?: string;
  category?: string;
  categorySource?: "manual" | "ticket";

  /**
   * Answers to the registration question form, keyed by `QuestionFieldDef.id`.
   *
   * ── Why these live on the registration and not on the order ────────────────
   *
   * A dietary requirement belongs to the *person*. It survives a transferred
   * ticket, it is still true if the order is refunded and re-bought, and it must
   * not be readable by anything querying orders — an `orders` list is the entire
   * buyer database in one query. Putting answers on the order because that is
   * where the form posted is the mistake this comment exists to prevent.
   *
   * Keyed by field id rather than by prompt text, so rewording a question does
   * not orphan every answer already given to it.
   */
  answers?: Record<string, string | string[] | boolean>;
  /**
   * Set by the Resend webhook when mail to this address bounced, or the reader
   * marked it as spam. Shown beside the attendee on the dashboard, so the desk
   * can answer "I never got my ticket" with "it bounced".
   */
  bouncedAt?: Timestamp;
  complainedAt?: Timestamp;
}

/**
 * One question on a registration form.
 *
 * A closed set of kinds, deliberately. An open builder is the project Whova has
 * been iterating on for years; a fixed set covers dietary requirements, t-shirt
 * size, job function and a consent box, which is what a conference actually
 * asks.
 *
 * The one piece of logic it does carry is `showIf`, one level deep: a question
 * revealed by a particular answer to an earlier choice or tick box. The shared
 * builder in `@kgc/scripts/src/lib/question-forms.ts` has held the rules for it
 * since the call for abstracts was built, and both forms use the same ones — a
 * second notion of "is this question being asked?" is how a checkout comes to
 * reject an answer its own page never showed a field for.
 */
export interface QuestionFieldDef {
  /**
   * Stable for the life of the question, and the key answers are stored under.
   * Generated once from the prompt; never regenerated, because rewording a
   * question must not orphan the answers already given to it.
   */
  id: string;
  prompt: string;
  kind:
    | "short-text"
    | "long-text"
    /** One of `options`. */
    | "choice"
    /** Any of `options`. Stored as an array. */
    | "multi-choice"
    /** A plain yes/no. Stored as a boolean. */
    | "checkbox"
    /**
     * A consent box, which is a checkbox with a different meaning: it records a
     * decision rather than a preference, so it may not be pre-ticked and a
     * "required" consent is a contradiction the editor refuses.
     */
    | "consent";
  /** For `choice` and `multi-choice`. Ignored otherwise. */
  options?: string[];
  required: boolean;
  helpText?: string;
  /**
   * Ask only on these tiers. Empty or absent means every tier for the
   * form's audience — which is what most questions want.
   */
  ticketTypeIds?: string[];
  /**
   * Present on a sub-question: the earlier answer that reveals it.
   *
   * Sub-questions live in the same flat `fields` array as everything else rather
   * than nested inside their parent, because answers are a flat map keyed by
   * field id at every depth. One level deep, and the validator enforces that.
   */
  showIf?: FieldTrigger;
  order: number;
}

/**
 * The kinds every form in this project can hold.
 *
 * `description` is a block of prose that collects no answer. It is deliberately
 * *not* on `QuestionFieldDef`: `apps/web`'s checkout renderer switches on that
 * narrower union with a text-input fallback, so widening it would render an
 * explanatory paragraph as an empty box on the payment page and typecheck
 * cleanly while doing it.
 *
 * There is no separate "abstract" kind. An abstract is a `long-text` with an
 * explicit `maxLength`; a kind of its own would be `long-text` under a different
 * name, with two code paths that then have to agree about trimming.
 */
export type FormFieldKind = QuestionFieldDef["kind"] | "description";

/**
 * Who may see the answer to a question.
 *
 * The submitter always sees their own answers — this is about everybody else.
 * `organizers` is what an absent value means, because that is what every answer
 * this project has ever stored is today, and a field whose visibility somebody
 * forgot to set must not become the one that publishes an email address.
 *
 * ⚠️ This is a *display* decision, enforced by whoever renders the answer
 * (`canSee` / `redactAnswers` in `@kgc/scripts/src/lib/question-forms.ts`). It is
 * not a security boundary — `firestore.rules` filters documents and not fields —
 * so a genuinely secret answer belongs in a subcollection, the way
 * `submissions/{id}/identity` does for blind review.
 */
export type FieldVisibility = "public" | "reviewers" | "organizers";

/**
 * What makes a sub-question appear: one parent, one answer.
 *
 * Anything richer — two conditions, a range, "any answer except" — is a rules
 * engine that has to be rendered, validated and then explained to an organizer
 * inside a dropdown.
 */
export interface FieldTrigger {
  /** The id of the parent question. Never a prompt: ids are what answers key on. */
  fieldId: string;
  /**
   * The parent answer that reveals this question. For `multi-choice` it is
   * satisfied when the value is among those picked; for `checkbox`/`consent` it
   * is the string `"true"`, meaning ticked.
   */
  equals: string;
}

/**
 * One field on any form this project builds — registration questions and the
 * call for abstracts alike.
 *
 * A widening of `QuestionFieldDef`, not a replacement: every `QuestionFieldDef`
 * is a valid `FormFieldDef`, so `questionForms/{audience}` documents flow
 * through the shared builder untouched and every existing caller keeps its own
 * narrower type. Nothing changes for registration until somebody defines a field
 * that uses one of the two properties below.
 *
 * The builder, the validator and the version planner that operate on this shape
 * live in `@kgc/scripts/src/lib/question-forms.ts` rather than here, for the
 * reason that package exists at all: `apps/web` renders these forms and
 * `apps/organizer` edits them, and neither can import the other. This file holds
 * the shape; that one holds the rules about it.
 */
export interface FormFieldDef extends Omit<QuestionFieldDef, "kind"> {
  kind: FormFieldKind;
  /**
   * Characters allowed in a text answer. Absent means the default for the kind:
   * 200 for `short-text`, 2,000 for `long-text` — the numbers registration has
   * always enforced, so an existing form is unaffected.
   *
   * Capped by `MAX_ANSWER_LENGTH` in the validator. 10,000 for a paragraph is a
   * real limit rather than a round number: Firestore's own ceiling is a megabyte
   * per *document*, and a submission carries a title, an abstract and every
   * other answer beside it.
   */
  maxLength?: number;
  /** Who may see the answer. Absent means `organizers`. */
  visibility?: FieldVisibility;
  /*
   * `showIf` is inherited from `QuestionFieldDef` rather than declared here.
   * It started on this type, for the call for abstracts, and moved up when the
   * registration form began using it too — one declaration, so the two forms
   * cannot drift into two shapes of the same idea.
   */
}

/**
 * `questionForms/{audience}` — the registration questions for one audience.
 *
 * One document per audience rather than per ticket type, because the questions
 * a conference asks are overwhelmingly the same across its tiers and
 * `QuestionFieldDef.ticketTypeIds` handles the exceptions. A form per tier
 * would mean editing the dietary question four times and getting it wrong once.
 *
 * ── Answers are collected before Checkout, never during it ─────────────────
 *
 * Stripe's hosted Checkout supports at most three custom fields, text/numeric/
 * dropdown only — enough for a t-shirt size, not for a consent flow. So the
 * form is rendered on our own page before the redirect, and the answers are
 * held in `pendingAnswers` until the webhook confirms the payment.
 */
export interface QuestionFormDoc extends BaseDoc {
  audience: TicketAudience;
  fields: QuestionFieldDef[];
  /** Off means the questions are not asked. Editing a live form is not a draft. */
  active: boolean;
  /**
   * Who last changed the questions, and when.
   *
   * On the document rather than only in the audit log, because the question an
   * organizer asks about a form is "is this current?" — and that is answered by
   * a date on the screen they are already looking at.
   */
  updatedBy?: string;
}

/**
 * `pendingAnswers/{checkoutRef}` — answers waiting for a payment to confirm.
 *
 * ── Why this collection has to exist ───────────────────────────────────────
 *
 * The buyer answers the questions on our page, then leaves for Stripe. The
 * registration they belong to does not exist yet and will not until the webhook
 * fires — which may be seconds later, or after a retry, or never if they
 * abandon. The answers cannot ride in Stripe metadata (500 characters per
 * value) and cannot be held in a session (there isn't one).
 *
 * So they are written here first, keyed by a reference the checkout carries,
 * and copied onto the registration at fulfilment.
 *
 * ── It is server-only and it holds personal data ───────────────────────────
 *
 * Dietary requirements and accessibility needs are among the most sensitive
 * things a conference collects. This has no `firestore.rules` match block and
 * must not get one: it is written by the website's server action and read by
 * its webhook, both with the Admin SDK.
 *
 * A row for an abandoned checkout is orphaned by design. `expiresAt` marks it
 * for deletion — nothing prunes it yet, and that is recorded as a gap rather
 * than pretended away.
 */
export interface PendingAnswersDoc extends BaseDoc {
  answers: Record<string, string | string[] | boolean>;
  email: string;
  ticketTypeId: string;
  /** After this, the row is junk. Nothing deletes it yet — see the docblock. */
  expiresAt: Timestamp;
}

// ---------------------------------------------------------------------------
// Programme
// ---------------------------------------------------------------------------

/** `tracks/{id}` */
export interface TrackDoc extends BaseDoc {
  name: string;
  color?: string;
  description?: string;
}

/** `rooms/{id}` — replaces the free-text `SessionDoc.room`, so a room rename is one write. */
export interface RoomDoc extends BaseDoc {
  name: string;
  building?: string;
  floor?: string;
  capacity?: number;
  /** Where the pin sits on the floorplan image, as a 0–1 fraction of each axis. */
  mapX?: number;
  mapY?: number;
}

/** `sessions/{id}` */
export interface SessionDoc extends BaseDoc {
  title: string;
  description?: string;
  /**
   * Local wall time is the authoring truth; the UTC instants and `day` below are
   * derived from it. This is the way round that survives a tzdata change — an
   * organizer says "Tuesday at 09:00 in New York", not "13:00 UTC", and if the
   * offset rules change it is the instant that should move, not the programme.
   */
  timeZone: string;
  /** `YYYY-MM-DDTHH:mm` wall clock in `timeZone`. */
  startsAtLocal: string;
  endsAtLocal: string;
  /** Derived UTC instants. Never authored directly. */
  startsAt: Timestamp;
  endsAt: Timestamp;
  /**
   * `YYYY-MM-DD` in `timeZone` — lets day tabs query by equality instead of
   * timezone-aware ranges. **Derived server-side on write, never on the client:**
   * a 21:00 reception is 01:00 UTC the next day, and a client computing this in
   * the device zone puts it on the wrong tab.
   */
  day: string;
  roomId?: string;
  /** Cached from `RoomDoc.name` for the agenda list. Never decided from. */
  roomName?: string;
  /** Programme chairs cross-list talks, so a session can sit in several tracks. */
  trackIds: string[];
  /** Cached for the agenda card. */
  primaryTrackName?: string;
  primaryTrackColor?: string;
  format: SessionFormat;
  skillLevel?: SkillLevel;
  speakerIds: string[];
  /** Cached for the agenda list, so it renders without N speaker reads. */
  speakerNames?: string[];
  tags: string[];
  slidesUrl?: string;
  status: PublishStatus;
  /**
   * Where this session's *content* came from. Absent means authored normally.
   *
   * `'fabricated'` marks a session whose title, abstract and speaker assignment
   * were generated rather than supplied by a programme committee — written by
   * `scripts/src/lib/programme-2026.ts`, which carries the full argument.
   *
   * It exists because that programme puts **real, named speakers** on talks
   * they never gave. The people are real, the tracks and the timetable are
   * scraped from the published conference, and the talks are invented; without
   * a field saying so, the only record of which half is which is a docblock in
   * a script nobody reads before pointing a demo at a room full of people.
   * Nothing renders it — it is for answering "is this programme real?" with a
   * query instead of an argument, and for finding every such document again on
   * the day a genuine programme replaces them.
   */
  provenance?: "fabricated";
  /** Soft delete. Attendees have this saved and Firestore has no cascade. */
  deletedAt?: Timestamp;
  /** Groups repeated runs of the same workshop. */
  seriesId?: string;
  /**
   * Bumped on every reschedule. With `stableGuid` this lets an exported calendar
   * event update in place instead of appearing twice (RFC 5545 SEQUENCE).
   */
  sequence: number;
  stableGuid: string;
  /** Organizers toggle these per session. */
  qaEnabled: boolean;
  pollsEnabled: boolean;
  /**
   * "Approve questions automatically" (T597). Absent means off: new questions
   * wait for a moderator. See `qa-auto-approve.ts`. Dashboard-written only.
   */
  qaAutoApprove?: boolean;
  /** When `qaAutoApprove` was last turned on. The server sweep approves only questions asked since. */
  qaAutoApproveFrom?: Timestamp;
  /**
   * Seats. Absent or 0 means uncapped.
   *
   * Enforced twice: the app takes a seat in a transaction over
   * `sessionSeats/{sessionId}`, and `firestore.rules` re-checks the same
   * arithmetic with `getAfter()`, so a hand-built request cannot take seat 41
   * of 40. The cases live in `session-seats.ts` beside this file. Lowering a
   * cap below the seats already taken removes nobody; the session just stops
   * promoting from its waitlist until it is back under.
   */
  capacity?: number;
  /**
   * Ticket types that may take a seat, as the names `RegistrationDoc.ticketType`
   * holds. Absent or empty means every ticket. Names rather than ticket type
   * ids because the registration carries the name and the rules compare the
   * two directly. Edited on Attendees, Ticket Session Mapping.
   */
  eligibleTicketTypes?: string[];
  /**
   * That this session has a stream, and how it is running. Display only.
   *
   * ── Why a flag here and the link in a subcollection ─────────────────────────
   *
   * `firestore.rules` filters documents, not fields (see the security model in
   * `AGENTS.md`), so a stream URL restricted to one ticket tier cannot live on
   * the session document — every attendee may read a published session, and a
   * field on it is a field they have. The URL lives in
   * `sessions/{id}/watch/{stream|recording}`, which is gated on its own.
   *
   * What is left here is the part that is not a secret: that something is on,
   * and whether it needs a particular ticket. That is what an agenda row needs
   * to draw a "Live now" pill without a second read per session, and what the
   * dashboard's Streaming Setup counts. Absent means no stream has been set up.
   *
   * Written only by the dashboard, alongside the watch document, and cleared
   * with `FieldValue.delete()` rather than by omission — under `merge` an
   * `undefined` writes no key at all (AGENTS.md gotcha 9), so a removed stream
   * would leave a "Live now" pill on the agenda for ever.
   */
  streamState?: "scheduled" | "live" | "ended";
  /**
   * Who hosts the stream: `youtube`, `vimeo`, `streamyard`, `zoom` or `embed` (T540, T598). Not a
   * secret, and on the session so Watch can offer "Join in app" for a Zoom
   * session without reading every gated stream document. Written and cleared
   * beside `streamState`.
   */
  streamProvider?: "youtube" | "vimeo" | "streamyard" | "zoom" | "embed";
  /** A recording exists for this session. The link itself is gated. */
  hasRecording?: boolean;
  /**
   * The stream or the recording names ticket types. The agenda says "included
   * with your ticket" or does not, without anybody having to be refused first.
   */
  watchRestricted?: boolean;
  /**
   * The ticket type **names** that may watch this session live, and the ones
   * that may watch the recording. Empty or absent means every ticket type.
   *
   * ── Why the names are out here and the links are not ────────────────────────
   *
   * The link is the thing that is sold; the tier that bought it is on the
   * website's pricing page. So the names are not a secret, and a reader who is
   * about to be refused needs them: "this is for All Access and Gold tickets"
   * is something a person can act on, and "you are not allowed to watch this"
   * is not. They cannot be read out of the watch document itself, because the
   * whole point of that document is that the reader who needs this sentence is
   * the one being denied it.
   *
   * Two lists rather than one union, and that distinction is load-bearing: a
   * free live stream with a recording sold to the video-library tiers is the
   * ordinary arrangement here, and a union would put "not on your ticket" on a
   * stream anybody may watch. `watchRestricted` stays as the one-bit summary
   * the dashboard already counts.
   *
   * Written by the dashboard beside the watch documents, always either written
   * or `FieldValue.delete()`d (AGENTS.md gotcha 9), so lifting a restriction
   * really lifts it.
   */
  streamTicketTypes?: string[];
  /**
   * Session chat (T555). Absent or true means on; the dashboard writes `false`
   * to turn one session's chat off. Who may read and post follows
   * `streamTicketTypes`, the same audience as the live stream.
   */
  chatEnabled?: boolean;
  recordingTicketTypes?: string[];
  /**
   * When the recording stops being available, if it ever does.
   *
   * Out here for the same reason as the names: a list of recordings has to be
   * able to say "available until 31 December" without one gated read per row,
   * and a reader whose library has closed is owed the date rather than a
   * refusal. The authoritative window is still the one on the recording
   * document, which is what the player checks.
   */
  recordingUntil?: Timestamp;
  /**
   * The `sponsors/{id}` that sponsors this session (T523). The agenda, the
   * session screen and Watch draw "Sponsored by <name>" from the sponsor
   * document itself, so a new logo shows without touching the session. Absent
   * means not sponsored; cleared with `FieldValue.delete()` (gotcha 9).
   */
  sponsorId?: string;
}

/**
 * `sessions/{sessionId}/watch/{WATCH_STREAM_DOC}` — where to watch this session
 * live, and who may.
 *
 * A subcollection document rather than fields on the session, because rules
 * filter documents and not fields, and this is the one thing about a session
 * that is not for everybody. The session carries `streamState` so the agenda
 * can say a talk is live without being allowed to say where.
 *
 * Server-written. Every write is the dashboard with the Admin SDK; the client
 * rule is read-only, and the read is the ticket check.
 */
export interface SessionStreamDoc {
  eventId: string;
  sessionId: string;
  provider: StreamProvider;
  /**
   * What the organizer pasted, kept verbatim so the editor round-trips and so
   * a mis-parse can be diagnosed from the document rather than from memory.
   * Nothing renders it.
   */
  source: string;
  /** Normalised by `parseStreamSource`. Where a person watches it. */
  watchUrl: string;
  /** Normalised. Equal to `watchUrl` when the provider refuses to be framed. */
  embedUrl: string;
  /** The provider's own id, where it has one. */
  videoId?: string;
  /** False for Zoom, which sends `X-Frame-Options` and cannot be embedded. */
  embeddable: boolean;
  state: StreamState;
  /**
   * Ticket type **names** that may watch, as `RegistrationDoc.ticketType`
   * holds them. Empty means every ticket type, and the writer always stores the
   * array so that "I removed the restriction" cannot silently keep it.
   */
  allowedTicketTypes: string[];
  updatedAt: Timestamp;
}

/**
 * `sessionZoom/{sessionId}` — what joins a Zoom session, kept from clients
 * (T540).
 *
 * Server-only: no `match` block in `firestore.rules`, so no client can read or
 * list it, and the dashboard writes it with the Admin SDK beside the stream
 * document. `POST /api/zoom/signature` reads it for an attendee who passes the
 * same ticket check as the stream document and returns the passcode with a
 * Meeting SDK signature. The stream document keeps only a link without `pwd`.
 */
export interface SessionZoomDoc {
  eventId: string;
  sessionId: string;
  /** Digits, or null for a link that names no meeting (handoff only). */
  meetingNumber: string | null;
  kind: "meeting" | "webinar";
  /** As attendees type it. '' when the organizer gave none. */
  passcode: string;
  /** The join link with its `pwd`, for the "Open in Zoom" fallback. */
  joinUrl: string;
  updatedAt: Timestamp;
}

/**
 * `sessions/{sessionId}/watch/{WATCH_RECORDING_DOC}` — the recording, once
 * there is one.
 *
 * Same document-level gating as the stream, and independent of it: a session
 * may have a stream, a recording, both or neither, and the two are separate
 * documents so an organizer can take the stream down without taking the
 * recording with it.
 */
export interface SessionRecordingDoc {
  eventId: string;
  sessionId: string;
  provider: StreamProvider;
  source: string;
  watchUrl: string;
  embedUrl: string;
  videoId?: string;
  embeddable: boolean;
  /** What the library lists it as. Defaults to the session title. */
  title: string;
  /** Absent when nobody typed one. Never 0 — 0 would read as an empty talk. */
  durationSeconds?: number;
  /** Absent means it is up as soon as it is saved. */
  availableFrom?: Timestamp;
  /** Absent means it stays up. The expiry a video library is usually sold with. */
  availableUntil?: Timestamp;
  allowedTicketTypes: string[];
  updatedAt: Timestamp;
}

/**
 * `sessionSeats/{sessionId}` — the seat counter for a capped or restricted
 * session. Created by the first attendee to take a seat.
 *
 * A separate document and not fields on the session, because attendees write
 * it and may not write a session.
 */
export interface SessionSeatsDoc {
  eventId: string;
  sessionId: string;
  taken: number;
  /** Uids waiting, first in line first. See `session-seats.ts` for why a list. */
  waitlist: string[];
  updatedAt: Timestamp;
}

/**
 * `sessionSeats/{sessionId}/seats/{uid}` — one attendee's place, seated or
 * waiting. Tied to a registration so a seat always belongs to a ticket.
 */
export interface SessionSeatDoc {
  eventId: string;
  sessionId: string;
  uid: string;
  registrationId: string;
  status: "seated" | "waitlisted";
  createdAt: Timestamp;
  /** Set when a waitlisted seat becomes a real one. */
  promotedAt?: Timestamp;
}

/** `speakers/{id}` */
export interface SpeakerDoc extends BaseDoc {
  name: string;
  photoURL?: string;
  /**
   * Intrinsic pixel size of `photoURL`, when it is known.
   *
   * The public speakers page reserves the portrait box before the image loads,
   * because 137 circular portraits reflowing on arrival is the whole reason the
   * grid was measured in the first place. A portrait uploaded through the
   * console has no dimensions until something measures it, so both are optional
   * and the card falls back to a 200x200 box — the same fallback it used when
   * the roster was a checked-in constant.
   */
  photoWidth?: number;
  photoHeight?: number;
  /**
   * Lifts this speaker into the "Our First Speakers" block at the top of the
   * public page.
   *
   * This is an editorial choice, and until now it was one we could not express:
   * Whova stored it as `design.highlight_speakers` inside a widget we do not
   * run, so the roster carried it and `SpeakerDoc` did not. That asymmetry is
   * what forced the public page to choose between a checked-in roster and a
   * live one. It is a field now, so the organizer picks the highlights in
   * Speaker Manager and the page follows.
   */
  featured?: boolean;
  /**
   * Where this speaker sits in the published order, ascending.
   *
   * Absent for every speaker means "no editorial order", and the page falls
   * back to the surname sort it has always used. It exists because the imported
   * 2026 roster arrived in Whova's own `display_dict` order — nominally by last
   * name, with quirks that a re-sort would silently correct, including the
   * `(Phil) (Meredith)` row that sorts first. Preserving the order the roster
   * was published in is the difference between the page not changing and the
   * page nearly not changing.
   */
  displayOrder?: number;
  title?: string;
  company?: string;
  bio?: string;
  social?: { linkedin?: string; x?: string; website?: string };
  sessionIds: string[];
  /** Set when the speaker also holds a ticket, so the two identities join up. */
  userId?: string;
  /**
   * Kept off the website's speaker page, its speaker count and the app's
   * People tab, while still being a speaker everywhere in the dashboard.
   *
   * Set on a speaker the call for papers creates the moment a submission is
   * accepted (T249). Accepting is not announcing: Min's plan announces each
   * week's speakers the week after, once a bio and a headshot are in, and a
   * name with no photo appearing on the public page the second François
   * clicks Accept is the opposite of that. Speaker Manager clears it.
   * Absent means listed, which is every speaker that existed before this.
   */
  unlisted?: boolean;
  /**
   * Announced on the website before they have a published session (T549).
   *
   * The website's `/speakers` lists a speaker who is announced OR named on a
   * published session, and gives each a page at `/speakers/<slug>`. `unlisted`
   * still wins: a hidden speaker is not shown whatever this says. Announcing
   * from Speaker Manager clears `unlisted`, because announcing is listing.
   * Absent means not announced.
   */
  announced?: boolean;
  /** When `announced` last went from off to on. Cleared with it. */
  announcedAt?: Timestamp;
  /**
   * ⚠️ Legacy: nothing writes this any more. Addresses live in
   * `speakerContacts/{id}` (T252), and readers fall back to this field only so
   * a record written before the move still has its address.
   *
   * How to reach them before they hold a ticket.
   *
   * Contact details otherwise live only on `users`, joined by `userId` — which
   * is correct for an attendee and backwards for a speaker. You have a
   * speaker's address from the call for papers, months before they ever sign
   * in, and chasing a bio or a slide deck is precisely the thing you need it
   * for. Requiring them to claim a ticket first would mean the organizer cannot
   * email the people they most need to email.
   *
   * Read in preference to the `users` record: this is the address the programme
   * committee actually corresponds with, and it may deliberately differ from
   * whichever address they later bought a ticket with.
   */
  contactEmail?: string;
}

/**
 * `speakerContacts/{speakerId}` — how to reach one speaker (T252).
 *
 * Off the speaker record because `speakers` is readable by every ticket
 * holder and rules filter documents, not fields: an address on the speaker
 * was an address anybody with the SDK could list. Server-only, read and
 * written with the Admin SDK by the dashboard and the website.
 */
export interface SpeakerContactDoc {
  eventId: string;
  speakerId: string;
  /** Lower case. */
  email: string;
  updatedAt: Timestamp;
}

/**
 * What a speaker typed into their own profile link, before an organizer has
 * looked at it.
 *
 * Every key is optional and an absent key means "they left it alone", which is
 * not the same as "they cleared it" — an empty string is how the form says
 * cleared, and the approval writes that through as a deletion. The two have to
 * stay distinguishable or a speaker who only fixed their job title would wipe
 * their own bio.
 */
export interface SpeakerProfileDraft {
  title?: string;
  company?: string;
  bio?: string;
  /**
   * A link to a headshot, as typed.
   *
   * Not an upload. Files enter this project through one path only
   * (`apps/organizer/src/lib/uploads.ts`), which holds the Admin SDK credential
   * and lives in the dashboard; the public website has no writer for the bucket
   * and must not grow one just for this form. So a speaker sends a link and the
   * organizer, who already has the file picker on Speaker Manager, uploads the
   * file if one is sent instead. The portal page says so rather than offering a
   * control that cannot work.
   */
  photoURL?: string;
  social?: { linkedin?: string; x?: string; website?: string };
  /**
   * `sessions/{id}` → the slides link for that one session.
   *
   * Keyed by session rather than a single field on the speaker because a
   * speaker with a keynote and a workshop has two decks, and the field the
   * agenda reads is `SessionDoc.slidesUrl`. Only sessions that already name
   * this speaker are accepted; the approval re-checks that rather than trusting
   * whatever keys arrived.
   */
  slides?: Record<string, string>;
}

/**
 * Where one speaker's self-service link has got to.
 *
 * Deliberately linear, because it is a chase list and the only question an
 * organizer asks is "who is still holding me up". `sent` is set when a link
 * goes out, `opened` the first time the page is loaded, `submitted` when they
 * press the button, and the last two when an organizer decides.
 */
export type SpeakerProfileEditStatus =
  | "sent"
  | "opened"
  | "submitted"
  | "approved"
  | "rejected";

/**
 * `speakerProfileEdits/{speakerId}` — the self-service link for one speaker,
 * what they sent back, and where it stands.
 *
 * Server-only, and `collections.ts` says why it is not a field on the speaker.
 * Keyed by the speaker id so there is exactly one of these per speaker: a
 * second submission replaces the first, which is what "I sent the wrong bio"
 * should do.
 */
export interface SpeakerProfileEditDoc extends BaseDoc {
  speakerId: string;
  status: SpeakerProfileEditStatus;
  /** When a link was last mailed, and to which address. */
  linkSentAt?: Timestamp;
  linkSentTo?: string;
  openedAt?: Timestamp;
  submittedAt?: Timestamp;
  decidedAt?: Timestamp;
  /** The organizer who approved or turned it down. */
  decidedBy?: string;
  /** An organizer's note on why it was turned down. Their record, not a reply. */
  note?: string;
  /**
   * Epoch milliseconds. A link minted before this instant no longer opens.
   *
   * Milliseconds rather than a `Timestamp` because it is compared against the
   * token's own `iat`, which is epoch ms — `scripts/src/lib/speaker-token.ts`
   * has the argument for keeping revocation out of the token and here instead.
   */
  linksValidFrom?: number;
  /** The last thing they sent. Kept after a decision, as the record of it. */
  draft?: SpeakerProfileDraft;
  /**
   * Accepted submissions this speaker is still sending details for, so the
   * self-service page can ask for the final title and description before any
   * session exists. Server-only, like the rest of this document: submission
   * ids must not reach the public `speakers` record.
   */
  submissionIds?: string[];
}

/** `sessions/{sessionId}/materials/{id}` */
export interface SessionMaterialDoc {
  label: string;
  url: string;
  kind: "slides" | "paper" | "video" | "link" | "other";
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// Engagement
// ---------------------------------------------------------------------------

/** `users/{uid}/savedSessions/{sessionId}` — the personal agenda. */
export interface SavedSessionDoc {
  sessionId: string;
  savedAt: Timestamp;
  /** Local notification / push reminder opt-in for this session. */
  remind: boolean;
}

/** `users/{uid}/savedContacts/{contactUid}` */
export interface SavedContactDoc {
  contactUid: string;
  note?: string;
  savedAt: Timestamp;
}

/**
 * `threads/{threadId}` — 1:1 conversation. `threadId` is the two uids sorted
 * and joined with `_`, so a pair maps to exactly one thread.
 *
 * ⚠️ **That is all the id guarantees. Membership is NOT derivable from it and
 * nothing may parse one.** `participantIds` below is the only answer to "who is
 * in this conversation", and the `messages` rules read it through a `get()` on
 * this document — one of only four `get()`s in `firestore.rules`, and
 * deliberate. This docblock previously claimed the opposite, that membership was
 * provable from the path and that the rules therefore avoided that `get()`;
 * both halves were false. `threadIdFor()` in `collections.ts` carries the full
 * history and the reason it is the worst bug this repo has had.
 */
export interface ThreadDoc {
  eventId: string;
  participantIds: string[];
  lastMessage?: string;
  lastMessageAt?: Timestamp;
  lastSenderId?: string;
  /**
   * The message `lastMessage` previews. The rules require it on every client
   * write that changes the summary, and the message must be created in the
   * same batch (T459). Absent on threads written before that, or by the desk.
   */
  lastMessageId?: string;
  /** Unread count per participant uid. */
  unread: Record<string, number>;
}

/** `threads/{threadId}/messages/{id}` — immutable once sent. */
export interface MessageDoc {
  senderId: string;
  body: string;
  sentAt: Timestamp;
  /**
   * Set by an organizer from the dashboard's Reports queue (Admin SDK; the
   * rules let no client edit a message). The app leaves hidden messages out.
   */
  hidden?: boolean;
}

/** `communityPosts/{id}` */
export interface CommunityPostDoc extends BaseDoc {
  authorId: string;
  /**
   * The topic this post is filed under: a `communityTopics` id, which for the
   * built-in topics is also the old category id (T541, `community-topics.ts`).
   * A plain string because attendees create topics.
   */
  category: string;
  title: string;
  body: string;
  editedAt?: Timestamp;
  /**
   * `hidden` is a moderator's decision, reversible on the dashboard. `removed`
   * is the author's own Delete (T611): one way, and only from `visible`.
   */
  status: "visible" | "hidden" | "removed";
  /** When the author deleted it, with `status: "removed"`. */
  removedAt?: Timestamp;
  /** Maintained by a Cloud Function trigger; never client-writable. */
  replyCount: number;
  /** Maintained by a Cloud Function trigger; never client-writable. */
  reactionCount: number;
  /**
   * One photo (T555, the "Say hi" post): the poster's own upload under
   * `communityPhotos/<uid>/`, which the rules check.
   */
  imageUrl?: string;
}

/**
 * `communityTopics/{key}` (T541). A topic people file posts under.
 *
 * The id is `topicKey(title)` (`community-topics.ts`), so one name is one
 * topic. Created by a person, from the composer or the New topic button;
 * after that only the post counter moves from a client, and only an organizer
 * (on the dashboard) renames, pins, hides or deletes it. Its creator may
 * delete it while it is empty.
 */
export interface CommunityTopicDoc {
  eventId: string;
  title: string;
  description?: string;
  /** The creator's uid. */
  createdBy?: string;
  status: "visible" | "hidden" | "removed";
  /** Listed above the rest. Organizers only. */
  pinned?: boolean;
  /**
   * Posts filed here, moved by the poster's own client in the same batch as
   * the post (the rules check the pair), so a topic's creator can be told
   * whether it is empty. Never decremented: a hidden or deleted post still counts.
   */
  postCount: number;
  lastPostAt?: Timestamp;
  lastPostId?: string;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
}

/**
 * `communityTopicQuota/{uid}` (T541): how many topics this person has created
 * today. Moved in the same batch as each topic they create; the rules allow
 * `TOPICS_PER_DAY` per UTC day.
 */
export interface CommunityTopicQuotaDoc {
  /** UTC day number (`utcDayIndex`). */
  day: number;
  count: number;
  lastTopicId: string;
}

/**
 * `communityPosts/{postId}/reactions/{uid}__{key}`, and the same under
 * `replies/{replyId}/reactions/`: one document per person per emoji (T498).
 *
 * A subcollection rather than a map on the post, because security rules cannot
 * verify that a writer only touched their own entry inside an array or nested
 * map. The id is `{uid}__{key}`: since T505 the key is the emoji's code points
 * in hex (`reaction-emoji.ts`), and build 4's short names from
 * `COMMUNITY_REACTIONS` still pass, so a person holds each emoji once and only
 * their own.
 *
 * Documents from before T498 are keyed by the bare uid and carry 👍. They still
 * read, count, and can be deleted by their owner; nothing new is written there.
 */
export interface PostReactionDoc {
  uid: string;
  emoji: string;
  createdAt: Timestamp;
}

/**
 * `communityPosts/{postId}/replies/{id}`
 *
 * `status` exists so an organizer can moderate. Without it a reply can only be
 * edited by its own author and never removed, which means an abusive reply on a
 * board read by 1,000 attendees has no remedy at all — posts and questions both
 * have a moderation path and replies were the gap.
 *
 * Soft, like everything else here: hiding a reply must not orphan the counter a
 * trigger derives from it.
 */
export interface CommunityReplyDoc {
  authorId: string;
  body: string;
  /**
   * The reply this one answers, in the same post (T498). Absent for a reply
   * to the post itself. Set once on create; the rules check the parent exists.
   */
  parentId?: string;
  editedAt?: Timestamp;
  /** As on a post: `hidden` by a moderator, `removed` by its author (T611). */
  status: 'visible' | 'hidden' | 'removed';
  /** When the author deleted it, with `status: 'removed'`. */
  removedAt?: Timestamp;
  createdAt: Timestamp;
}

/**
 * `reports/{reporterId}__{targetKey}`: one person's report of one thing.
 *
 * Written by the app, read only by the dashboard (Admin SDK). The id makes a
 * second report of the same thing by the same person a refused create, which
 * is the de-duplication (`reportTargetKey` in `moderation-core.ts`).
 */
export interface ReportDoc {
  eventId: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetKey: string;
  /** Where the dashboard finds what was reported, e.g. `communityPosts/abc`. */
  targetPath: string;
  /** Who wrote it, when the app knew. The dashboard re-reads the target rather than trusting this. */
  targetAuthorId?: string;
  reason: ReportReason;
  note?: string;
  status: "open" | "actioned" | "dismissed";
  createdAt: Timestamp;
  /** Set by the dashboard. */
  resolvedBy?: string;
  resolvedAt?: Timestamp;
  /** What the organizer did: hid the content, or decided it was fine. */
  resolution?: "hidden" | "kept";
}

/** `users/{uid}/blocks/{blockedUid}`: this user no longer sees, or hears from, `blockedUid`. */
export interface BlockDoc {
  blockedUid: string;
  createdAt: Timestamp;
}

/** `sessions/{sessionId}/questions/{id}` — live Q&A. */
export interface SessionQuestionDoc {
  eventId: string;
  authorId: string;
  body: string;
  editedAt?: Timestamp;
  /** Maintained by a Cloud Function trigger; never client-writable. */
  upvoteCount: number;
  state: "pending" | "approved" | "answered" | "hidden";
  answered: boolean;
  createdAt: Timestamp;
}

/**
 * `sessions/{sessionId}/questions/{questionId}/upvotes/{uid}` — one document
 * per upvoter. A subcollection for the same reason as post reactions: an array
 * of uids cannot be safely written by many users at once.
 */
export interface QuestionUpvoteDoc {
  uid: string;
  createdAt: Timestamp;
}

/**
 * `sessions/{sessionId}/qaBoard/current` — the ranked board, materialised.
 *
 * Every client watching a keynote Q&A would otherwise hold a live listener on
 * the whole question collection and re-render on every upvote. At ~1,000
 * concurrent that is roughly 40M reads per keynote and ten snapshot callbacks a
 * second into a thousand React Native clients. One debounced document is ~1.35M
 * reads and 50× fewer re-renders. Rewritten at most once every five seconds.
 */
export interface QaBoardDoc {
  questions: {
    id: string;
    body: string;
    authorId: string;
    upvoteCount: number;
    state: SessionQuestionDoc["state"];
  }[];
  rebuiltAt: Timestamp;
}

/** `sessions/{sessionId}/polls/{id}` */
export interface PollDoc {
  eventId: string;
  question: string;
  /** Ids rather than bare strings so a tally survives an option being relabelled. */
  options: { id: string; label: string }[];
  /**
   * Keyed by option id, written only by the `tallyPoll` task.
   *
   * The votes themselves live in the `votes` subcollection, one document per
   * voter. An earlier design held them in a `Record<uid, number>` map on this
   * document: 1,000 voters against Firestore's ~1 write/sec/document limit
   * drained in 16 minutes 40 seconds, so under 10% of votes had landed when the
   * organizer read the result off the screen. One document per voter makes the
   * limit per-voter and irrelevant.
   */
  tallies: Record<string, number>;
  totalVotes: number;
  talliesUpdatedAt?: Timestamp;
  open: boolean;
  /**
   * Keep the published result up to date without anybody pressing a button.
   *
   * Off, the numbers attendees see move only when an organizer publishes the
   * count, which is the safe default for a poll whose result is meant to land
   * as a reveal. On, the room view recounts and republishes while it is open,
   * so the phones in the room follow the screen at the front of it.
   */
  liveResults?: boolean;
  /**
   * More than one answer may be ticked (T569). Absent or false is a
   * single-answer poll, and `firestore.rules` then refuses a ballot naming more
   * than one option. The percentages of a multi-answer poll are shares of the
   * people who voted, so they can add up to more than 100.
   */
  multiSelect?: boolean;
  createdAt: Timestamp;
}

/** `sessions/{sessionId}/polls/{pollId}/votes/{uid}` — one writer per document. */
export interface PollVoteDoc {
  uid: string;
  optionIds: string[];
  createdAt: Timestamp;
}

/** `announcements/{id}` — organizer broadcast. */
export interface AnnouncementDoc extends BaseDoc {
  title: string;
  body: string;
  authorId: string;
  /** Also delivered over FCM, as a topic broadcast rather than per-device writes. */
  push: boolean;
  /**
   * A sponsor message (T523): an announcement posted on a sponsor's behalf
   * from the sponsor area. The in-app banner shows the sponsor's logo and
   * opens the sponsor. Absent on an ordinary announcement.
   */
  sponsorId?: string;
}

/**
 * Who an announcement goes to (T569). `everyone` is every app account, the
 * only audience there was before. The others are worked out on the dashboard
 * from the attendee list at the moment of sending, never stored as a list.
 *
 * - `tickets`: holders of any of these ticket type names (`RegistrationDoc.ticketType`).
 * - `categories`: people with any of these attendee category ids.
 * - `segment`: one of the built-in segments on Attendees › Segments, by key
 *   (`app:none`, `dir:listed`, `co:group`, ...). See `announcement-audience.ts`.
 */
export type AnnouncementAudience =
  | { kind: "everyone" }
  | { kind: "tickets"; ticketTypes: string[] }
  | { kind: "categories"; categoryIds: string[] }
  | { kind: "segment"; segment: string };

/**
 * Whova's three email choices, in its order: email everyone in the audience,
 * email only the people who have not opened the app, or do not email.
 */
export type AnnouncementEmailMode = "none" | "all" | "no-app";

/**
 * `announcementQueue/{id}`: an announcement before and after it goes out
 * (T569). Drafts, scheduled sends and the record of what was sent to whom.
 *
 * Server-only: no `match` block in `firestore.rules`, so no phone can read a
 * draft or learn who a targeted announcement was for. What attendees read is
 * written when it is sent: `announcements/{id}` (same id) for `everyone`, and
 * `users/{uid}/notifications/ann_{id}` for a smaller audience.
 */
export interface AnnouncementQueueDoc {
  eventId: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  /** What the dashboard showed for the audience when it was saved, for the tables. */
  audienceLabel: string;
  push: boolean;
  email: AnnouncementEmailMode;
  status: "draft" | "scheduled" | "sending" | "sent" | "failed";
  /** When a scheduled announcement is due. Absent on a draft. */
  sendAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  createdBy: string;
  updatedBy: string;
  /** Who pressed Send or Schedule. */
  sentBy?: string;
  /** Taken by the sender (the button or the timer) before delivery starts. */
  claimedAt?: Timestamp;
  /** Delivery attempts, so a send that keeps failing stops being retried. */
  attempts?: number;
  sentAt?: Timestamp;
  /** Steps already done, so a retried send repeats none of them. */
  delivered?: { inApp?: boolean; push?: boolean; email?: boolean };
  /** App accounts it reached in the app, and addresses it was emailed to. */
  recipients?: { app: number; email: number };
  /** The background email send (`sendJobs/{id}`), when there is one. */
  emailCampaignId?: string;
  pushNote?: string;
  /** Why nothing was emailed when email was asked for (no provider configured). */
  emailNote?: string;
  error?: string;
}

/** `users/{uid}/notifications/{id}` — per-attendee inbox. Written by functions. */
export interface NotificationDoc {
  type: "message" | "announcement" | "session-reminder" | "agenda-change";
  title: string;
  body?: string;
  href?: string;
  read: boolean;
  createdAt: Timestamp;
}

/**
 * `users/{uid}/fcmTokens/{token}`: the original shape, never written. The
 * device tokens live in `users/{uid}/pushTokens/{deviceId}` since T562
 * (`DevicePushTokenDoc` in push.ts).
 */
export interface PushTokenDoc {
  token: string;
  platform: "ios" | "android" | "web";
  /** Human-readable device name, so a user can revoke the right one. */
  deviceName?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// Sponsors
// ---------------------------------------------------------------------------

/** `sponsors/{id}` */
export interface SponsorDoc extends BaseDoc {
  name: string;
  tier: SponsorTier;
  logoURL?: string;
  description?: string;
  website?: string;
  boothLocation?: string;
  offers?: string[];
  downloads?: { label: string; url: string }[];

  /**
   * The person the organizer actually deals with.
   *
   * Whova's Sponsor Manager renders a "Main Contact" caption on every row and
   * its Message Sponsors screen mails exactly this address. Both were missing
   * here, which meant a sponsor record described a *logo* rather than a
   * relationship — and chasing a missing logo is the single commonest reason to
   * contact a sponsor at all.
   *
   * Optional because the sponsor list is imported from the sales spreadsheet and
   * arrives incomplete. `resolveAudience` counts anyone without an address as
   * excluded and the screen says so, rather than quietly mailing fewer people
   * than it claims.
   */
  contactName?: string;
  contactEmail?: string;

  // ── T523: one list for sponsors and exhibitors ───────────────────────────
  //
  // Every field below is optional, and absent means exactly what the app and
  // the website did before T523, so no existing document needs a write to stay
  // readable. `sponsorListing()` in `sponsors-core.ts` is the one reader that
  // turns these into "shown or not" and "Exhibitor tag or not"; nothing else
  // should test the raw fields.

  /**
   * Has a booth or stand in the hall, so the app puts an "Exhibitor" tag next
   * to the tier. Absent on documents written before T523: the reader then
   * falls back to "has a `boothLocation`", which is what those documents
   * meant. `false` is a real answer (a booth number kept for the record of a
   * stand that was given up) and wins over the fallback.
   */
  exhibitor?: boolean;
  /**
   * Taken off the app and the website without being archived, for a sponsor
   * whose page is not ready. Absent means shown.
   *
   * ⚠️ A display filter, not a secret. `sponsors/{id}` is readable by every
   * registered attendee and rules filter documents, not fields, so a hidden
   * sponsor's name is still on the wire. Anything that must not be seen lives
   * in `sponsorContacts/{id}` or `sponsorInvites/{id}`, which no client reads.
   */
  hidden?: boolean;
  /**
   * Archived on the sponsor area: off every surface, kept for its leads, its
   * audit trail and its logo files (there is still no delete, see
   * `sponsor-manager/actions.ts`). Epoch-free `Timestamp`; absent means live.
   */
  archivedAt?: Timestamp;
  /** Extra links beside `website`: LinkedIn, a careers page, a demo. */
  links?: { label: string; url: string }[];
}

/**
 * `sponsorContacts/{sponsorId}` — the people at a sponsor (T523). Server-only.
 *
 * No `firestore.rules` match block, and it must not get one: it holds names
 * and email addresses of a company's staff, and `sponsors/{id}` is readable by
 * every attendee. Written by the dashboard's sponsor area and by the approval
 * of an onboarding form; read by the dashboard only.
 */
export interface SponsorContactsDoc {
  eventId: string;
  sponsorId: string;
  /** Booth and event staff, in the order the sponsor gave them. */
  staff: { name: string; email: string; role?: string }[];
  /**
   * T563: `staff` addresses, lower-cased and sorted, so "which stands does
   * this address work?" is one `array-contains` query. Written beside `staff`
   * on every save; absent on documents saved before T563.
   */
  staffEmails?: string[];
  /** What the sponsor asked for on the onboarding form: power, a table, a screen. */
  boothNeeds?: string;
  /** The talk title a sponsor with a session gave on the form. A session is made by hand. */
  sessionTitle?: string;
  updatedAt: Timestamp;
  updatedBy?: string;
}

/** Where a sponsor is in onboarding. `none` is never stored: it is "no invite yet". */
export type SponsorOnboardingStatus = "invited" | "submitted" | "approved" | "revoked";

/**
 * What a sponsor typed on the onboarding form at `/sponsor-onboarding/{token}`
 * on www. Nothing here is shown anywhere until a sponsor manager approves it.
 */
export interface SponsorDraft {
  name: string;
  description?: string;
  website?: string;
  links?: { label: string; url: string }[];
  /** A download-token URL under `sponsorInvites/{inviteId}/`, never public before approval. */
  logoURL?: string;
  /** Wants a booth or stand. */
  wantsBooth?: boolean;
  boothNeeds?: string;
  staff?: { name: string; email: string; role?: string }[];
  sessionTitle?: string;
}

/**
 * `sponsorInvites/{inviteId}` — one onboarding link and the draft behind it
 * (T523). Server-only, no rules match block.
 *
 * The link is `/sponsor-onboarding/{token}` on www, where the token is
 * `sponsor-token.ts`: an HMAC over `{ t: 'spn', iid, iat }`, the same scheme as
 * the exhibitor lead desk. Whose draft a request edits comes out of the
 * verified token only, never out of the form, so a link can edit its own
 * invite and nothing else.
 *
 * ── The lifecycle ───────────────────────────────────────────────────────────
 *
 * `invited` (link made) → `submitted` (the sponsor pressed Submit; still
 * editable until approved) → `approved` (a sponsor manager copied the draft to
 * `sponsors/{sponsorId}` and `sponsorContacts/{sponsorId}`; the link becomes
 * read-only). `revoked` closes the link at any point before approval. Only an
 * approval writes anything an attendee can see.
 */
export interface SponsorInviteDoc {
  eventId: string;
  /** The sponsor this onboards: an existing `sponsors/{id}`, or the id an approval will create. */
  sponsorId: string;
  /** What the sponsor manager typed when inviting, shown as the form's starting name. */
  companyName: string;
  /** Set by the sponsor manager. A sponsor cannot pick their own tier. */
  tier: SponsorTier;
  status: SponsorOnboardingStatus;
  draft: SponsorDraft;
  /** Epoch ms. The link stops opening after this, whatever the token's own age. */
  expiresAt: number;
  /** Epoch ms. A token minted before this is refused (Copy link again revokes older links). */
  linksValidFrom?: number;
  invitedAt: Timestamp;
  invitedBy: string;
  /** Who the link was emailed to, when somebody pressed "Email it". */
  emailedTo?: string;
  emailedAt?: Timestamp;
  submittedAt?: Timestamp;
  approvedAt?: Timestamp;
  approvedBy?: string;
  updatedAt: Timestamp;
}

/** `sponsors/{sponsorId}/leads/{uid}` — attendee requested info. */
export interface SponsorLeadDoc {
  uid: string;
  name: string;
  email: string;
  message?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// On-site operations
//
// Modelled now, built later (WP Phase 3). These carry no data and no UI, but
// their *paths* encode the idempotency the on-site flows depend on, and that is
// the part which is expensive to retrofit.
// ---------------------------------------------------------------------------

/** `checkInLists/{id}` — the door, or a session door, or a workshop. */
export interface CheckInListDoc extends BaseDoc {
  name: string;
  kind: "event" | "session" | "meal" | "workshop";
  sessionId?: string;
  opensAt?: Timestamp;
  closesAt?: Timestamp;
}

/**
 * `checkInLists/{listId}/checkIns/{registrationId}` — deliberately keyed by
 * registration, so a second scan at a different station is a `create` that fails
 * with `already-exists`. That failure *is* the duplicate check; there is no
 * read-then-write race to lose.
 */
export interface CheckInDoc {
  registrationId: string;
  checkedInAt: Timestamp;
  stationId: string;
  operatorUid?: string;
  /**
   * How an unattended kiosk found the person (T535): their badge QR, or a name
   * search confirmed with their email address. Absent at a staffed desk.
   */
  kiosk?: "scan" | "search";
  /**
   * On the Main Door list only: the Day list whose check-in also wrote this
   * one. An undo on that Day list removes it; nothing else does.
   */
  mirroredFrom?: string;
}

/**
 * `scanEvents/{deviceId}_{clientScanId}` — the raw append-only scan log.
 *
 * The composite id makes an offline queue safe to replay: a station that loses
 * the network keeps scanning locally and re-sends everything on reconnect, and
 * the duplicates land on the same ids.
 */
export interface ScanEventDoc {
  eventId: string;
  deviceId: string;
  clientScanId: string;
  qrSecret: string;
  listId: string;
  scannedAt: Timestamp;
  syncedAt?: Timestamp;
  result: "ok" | "duplicate" | "unknown" | "cancelled";
}

/** `checkInStations/{id}` */
export interface CheckInStationDoc extends BaseDoc {
  label: string;
  deviceId: string;
  lastSeenAt?: Timestamp;
  /**
   * `kiosk` for an unattended kiosk (T535), whose id is `kiosk_{kioskStationId}`.
   * Absent on a staffed scanner.
   */
  kind?: "desk" | "kiosk";
}

/** The two badge layouts a browser prints (T535). */
export type BadgeSize = "4x3" | "a6";

/**
 * `kioskStations/{id}` (T535). Written only by the dashboard's server actions.
 *
 * The PIN is stored as a salted scrypt hash and never leaves the server. The
 * wrong-PIN count lives here rather than in the browser, so reloading the
 * kiosk does not reset it.
 */
export interface KioskStationDoc {
  eventId: string;
  /** What the station is called on the check-in screens, e.g. "Kiosk 1". */
  name: string;
  /** The check-in list it counts into. */
  listId: string;
  badge: { enabled: boolean; size: BadgeSize };
  pinHash: string;
  pinSalt: string;
  pinFailures: number;
  pinLockedUntil?: Timestamp | Date | null;
  /** The organizer whose session the kiosk runs on. */
  startedBy: string;
  startedAt: Timestamp | Date;
  /** Set when somebody exits with the PIN. */
  endedAt?: Timestamp | Date | null;
  /**
   * The organizer's session while the kiosk runs, AES-GCM sealed under the
   * server secret and a key held only in the kiosk's cookie (T538). Removed by
   * the PIN exit. Never sent to any client, the kiosk included.
   */
  heldSession?: string | null;
  updatedAt: Timestamp | Date;
}

/** `badgeTemplates/{id}` — the renderer's input. No visual designer is planned. */
export interface BadgeTemplateDoc extends BaseDoc {
  name: string;
  widthMm: number;
  heightMm: number;
  /** Raw ZPL with `{{field}}` placeholders, sent to the printer over TCP:9100. */
  zplTemplate: string;
  fields: string[];
}

/** `badgePrintJobs/{id}` */
export interface BadgePrintJobDoc {
  eventId: string;
  registrationId: string;
  templateId: string;
  stationId: string;
  status: "queued" | "printed" | "failed" | "reprint";
  requestedAt: Timestamp;
  printedAt?: Timestamp;
  error?: string;
}

// ---------------------------------------------------------------------------
// Commerce — ours now. Ticketing came in-house in August 2026.
//
// This block used to be headed "modelled, not built — ticketing stays external
// for 2027", and every shape below was sized for *mirroring* someone else's
// records. It is now the authoring model: the website sells against
// `ticketTypes`, Stripe Checkout and Stripe Invoicing both write `orders`, and
// the organizer dashboard reads and refunds them. Two consequences follow, and
// both are load-bearing.
//
// **Money is integer minor units, everywhere, with no exceptions.** Not one
// field below is a float. `119900` is unambiguous; `1199.00` is a rounding bug
// waiting for its first currency conversion.
//
// **Fields added in the in-house move are optional.** Orders written by the
// external-mirror era are still in Firestore and have none of them, so a
// required field here would be a type that lies about documents that exist.
// Readers default (`refundedCents ?? 0`); they do not assume.
// ---------------------------------------------------------------------------

/** Whova sells three parallel catalogues. Only `attendee` is wired today. */
export type TicketAudience = "attendee" | "exhibitor" | "sponsor";

/**
 * `ticketTypes/{id}` — the catalogue the website renders and Checkout charges.
 *
 * The document id **is** the tier slug (`all-access`, `main-conference`), not a
 * generated id. That is deliberate: the id travels in a URL (`/tickets?tier=…`),
 * in Checkout metadata and in `OrderLine.ticketTypeId`, and a human-readable
 * one makes a Stripe dashboard row legible a year later. It also makes the
 * seeder idempotent for free — re-seeding rewrites the same four documents.
 */
export interface TicketTypeDoc extends BaseDoc {
  name: string;
  /**
   * Minor units. Never a float — this is money.
   *
   * The flat price, and the whole price for a ticket with no `pricePhases`.
   * With phases it is only a fallback for display; the current phase's price is
   * what checkout charges (`priceNow` in `price-phases.ts`).
   */
  priceCents: number;
  /**
   * The price ladder, in order: Super Early Bird, Early Bird, Standard,
   * Extended. Each phase starts on a day in `salesTimeZone` and runs until the
   * next one, so the price moves on its own on 1 December. Absent on exhibitor
   * and sponsor packages, which sell at `priceCents`.
   */
  pricePhases?: PricePhase[];
  /** A short label over the ticket on the tickets page, such as "Best value". */
  badge?: string;
  currency: string;
  includesVideoLibrary: boolean;
  includesWorkshops: boolean;

  /** One line under the price on the tickets page. */
  tagline: string;
  /** Flat bullet list, used wherever `groups` is absent. */
  includes: string[];
  /** The same contents grouped as the live site's two headline panels group them. */
  groups?: { heading: string; items?: string[] }[];
  inPerson: boolean;
  /** Rendered with more emphasis on the tickets page. */
  featured?: boolean;
  /**
   * Hidden tiers stay purchasable by direct link but do not render in the
   * catalogue — which is how a comp tier or a late speaker rate works without
   * a separate code path.
   */
  visible: boolean;
  sortOrder: number;
  audience: TicketAudience;

  /**
   * Capacity. `quantityTotal` absent means unlimited, which is the honest
   * default — a conference that has not decided its cap should not have this
   * file inventing one.
   */
  quantityTotal?: number;
  /**
   * Incremented on fulfilment, never decremented on refund.
   *
   * ⚠️ This is a **sold counter, not an inventory lock.** Firestore gives no
   * way to reserve a seat across the Checkout redirect, so two buyers can pass
   * the capacity check and both pay. At KGC's volumes the correct response to
   * that is a refund and an apology, not a distributed lock; if a tier ever
   * genuinely sells out, close it in the dashboard rather than trusting this
   * number to do it.
   */
  quantitySold: number;

  /**
   * The sales window, as instants. These are what the website evaluates.
   *
   * ⚠️ Derived, exactly as `SessionDoc.startsAt` is. The authoring truth is
   * `salesOpenAtLocal` / `salesCloseAtLocal` below, and the derivation happens
   * server-side in `salesTimeZone`. An early-bird deadline typed as 23:59 and
   * parsed with a bare `new Date()` closes at 19:59 Eastern on a UTC host —
   * four hours of sales gone, with nothing on any screen saying so.
   */
  salesOpenAt?: Timestamp;
  salesCloseAt?: Timestamp;
  /** `YYYY-MM-DDTHH:mm` wall clock in `salesTimeZone`. What was typed. */
  salesOpenAtLocal?: string;
  salesCloseAtLocal?: string;
  /**
   * Absent on tiers written before the window carried a zone. Read it as
   * `TIME_ZONE` — that is what the machine that wrote them was set to, and it
   * is the only zone this event has ever sold in.
   */
  salesTimeZone?: string;

  /**
   * Stripe's tax code. `txcd_20030000` ("General – Services") is what Stripe's
   * own ticketing guide specifies for admission. Stored per tier rather than
   * hard-coded at the call site because a workshop and a video-library add-on
   * are not necessarily the same product for tax purposes.
   */
  taxCode: string;

  /**
   * Set on an add-on: the id of the tier it is sold with, never alone.
   *
   * The continuing-education add-on is sold on top of Main Conference. The
   * website refuses to sell this document by itself, so a direct link to it
   * cannot buy it without the conference. An extra (`kind: 'extra'`,
   * Workshops) is the exception: it keeps this field for the record and is
   * sold on its own.
   */
  addOnFor?: string;
  /**
   * `extra` marks a ticket sold on its own that is added to the holder's
   * existing badge rather than issuing a new one: Workshops since 2026-10-06.
   * Since 2026-10-07 it needs no other ticket: somebody holding none gets a
   * badge of its own, and a conference ticket bought later joins that badge.
   * Its `addOnFor` is kept for the record and no longer read for an extra.
   * Holders of a ticket that `includesWorkshops` (All Access) are refused it.
   * An extra never counts toward the group rate and never gets it. Absent
   * means an ordinary admission ticket.
   */
  kind?: "admission" | "extra";
  /**
   * Set on a bundle: the ids whose prices it adds up, base tier first.
   *
   * "Main Conference + Workshops" is what a buyer who ticks the add-on actually
   * purchases. It is an ordinary hidden tier, so entitlements, seat counts,
   * refunds and the badge name all work as for any other ticket. Its price is
   * the sum of these documents' `priceCents`, worked out when it is read, so
   * raising Main Conference raises the bundle with it. Its own `priceCents` is
   * ignored by the website.
   */
  bundleOf?: string[];
  /**
   * The Stripe Product this tier sells as, once a discount code has been
   * limited to it.
   *
   * Created by the dashboard's Discount Codes screen the first time a code is
   * restricted to this tier. Checkout then sells the tier as this product
   * rather than a throwaway one per session, which is what lets Stripe apply a
   * "Main Conference only" code to the Main Conference line and nothing else.
   */
  stripeProductId?: string;

  /**
   * How many attendee registrations **one unit** of this package entitles the
   * buyer to hand out — a sponsor's complimentary passes. Absent means none.
   *
   * ── Why this is a number and not a bullet in `includes` ────────────────────
   *
   * `includes` is marketing copy. A sponsor tier that reads "includes 4 full
   * conference passes" promised four passes and minted none of them, and the
   * obvious repair — parse the digit out of the sentence — breaks the first
   * time somebody writes "four", or "4 passes (2 in person)", or renames the
   * bullet. It is the same mistake as deriving workshop access from the prose
   * instead of from `includesWorkshops`, and it fails in the same direction:
   * silently, in favour of the buyer, months after the sale.
   *
   * The passes themselves are *not* counted here. Issuance is one
   * `compPasses/{orderId}__seat-{n}` document per pass, and what remains is
   * that count subtracted from this one — never a field decremented in place,
   * because a decremented counter that loses a write hands out a free ticket
   * twice.
   */
  complimentaryPasses?: number;
}

/**
 * `compPasses/{orderId}__seat-{n}` — one complimentary pass, once it is named.
 *
 * ── The seat is the key, and that is the whole allocation ───────────────────
 *
 * A sponsorship that includes four passes is four addressable seats:
 * `{orderId}__seat-1` … `__seat-4`. Redeeming one is a transaction that reads
 * every seat and `create`s the lowest free one, so two organizers clicking at
 * the same moment do not both get the last pass — one write wins and the other
 * finds no seat left and is refused. This is the shape `booths` uses, for the
 * reason it uses it: an oversold allocation is not a rounding error, it is a
 * second person standing at the door with a ticket that should not exist.
 *
 * Deliberately **not** a counter. `ExhibitorDoc.passesAllocated` /
 * `passesUsed` is the other pattern, and it cannot refuse anything: two writes
 * that both read `passesUsed: 3` both store `4`.
 *
 * ── What a pass *is* ────────────────────────────────────────────────────────
 *
 * An ordinary registration, minted by the one `ensureRegistration` in
 * `@kgc/scripts/src/lib/fulfilment.ts` — the same function a paid seat goes
 * through, with the same `qrSecret` and the same `claimCode`. There is no
 * second registration product and there must not be one (`CFA-PLAN.md` §1.3):
 * a comped seat is the existing path at zero, and a parallel path to a badge is
 * a badge that scans differently at the door.
 *
 * Server-only. No `firestore.rules` match block, and it must not get one — the
 * document carries a named attendee's address, and a `list` of this collection
 * is every sponsor's guest list in one query.
 */
export interface CompPassDoc {
  eventId: string;
  /** The purchase this pass came out of. `orders/{orderId}`. */
  orderId: string;
  /** 1-based, and the tail of the document id. Never reused after a release. */
  seat: number;
  /** The tier that granted it, so a renamed package does not orphan the record. */
  ticketTypeId: string;
  ticketTypeName: string;
  name: string;
  /** Lower-cased. The registration is keyed off it, so it is the identity here. */
  email: string;
  /**
   * Absent only in the window between claiming the seat and minting the
   * registration — the seat is claimed first, because minting first would hand
   * out the ticket before the allocation had agreed to it.
   */
  registrationId?: string;
  issuedAt: Timestamp;
  /** The organizer who named this attendee. */
  issuedBy: string;
}

/**
 * One line on an order. A quantity of seats at one price, from one tier.
 *
 * `attendeeEmail` is per line rather than per order because a company buying
 * four seats names four different people, and each of those becomes its own
 * registration keyed on its own address.
 */
export interface OrderLine {
  ticketTypeId: string;
  /** Denormalised: the tier may be renamed or deleted after the sale. */
  ticketTypeName: string;
  quantity: number;
  /** What the seat was charged before tax and any promotion code: the group rate already off. */
  unitPriceCents: number;
  /** The catalogue price, when the group rate took something off it. */
  listPriceCents?: number;
  /** What the group rate took off this seat (5+ in-person tickets, 10%). */
  groupDiscountCents?: number;
  attendeeName?: string;
  attendeeEmail?: string;
}

/**
 * `orders/{id}` — one purchase, however it was paid.
 *
 * The id is a hash of the Stripe object that caused it (Checkout Session, or
 * invoice-plus-seat-index), so a webhook replay rewrites one document instead
 * of creating a second. See `orderIdFor()` in `apps/web/src/lib/registrations.ts`.
 */
/** One purchase confirmation's progress. See `OrderDoc.confirmations`. */
export interface OrderConfirmation {
  /**
   * `pending` while a run is sending it, `sent` only once the provider took it,
   * `failed` after a failed attempt (claimable again), and `skipped` when no
   * email provider is configured.
   */
  state: 'pending' | 'sent' | 'failed' | 'skipped';
  /** Epoch milliseconds of the last change, so a stale `pending` can be reclaimed. */
  at: number;
  /** Sends attempted so far. */
  attempts: number;
}

export interface OrderDoc extends BaseDoc {
  externalId: string;
  provider: "cvent" | "stripe" | "tito" | "manual";
  /**
   * How the money was taken. `demo` is the no-Stripe-account fallback and is
   * the reason this field exists at all: a demo order must be impossible to
   * mistake for a real one in an export, and `status: 'pending'` alone does not
   * say *why* it is pending.
   */
  channel?: "checkout" | "invoice" | "manual" | "demo";
  email: string;
  buyerName?: string;
  /** Set when finance, not the attendee, is the counterparty. */
  companyName?: string;
  /**
   * `partially_refunded` is separate from `refunded` because they mean
   * different things at the door: a partial refund (one seat of four) leaves a
   * valid ticket, a full one does not.
   */
  status: "paid" | "refunded" | "partially_refunded" | "pending" | "cancelled";

  items?: OrderLine[];
  subtotalCents?: number;
  taxCents?: number;
  discountCents?: number;
  totalCents: number;
  /** Cumulative. Absent on legacy documents; read as `?? 0`. */
  refundedCents?: number;
  currency: string;

  purchasedAt: Timestamp;
  refundedAt?: Timestamp;
  /** The group rate's total across the order's seats, in minor units. Absent when it did not apply. */
  groupDiscountCents?: number;
  /** When a chargeback cancelled the order. Tells a disputed sale from an abandoned checkout. */
  disputedAt?: Timestamp;
  /**
   * Registrations this order paid for that were erased on the dashboard. They
   * leave `registrationIds`, and their seat is in `releasedSeats` (T135B, TK-502).
   */
  erasedRegistrationIds?: string[];
  /**
   * When this order's seats were counted in `quantitySold`. Written in the same
   * transaction as the counts, so the dashboard's mark-paid and Stripe's
   * `invoice.paid` count an invoice once between them (T139, N2).
   */
  seatsCountedAt?: Timestamp;

  stripeCustomerId?: string;
  stripePaymentIntentId?: string;
  stripeChargeId?: string;
  stripeInvoiceId?: string;
  /** The page finance pays on. Kept so the dashboard can re-send a link. */
  hostedInvoiceUrl?: string;
  invoicePdfUrl?: string;
  /** Printed on the invoice; the commonest reason finance rejects one. */
  poNumber?: string;
  dueAt?: Timestamp;

  /** Stripe's code, if the buyer used one. The coupon table lives in Stripe. */
  promotionCode?: string;

  /**
   * The tracked link this purchase came through, if any.
   *
   * Carried from `/r/{code}` into Checkout metadata and back out in the
   * webhook, because there is no other way across the Stripe redirect — the
   * buyer leaves our origin entirely, which is what keeps this project in PCI
   * SAQ A. Absent on every purchase that arrived directly, which is most of
   * them, and absent is *not* zero: it means unattributed, not organic.
   */
  campaignCode?: string;

  /** Every registration this order paid for, so refunds know what to withdraw. */
  registrationIds?: string[];
  /**
   * The registrations in `registrationIds` that this order only added an
   * extra to (Workshops on a Main Conference badge another order issued). A
   * refund of this order takes the extra off those badges and leaves them
   * valid, and this order never keeps one of them alive when the order that
   * issued it is refunded.
   */
  extraRegistrationIds?: string[];

  /**
   * Each registration's purchase confirmation, keyed by registration id.
   *
   * A card purchase is fulfilled by both the return redirect and the webhook,
   * and either may be replayed or run at the same moment; this is what makes it
   * one email per seat rather than one per delivery, and what tells the webhook
   * an email has not gone out yet. See `fulfil-order.ts`.
   *
   * An invoice's seats are keyed the same way. The refund receipt is keyed
   * `refund:{refundedCents}` and the withdrawn-ticket mail `withdrawn:{rid}`,
   * so a redelivered `charge.refunded` sends neither again.
   */
  confirmations?: Record<string, OrderConfirmation>;

  /**
   * The first shape of `confirmations`: ids whose email was claimed. Written
   * only by a build that never reached production; read as `sent` for safety.
   */
  confirmationsSent?: string[];

  /**
   * Seats an organizer gave back by cancelling an attendee without refunding
   * the order, as `registrationId → ticketTypeId`.
   *
   * A map keyed by registration rather than a count, so cancelling twice is one
   * entry and reinstating deletes exactly that entry. `soldByTier` and
   * `decideRefund` both subtract it: the first so that reconciling stock from
   * orders agrees with `quantitySold`, the second so a later refund of this
   * order does not hand the same seat back a second time.
   */
  releasedSeats?: Record<string, string>;

  /**
   * An organizer accepting a purchase order as payment, out of band.
   *
   * This is the deliberate escape hatch for "the PO is good enough" — and it is
   * an *organizer's* recorded decision, with a name attached, rather than the
   * code quietly treating unpaid as paid. Nothing else in the money path may
   * promote an invoice to `paid`.
   */
  markedPaidBy?: string;
  markedPaidAt?: Timestamp;

  /**
   * Merch bought on this order, picked up at the conference (T380). Priced on
   * the server at checkout and carried to the webhook in session metadata.
   * Already inside `totalCents`; never a seat, never in `items`.
   */
  merch?: import("./merch.js").MerchLine[];
  /** The sum of `merch`, before tax. */
  merchCents?: number;
  /**
   * `merch` on an order that bought merch only, from `/tickets/merch`. It has
   * no seats and never creates or cancels a registration.
   */
  kind?: "merch";
  /** On a merch-only order: the ticket holder it was bought against. */
  holderRegistrationId?: string;
}

/**
 * `emailLog/{id}` — every transactional email attempted, sent or not.
 *
 * Exists because the commonest support question a conference gets is "I never
 * got my confirmation", and the only useful answers are "we sent it at 14:02,
 * check spam" or "we tried and the provider rejected it". Without a log the
 * answer is a shrug.
 *
 * Failures are recorded, not thrown. A send that fails must never fail the
 * webhook that triggered it — a non-2xx makes Stripe retry the event for ever
 * and eventually disable the endpoint, taking fulfilment down with it.
 */
/**
 * A Stripe event about money that is not a ticket, which the webhook ignored.
 *
 * The KGC Stripe account is shared: sponsorships, Payment Links, invoices
 * raised by hand in the Stripe dashboard and anything else the account takes
 * all reach the ticketing webhook. Ticketing acts only on what its own code
 * created (T142), and records the rest here: informational, never an alarm,
 * and kept out of `auditLog` so a sponsorship payment does not push real
 * warnings off Tools › Report. Enough is kept to spot a ticket bought the
 * wrong way. Keyed `{eventType}_{stripeObjectId}`, so a redelivery rewrites
 * its own row.
 */
export interface StripeIgnoredDoc {
  eventId: string;
  /** The Stripe event type, e.g. `checkout.session.completed`. */
  eventType: string;
  /** What it was, in a word: `payment`, `invoice`, `refund` or `dispute`. */
  kind: "payment" | "invoice" | "refund" | "dispute";
  /** The Stripe object the event is about (session, invoice, charge or dispute id). */
  stripeId: string;
  amountCents: number;
  currency: string;
  email?: string;
  name?: string;
  /** Stripe's own description, Payment Link id or invoice number, when there is one. */
  description?: string;
  at: Timestamp;
}

/** Where a change request has got to (T428). Only `built` and `live` send an email. */
export type ChangeRequestStatus = "new" | "building" | "built" | "live" | "declined";

/**
 * `changeRequests/{id}`: one change somebody asked for on the public form at
 * `/request` on the dashboard host (T428). Written and read by the dashboard's
 * Admin SDK only.
 */
export interface ChangeRequestDoc {
  email: string;
  description: string;
  /** A page on the site the change is about, as typed. Always http or https. */
  pageUrl?: string;
  /** Storage object paths, `change-requests/{id}/shot-1.png`. Never public URLs. */
  screenshots: string[];
  status: ChangeRequestStatus;
  /** An organizer's own note. Never shown to the sender. */
  notes?: string;
  /**
   * When each status email was claimed. Set in the same transaction that moves
   * the status, before the send, so a second move to `built` (or a double
   * press) never mails the sender again.
   */
  emailed?: { built?: Timestamp; live?: Timestamp };
  /** A keyed hash of the sender's IP, to spot one sender behind many emails. Never the IP. */
  ipHash?: string;
  /** Who last changed the status or note, by dashboard email. */
  updatedBy?: string;
  /**
   * True when an owner took it off the public list on `/request` (T433).
   * Missing means shown: the list is opt-out, so spam text can be hidden.
   */
  hiddenFromPublic?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface EmailLogDoc {
  eventId: string;
  to: string;
  template:
    | "purchase-confirmation"
    | "extra-added"
    /** Merch bought on its own from `/tickets/merch` (T380). */
    | "merch-confirmation"
    /** "Find my ticket" on the merch page: the holder's own merch link (T582). */
    | "merch-link"
    | "invoice-raised"
    | "refund-confirmation"
    /**
     * The other half of a refund, when the ticket had been transferred: the
     * receipt goes to whoever paid, and this goes to whoever was holding the
     * badge that just stopped scanning. Two readers, two rows, because "was the
     * new holder ever told?" is a question the buyer's row cannot answer.
     */
    | "ticket-cancelled"
    /**
     * The six-digit sign-in code from `requestOtp`. The only row in this log
     * that records the delivery of a **credential**, which is why nothing about
     * it — not the subject, not `reason`, not `error` — may ever carry the code
     * itself: `emailLog` is readable by anyone who can read the collection, and
     * a sign-in code sitting in a diagnostic record is the same hole as one
     * sitting in a console log.
     *
     * It is also the only row whose *absence* breaks a user-facing flow rather
     * than a courtesy. A skipped receipt is an annoyance; a skipped sign-in
     * code is an attendee who cannot get in.
     */
    | "sign-in-code"
    /**
     * One recipient of an organizer's bulk message. Written once **per person**,
     * not once per campaign — "did Ada get it?" is the question this log exists
     * to answer, and a single row saying "sent to 45 speakers" cannot.
     */
    | "bulk-message"
    /**
     * The acknowledgement an author gets when they submit an abstract, carrying
     * the capability link back to their own submission.
     *
     * It is transactional and it is **not** governed by the suppression list:
     * somebody who unsubscribed from the newsletter has still just submitted a
     * paper, and withholding the link to their own work would be honouring an
     * opt-out they did not give. `sendBulkMessage` is the one sender that
     * consults `contacts`; these two deliberately do not.
     */
    | "submission-receipt"
    /**
     * Accepted, or rejected. One template rather than two, because they are the
     * same mail with a different first sentence and splitting them is how the
     * rejection quietly loses the paragraph explaining what happens next.
     */
    | "submission-decision"
    /** A reviewer's invitation, carrying the link to their review page. */
    | "reviewer-invitation"
    /** A dashboard team member's link to choose their passphrase. */
    | "team-invitation"
    /**
     * One person's link to sign one consent form, at one version.
     *
     * Written once per recipient, like `bulk-message` and for the same reason:
     * the question asked afterwards is "was Ada ever sent this?", and a single
     * row saying "sent to 137 people" cannot answer it. The version is in the
     * subject, because a second request after the wording moved is a different
     * mail about a different document.
     */
    | "consent-request"
    /**
     * One speaker's link to fill in their own profile, and every reminder.
     *
     * Written once per recipient, like `consent-request`, because the question
     * afterwards is "was Ada ever asked?" and a row saying "sent to 137
     * speakers" cannot answer it. Transactional and not governed by the
     * suppression list: a speaker who unsubscribed from the newsletter still
     * has to be asked for the bio their own talk is published with.
     */
    | "speaker-profile-request"
    /**
     * One exhibitor's link to the lead desk their booth staff scan badges on,
     * and every re-send.
     *
     * Written once per recipient, like `speaker-profile-request`, because the
     * question afterwards is "does that stand have a working link?" and a row
     * counting a batch cannot answer it. Transactional: an exhibitor who
     * unsubscribed from the newsletter has still paid for the booth this link
     * is the tooling for.
     */
    | "exhibitor-lead-link"
    /** A sponsor's onboarding form link (T523), only when a sponsor manager presses "Email it". */
    | "sponsor-onboarding-link"
    /** A person's My Contacts from the app, attached as CSV and/or vCard, to their own address (T563). */
    | "contacts-export"
    /** A stand's leads from the app, attached as CSV, to the staff member who asked (T563). */
    | "leads-export"
    /** T567. One holder's link to their certificates, from the dashboard's Email certificates. */
    | "certificate-link"
    /** The blog editor's six-digit sign-in code. Never carries the code itself. */
    | "blog-sign-in-code"
    /** The organizer dashboard's sign-in or confirmation code. Never carries the code. */
    | "dashboard-sign-in-code"
    /** A ticket holder signing in on a website session page to watch. Never carries the code. */
    | "ticket-sign-in-code"
    /** An editor asking someone to write for the blog. */
    | "blog-invitation"
    /** A writer submitted a post: one row per editor told. */
    | "blog-review-request"
    /** An editor published a post or sent it back: the row for its writer. */
    | "blog-review-decision"
    /** T567: the person who handed a ticket on, told it no longer admits them. */
    | "ticket-transferred"
    /** T567: somebody joined the waitlist for a sold-out ticket. */
    | "waitlist-joined"
    /** T567: a seat was offered to somebody on the waitlist, with a time-limited link. */
    | "waitlist-offer"
    /**
     * The KGC 2027 call for papers (T249), Min's emails by her own numbers:
     * E1 on submission, E2 on acceptance, E3 the nudge five days later, the two
     * E4 versions after the close, E6 the mid-point note, the notice to the
     * onboarding inbox on every acceptance, and the Thursday reminder to the
     * reviewer. One template name each, so "did they get E3?" is one query.
     */
    | "cfp-received"
    | "cfp-accepted"
    | "cfp-nudge"
    | "cfp-decision-accepted"
    | "cfp-decision-declined"
    | "cfp-still-open"
    | "cfp-accept-notice"
    | "cfp-weekly-reminder"
    /**
     * One message an organizer wrote to a submission's author from the
     * weekly review or the submission page (T378). Also kept, with its body,
     * in `submissions/{id}/contactMessages`.
     */
    | "cfp-contact"
    /**
     * The reminder to finish a draft, sent from the call's dashboard screen on
     * one of its "Nudge incomplete submitters at" dates (T599). Once per
     * submission per reminder date; a copy is kept in `contactMessages`.
     */
    | "cfp-draft-reminder"
    /**
     * The one reminder to somebody who reached the payment page and left
     * without paying (T363). Carries an unsubscribe link, unlike the receipts.
     */
    | "checkout-reminder"
    /**
     * The two emails to whoever sent a change request (T428): one when an
     * organizer marks it built, one when it is marked live. Each is sent once
     * per request, on the first move to that status.
     */
    | "change-request-built"
    | "change-request-live";
  subject: string;
  /**
   * The From header the mail went out with, e.g.
   * `Knowledge Graph Conference <contact@knowledgegraph.tech>` (T305). Written
   * on every row since T305, skips included, so "which address did that come
   * from?" has an answer in the log itself. Older rows have none; the Email Log
   * shows "Not recorded" for them rather than guessing, because the address
   * changed on 2026-10-19 and not every sender was redeployed at the same time.
   */
  from?: string;
  status: "sent" | "failed" | "skipped";
  /** Resend's message id, for correlating with their dashboard. */
  providerId?: string;
  /** Present only on `failed`. The provider's message, not a stack trace. */
  error?: string;
  /** Why a send was skipped — usually "no RESEND_API_KEY configured". */
  reason?: string;
  /** How many requests one send took, when it needed more than one (429, 5xx, timeout). */
  attempts?: number;
  /**
   * Set by the Resend webhook (`/api/resend/webhook`) when the provider later
   * reports this message bounced or was marked as spam. `status` stays `sent`:
   * the provider did accept it, and this says what happened next.
   */
  bouncedAt?: Timestamp;
  complainedAt?: Timestamp;
  orderId?: string;
  registrationId?: string;
  /** Groups every row of one bulk send, so a campaign can be counted. */
  campaignId?: string;
  /** The submission a call-for-papers email is about. */
  submissionId?: string;
  /** Who pressed send. Absent on automated transactional mail. */
  actor?: string;
  /**
   * True when `emailBodies/{this row's id}` holds the message as it was built
   * (T274). Rows written before the Email Log existed have no body; the
   * dashboard re-creates a preview for those where the data still exists.
   */
  hasBody?: boolean;
  at: Timestamp;
}

/**
 * `emailBodies/{emailLogId}` — the message one `emailLog` row recorded, as the
 * recipient's mail client got it (T274, the dashboard's Email Log).
 *
 * Its own collection rather than fields on the row, so the log list stays a
 * light query: a ticket confirmation is around 15 KB of HTML and the list reads
 * hundreds of rows at a time. Same id as the row, so the preview is one `get`.
 *
 * Written by `send()` in `@kgc/scripts` with the Admin SDK; no client path and
 * no rules match block, so default-deny covers it. Only owners can open the
 * screen that reads it.
 *
 * ⚠️ Sign-in codes are masked before this is written, never after: the code is
 * replaced in the subject, the HTML and the text. Capability links (a ticket's
 * `/order/…`, a speaker's `/speaker/…`) are kept, because the preview should be
 * the mail that went and only organizers can read it.
 */
export interface EmailBodyDoc {
  eventId: string;
  from: string;
  replyTo: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers sent, e.g. `List-Unsubscribe`. */
  headers?: Record<string, string>;
  template: EmailLogDoc["template"];
  /** Set when the HTML was too large to keep and only the text was stored. */
  htmlDropped?: boolean;
  /** True when a sign-in code was found and masked. */
  masked?: boolean;
  at: Timestamp;
  /**
   * When this may be deleted. A Firestore TTL policy on this field does the
   * deleting once it is switched on; until then nothing is removed.
   */
  expireAt: Timestamp;
}

/**
 * `settings/checkoutReminder` — the automatic reminder to people who left the
 * payment page (T363), edited on Tickets › Ticket Setup › 1.6 Abandoned
 * Registration. Off until an owner switches it on.
 */
export interface CheckoutReminderSettings {
  enabled: boolean;
  /**
   * When it was last switched on. Only checkouts that closed after this are
   * reminded, so switching it on never mails a backlog of old abandonments.
   */
  enabledAt?: Timestamp;
  enabledBy?: string;
  /** How long after the checkout closed the reminder goes. */
  delayHours: number;
  subject: string;
  /** Plain text. Blank lines are paragraphs; `{first name}` is filled in. */
  body: string;
  replyTo: string;
  /** Extra addresses never reminded (staff, testers). Matched without any `+tag`. */
  skipList: string[];
  updatedAt?: Timestamp;
  updatedBy?: string;
}

/**
 * `checkoutReminders/{personKey}` — one per person (the key is
 * `hubspotPersonKey` of the address), not per checkout, so one person who
 * left three carts gets one mail.
 *
 * Written only by the dashboard with the Admin SDK; no rules match block.
 * `sending` is claimed in a transaction before the send, which is what stops
 * two runs mailing the same person.
 */
export interface CheckoutReminderDoc {
  eventId: string;
  email: string;
  /** The not-completed order the latest decision was about. */
  orderId: string;
  /** When that checkout closed. A later checkout can be reminded 30 days after `sentAt`. */
  closedAt: Timestamp;
  status: "sending" | "sent" | "failed" | "skipped";
  /** Why not sent, for `skipped`; the provider's message, for `failed`. */
  reason?: string;
  /** Send attempts for this order. A failed send is tried at most three times in all. */
  attempts: number;
  claimedAt?: Timestamp;
  sentAt?: Timestamp;
  updatedAt: Timestamp;
}

/**
 * `sendLocks/{campaignId}` — a bulk send that is running right now.
 *
 * Written and deleted by the dashboard with the Admin SDK; no client path.
 * `heldAt` is what makes it safe to abandon: a send is killed at 26 seconds, so
 * a lock older than that is nobody's and may be taken over. Without the field
 * one crashed send would block that campaign for ever.
 */
export interface SendLockDoc {
  campaignId: string;
  /** The organizer who took it, so the next press can be told who is sending. */
  actor: string;
  heldAt: Timestamp;
}

/**
 * `sendJobs/{campaignId}` — one bulk send run in the background (T265).
 *
 * Email Campaign and Message Speakers / Sponsors / Exhibitors used to send
 * inside the browser's request. A list of 2,000 outlasted Apache's five-minute
 * timeout, the organizer saw an error and pressed again, and the whole list was
 * mailed twice. Now the press starts this job and returns; the screen polls it.
 *
 * Written by the dashboard with the Admin SDK; no client path. The id is the
 * campaign id, which is derived from the audience and the message, so pressing
 * Send again with the same message finds this job and resumes it. Who has been
 * reached is read from `emailLog` (`status: 'sent'` only), never from these
 * counters, which are progress for the screen.
 */
export interface SendJobDoc {
  eventId: string;
  campaignId: string;
  kind: "campaign" | "message" | "announcement";
  /** The contact list, or `speakers` / `sponsors` / `exhibitors`: which screen shows it. */
  audience: string;
  /** "Contact list KGC 2026 attendees", "Speakers (all)": for the progress line. */
  label: string;
  subject: string;
  actor: string;
  status: "running" | "done" | "stopped";
  /** Distinct addresses in the audience, after folding case. */
  total: number;
  /** Already sent before this run started, from `emailLog`. */
  alreadySent: number;
  /** Sent and failed in this run so far. */
  sent: number;
  failed: number;
  /** Fixed for the life of the campaign, so a resumed send builds identical mail. */
  issuedAt: number;
  startedAt: Timestamp;
  /** Bumped while the runner is alive. A running job with an old heartbeat was interrupted. */
  heartbeatAt: Timestamp;
  finishedAt?: Timestamp;
  /** Why it stopped, when it did not finish. */
  error?: string;
}

/**
 * `users/{uid}/entitlements/{id}` — what a ticket actually unlocks.
 *
 * Separate from the order so that a comp, a speaker grant and a purchase all
 * express the same thing, and so the video library can be gated without the app
 * knowing anything about money.
 */
export interface EntitlementDoc {
  eventId: string;
  kind: "video-library" | "workshop" | "session" | "meal";
  refId?: string;
  source: "order" | "comp" | "speaker" | "staff";
  grantedAt: Timestamp;
  expiresAt?: Timestamp;
}

// ---------------------------------------------------------------------------
// Auth — server-only. Written and read by requestOtp/verifyOtp (functions/SPEC.md
// #9-#10) with the Admin SDK; no client ever reads or writes these, and
// firestore.rules has no match block for either collection, so the default-closed
// posture denies every client path without needing an explicit `false` rule.
// ---------------------------------------------------------------------------

/**
 * `otpCodes/{id}` — id is a hash of the normalised email, computed the same
 * way by both functions so a request and its matching verify land on the
 * same document.
 */
export interface OtpCodeDoc {
  eventId: string;
  email: string;
  code: string;
  expiresAt: Timestamp;
  attempts: number;
  createdAt: Timestamp;
}

/** `rateLimits/{id}` — same id scheme as `otpCodes`, a fixed window per email. */
export interface RateLimitDoc {
  eventId: string;
  email: string;
  count: number;
  windowStart: Timestamp;
  updatedAt: Timestamp;
  /**
   * When a TTL policy may reap this document.
   *
   * Not decoration: without it the collection grows by one document per distinct
   * email address, forever, and the address space is the attacker's to choose.
   * The IP-keyed counters carry the same field under their own type in
   * `functions/src/lib/rate-limit.ts`.
   */
  expiresAt: Timestamp;
}

// ---------------------------------------------------------------------------
// Settings, and the entities the remaining organizer screens need
//
// Added August 2026 while building out the dashboard. Everything here is
// authored by organizers through the console and read by the app or the public
// website — none of it is imported from anywhere.
// ---------------------------------------------------------------------------

/**
 * `settings/{key}` — a namespaced bag of organizer preferences.
 *
 * ── Why one collection and not a field on each feature ──────────────────────
 *
 * A third of Whova's remaining screens are settings forms: branding, post-event
 * access, code access, the emergency card. Each holds a handful of values that
 * only an organizer writes. Modelling each as its own collection would be a
 * dozen collections with one document in them; modelling them as fields on
 * `EVENT` would make every read of the event fetch all of it.
 *
 * So: one collection, keyed by a stable string, each holding a flat `values`
 * map.
 *
 * ── What changed, and why the shape is now typed ────────────────────────────
 *
 * This type used to say `values: Record<string, string | number | boolean |
 * null>` and argue that describing every key would produce a union edited on
 * every screen and therefore always slightly wrong. That was right while the
 * authoring screen was also the only reader. It stopped being right when the
 * website and the app were declared readers: a bag whose keys are known only to
 * the screen that wrote them is a bag no other install can read without
 * guessing, and guessing is what "the Branding Center saves and nothing
 * changes" actually was.
 *
 * The keys, shapes, defaults and — importantly — the register of which install
 * reads which field now live in `settings.ts` in this package, next to
 * `COLLECTIONS` and `EVENT_ID` and for the same reason.
 *
 * ⚠️ `values` is `Partial` because a cleared field is **deleted**, not stored as
 * `null`. Readers must apply `SETTINGS_DEFAULTS`, which is what
 * `readSettings()` does for them.
 */
export interface SettingsDoc<K extends SettingsKey = SettingsKey> extends BaseDoc {
  /** Matches the document id. Duplicated so a query result is self-describing. */
  key: K;
  values: Partial<SettingsValues[K]>;
  /** Who last changed it, for the same reason the audit log exists. */
  updatedBy?: string;
}

/**
 * `exhibitors/{id}` — a booth in the exhibition hall.
 *
 * Distinct from `SponsorDoc` even though the two overlap, because Whova treats
 * them as separate products with separate ticket catalogues and separate
 * messaging, and because they genuinely differ: a sponsor buys visibility, an
 * exhibitor buys floor space. An exhibitor has a booth number, staff passes and
 * a lead-scanning entitlement; a sponsor has a tier and a logo placement.
 */
export interface ExhibitorDoc extends BaseDoc {
  name: string;
  boothNumber?: string;
  logoURL?: string;
  description?: string;
  website?: string;
  contactName?: string;
  contactEmail?: string;
  /** How many staff passes the package includes. */
  passesAllocated?: number;
  passesUsed?: number;
  status: "confirmed" | "provisional" | "cancelled";
  /** Set while cancelled: what Reinstate puts back (T262). */
  statusBeforeCancel?: "confirmed" | "provisional";

  /**
   * Lead capture: the state of the capability link this exhibitor's booth staff
   * open to scan badges. `exhibitor-token.ts` holds no state, so all three of
   * these live here.
   *
   * `leadLinksValidFrom` is epoch milliseconds and is the revocation: the token
   * carries `iat`, and refusing every link minted before an instant is one
   * comparison the store makes per request. It stops one exhibitor's links and
   * nobody else's, which rotating the signing secret could not do. The speaker
   * portal does the same thing with `SpeakerProfileEditDoc.linksValidFrom`.
   *
   * ⚠️ Plain numbers and a `Timestamp`, not a nested map. Under `merge: true` a
   * map merges key by key, so a partial write would keep a stale half — see
   * AGENTS.md gotcha 9 and the nested case found live in `submissions.ts`.
   */
  leadLinksValidFrom?: number;
  /**
   * Epoch milliseconds: when a link was last handed to this stand.
   *
   * ⚠️ Separate from `leadLinkSentAt` because they answer different questions
   * and the screen needs both. *Issued* means an organizer pressed Send, a
   * fresh token was minted, and this stand is meant to have a working link —
   * true whether or not the mail left. *Sent* means the mail provider accepted
   * it. Collapsing the two is what let the dashboard show "stopped" beside a
   * link that opened: revocation is `iat < leadLinksValidFrom`, so whether a
   * stand is locked out depends on when a link was last **minted**, and the
   * only stamp the screen had moved when a mail left instead.
   */
  leadLinkIssuedAt?: number;
  leadLinkSentAt?: Timestamp;
  /** The address the last link went to, so the screen can say where it went. */
  leadLinkSentTo?: string;
}

/**
 * `exhibitors/{exhibitorId}/leads/{registrationId}` — one attendee who agreed
 * to be contacted by one exhibitor.
 *
 * ── Keyed by registration, for the reason `checkIns` is ─────────────────────
 *
 * A booth scans the same badge twice — the attendee came back, or the phone
 * fired twice at one badge held up. The id makes that land on the same
 * document, so a second scan is a repeat rather than a duplicate row, and the
 * page can say "you already have them, scanned at 11:04" instead of quietly
 * counting them twice in an export somebody is billed against.
 *
 * ── Why it is under the exhibitor and not under the attendee ────────────────
 *
 * The containment *is* the access rule. An exhibitor's link opens exactly
 * `exhibitors/{their id}/leads`, so there is no query that could return
 * somebody they did not scan, and no filter to get wrong. A top-level `leads`
 * collection filtered by exhibitor id would be one missing `where` away from
 * handing one company the whole floor's contacts.
 *
 * ── What is copied in, and what is not ──────────────────────────────────────
 *
 * Name, company, job title and email, copied at scan time — the four things
 * the consent sentence names and nothing else. Not the uid, not `qrSecret`, not
 * the ticket type, not the check-in history. Copied rather than joined because
 * a lead is a record of a conversation on a particular day: an attendee who
 * later changes employer has not retrospectively met this booth on behalf of
 * the new one, and an attendee who deletes their account has still been
 * lawfully given this exhibitor their card.
 *
 * Server-written, from the website's Admin SDK, through the capability link.
 * There is no `firestore.rules` block for it and there must not be one: no
 * client anywhere in this project may read or write a lead.
 */
export interface ExhibitorLeadDoc {
  eventId: string;
  exhibitorId: string;
  /** Matches the document id. Duplicated so an export row is self-describing. */
  registrationId: string;
  name: string;
  email: string;
  company?: string;
  title?: string;
  /** What the booth typed about the conversation. Capped at 500 characters. */
  note?: string;
  scannedAt: Timestamp;
  /**
   * The agreement, recorded with the record it authorises.
   *
   * `wording` is the exact sentence the attendee was shown, stored for the same
   * reason `ConsentFormDoc` stores its body: "they consented" is worth nothing
   * without what they consented to, and a sentence that lives only in a
   * component is a sentence a tidy-up can silently rewrite under every lead
   * already taken. Built by `leadConsentWording()`.
   */
  consent: {
    grantedAt: Timestamp;
    wording: string;
    /**
     * How the agreement was obtained. One value today — the attendee tapped
     * agree on the booth's screen straight after the scan — and it is stored
     * rather than assumed so that a second channel later cannot be mistaken for
     * this one after the fact.
     */
    source: "badge-scan";
  };
}

/**
 * `exhibitorListings/{exhibitorId}` — the exhibitor hall as an attendee sees it.
 *
 * ── Why this is a projection and not a filtered read of `exhibitors/{id}` ────
 *
 * Firestore rules decide whether a whole document may be read; they cannot
 * withhold a field. `ExhibitorDoc` above carries four things that must not
 * reach a thousand phones:
 *
 *   · `contactName` / `contactEmail` — the named individual who booked the
 *     booth. A readable exhibitor list is then a harvestable address list, which
 *     is the same threat `badge.ts` refuses to put in a QR code.
 *   · `passesAllocated` / `passesUsed` — the size of the package each exhibitor
 *     bought, and how much of it they have burned. Commercial terms.
 *   · `status` — `provisional` is a space promised in a sales conversation that
 *     nobody has paid for. Publishing the pipeline is not the app's business.
 *
 * So the app reads this instead, exactly as it reads `directory/{uid}` rather
 * than `users/{uid}`. The document id is the exhibitor id, so a listing and its
 * source cannot drift apart.
 *
 * ── Absent rather than filtered ─────────────────────────────────────────────
 *
 * A cancelled or provisional exhibitor has **no listing document at all**,
 * mirroring what opting out of the directory does. Nothing about them leaves
 * the server, which is a stronger guarantee than any client-side filter — and
 * it is why this type carries no `status` field to filter on.
 *
 * ⚠️ Nothing in this repo writes these documents on the live project yet except
 * `seed-demo.ts`. The production writer is a trigger on `exhibitors/{id}`,
 * shaped like `mirrorDirectory`; until it exists the hall is as fresh as the
 * last seed. The app renders what is here and claims nothing more.
 */
export interface ExhibitorListingDoc extends BaseDoc {
  /** Matches the document id and the `exhibitors/{id}` this was projected from. */
  exhibitorId: string;
  name: string;
  /**
   * Denormalised from the exhibitor record, which denormalises it from
   * `booths`. The number is all the app needs; the floor plan itself stays
   * server-only, because a booth document carries an order id, a ticket type
   * and a `held`-but-unpaid state.
   */
  boothNumber?: string;
  logoURL?: string;
  description?: string;
  website?: string;
}

/**
 * `gatherings/{id}` — a table, a room or a slot that people are placed into.
 *
 * ── Why round tables and meeting slots are one document ────────────────────
 *
 * A round table is a topic, a host, a cap and a time. A bookable meeting slot
 * is a room, an owner, a cap of two and a time. They differ in what they are
 * called and in nothing else, and Whova ships them as separate products only
 * because it grew them separately. Two collections here would mean two capacity
 * checks, two clash checks and two screens that drift.
 *
 * `kind` separates them for display and for nothing else.
 *
 * ── This is an organizer's plan, not an attendee-facing feature ────────────
 *
 * ⚠️ Nothing in the mobile app reads this. An attendee cannot see a table, join
 * one, or request a meeting — those need an app surface that does not exist.
 * What this *is* is the artefact an organizer actually produces: the table
 * cards that get printed, the room grid that goes on the wall, the list the
 * front desk works from. That is genuinely useful without an app, and claiming
 * more than that would be the defect class `AGENTS.md` records fourteen
 * instances of.
 *
 * `attendees` is therefore a list of names typed or picked by an organizer, not
 * a set of uids that signed up. Names rather than uids because half the people
 * at a sponsor meeting are not attendees at all.
 */
export interface GatheringDoc extends BaseDoc {
  kind: "round-table" | "meeting-slot";
  /** The topic, or what the meeting is about. */
  title: string;
  /** Whoever runs the table, or holds the booking. Free text — often not a user. */
  host?: string;
  /** `rooms/{id}`, when it is in a room the programme knows about. */
  roomId?: string;
  roomName?: string;
  /** Day key and local wall time, matching `SessionDoc` so the two can be compared. */
  day?: string;
  startsAtLocal?: string;
  endsAtLocal?: string;
  /**
   * Seats. Enforced when people are added — this is the one cap in the product
   * that a person, not a race, could exceed, so refusing is cheap and correct.
   */
  capacity: number;
  /** Placed by an organizer. Names, not uids — see the docblock. */
  attendees: string[];
  notes?: string;
  status: "planned" | "confirmed" | "cancelled";
}

/**
 * `users/{uid}/gatherings/{gatheringId}` — one attendee's own seat.
 *
 * ── Why a projection rather than letting a phone read `gatherings` ──────────
 *
 * The paragraph above says nothing in the app reads `gatherings`, and the
 * reason is not that nobody wanted it: an attendee genuinely needs to know
 * which table they were placed at. It is that the plan document cannot be
 * handed over. It carries `attendees` — every other name at that table, half of
 * them people with no ticket and no account — and `notes`, which is where the
 * reason somebody was seated away from somebody else gets written, and
 * `status: 'planned'`, a table that has been sketched and not agreed. Rules
 * filter documents and not fields, so there is no version of "read your own
 * seat" that does not also read the eleven names beside it. This is the same
 * answer `directory` gives for `users` and `exhibitorListings` gives for
 * `exhibitors`.
 *
 * ── ⚠️ Nothing writes this, and the reason is a real modelling gap ─────────
 *
 * `GatheringDoc.attendees` is a list of **names typed by an organizer**, not
 * uids — deliberately, because half the people at a sponsor meeting are not
 * attendees. That leaves a mirror with no join key. Matching a typed name
 * against `UserDoc.name` would seat the wrong Chen at the wrong table, and a
 * confidently wrong seat is worse than no seat: somebody walks to a room where
 * they are not expected while the person who was placed there is told nothing.
 *
 * So the writer is a follow-up and it needs the plan to carry a uid first —
 * an organizer picking an attendee from the directory rather than typing a
 * name, with free text kept for the guests who have no account. Until then the
 * app's reader returns nothing and the screen renders nothing, which is absence
 * rather than a claim.
 *
 * Written server-side when it exists, like every other projection here.
 */
export interface GatheringPlacementDoc {
  eventId: string;
  /** `gatherings/{id}` this came from, so the plan and the seat stay joinable. */
  gatheringId: string;
  kind: GatheringDoc["kind"];
  title: string;
  host?: string;
  roomName?: string;
  day?: string;
  startsAtLocal?: string;
  endsAtLocal?: string;
  /**
   * The name the organizer actually typed into the plan. Carried so the
   * attendee can tell "that is me, spelled the way the table card spells it"
   * from "somebody with my name" — the placement is a mirror of a hand-typed
   * list, and printing the source string is what makes a mismatch visible
   * rather than mysterious.
   */
  seatName?: string;
  /**
   * Mirrored rather than filtered on the way out. A cancelled table is the one
   * status an attendee most needs, and dropping the document would tell them
   * only that their seat had stopped existing.
   */
  status: GatheringDoc["status"];
}

/**
 * `contacts/{id}` — somebody an organizer wants to email who is not an attendee.
 *
 * ── Why this is not `users` or `registrations` ──────────────────────────────
 *
 * A contact has not bought anything and may never sign in. Last year's
 * delegates, a partner association's list, everyone who filled in the "notify
 * me" form: these are prospects, and folding them into `registrations` would
 * put people who hold no ticket into the collection that decides who gets
 * through the door. It would also make "how many attendees do we have?"
 * unanswerable.
 *
 * The id is `contact_` + sha256 of the lower-cased address, the same derivation
 * `registrations` uses. Importing the same CSV twice therefore converges on one
 * document per person rather than doubling the list, and re-importing an
 * updated file is the normal way to correct a name.
 *
 * ── `unsubscribedAt` is the field that keeps the sending domain alive ───────
 *
 * ⚠️ A conference that mails people who asked it to stop gets its domain
 * blocked, and the damage lands on the transactional mail — the receipts and
 * claim codes — not on the newsletter. So this is checked before every bulk
 * send, and an unsubscribed contact is excluded rather than merely hidden.
 * Nothing anywhere may clear it except an explicit re-subscribe.
 */
export interface ContactDoc extends BaseDoc {
  email: string;
  name?: string;
  company?: string;
  /** Where the address came from. Free text, because provenance always is. */
  source?: string;
  /**
   * Named lists this contact belongs to. An array rather than one list id
   * because the same person is legitimately on "KGC 2026 attendees" and
   * "workshop waitlist", and duplicating them to express that is how a person
   * receives the same email twice.
   */
  lists: string[];
  /** Set once, never cleared except by a deliberate re-subscribe. */
  unsubscribedAt?: Timestamp;
  /**
   * A hard bounce. Kept separate from an unsubscribe because they mean
   * different things: one is a person's decision, the other is a dead mailbox,
   * and only the first is permanent from the recipient's side.
   *
   * Written by the Resend webhook (`/api/resend/webhook` on www) when a send
   * bounces, so a dead address is suppressed from the next campaign.
   */
  bouncedAt?: Timestamp;
  /**
   * The reader marked a mail from us as spam. Suppressed like an unsubscribe,
   * because mailing a complainer again is what costs a domain its reputation.
   * Written by the Resend webhook.
   */
  complainedAt?: Timestamp;
  /** True once this address appears in `registrations` — computed at import. */
  converted?: boolean;
}

/**
 * `ContactDoc.source` on a contact the checkout reminder made (T363), only so
 * its unsubscribe link has a record to land on. These people never asked for
 * marketing, so while `lists` is empty no campaign audience includes them
 * (T364); an organizer who adds one to a list has decided otherwise.
 */
export const REMINDER_CONTACT_SOURCE = "Checkout not completed (reminder)";

/**
 * The checkout reminder mails a person at most once in this many days (T363).
 * Shared because the rule and the email's footer both state it, and the
 * footer must say what the rule does (T366).
 */
export const CHECKOUT_REMINDER_INTERVAL_DAYS = 30;

/**
 * `campaignLinks/{code}` — one tracked link.
 *
 * A short code that redirects to a page on the marketing site, counting the
 * click on the way through. Whova splits this across three screens — Campaign
 * Link Tracking, Referral Contest, Social Sharing — and they are one mechanism
 * with three reasons for existing, so they are one document with an `owner`.
 *
 * ── The code is the id ──────────────────────────────────────────────────────
 *
 * `campaignLinks/spring-mail` rather than a generated id, so the public URL is
 * `/r/spring-mail` — readable in an email, and idempotent to re-create.
 *
 * ── Counting happens without a Cloud Function ───────────────────────────────
 *
 * The redirect route runs on the server with the Admin SDK, so it increments
 * the counter itself. That matters: the project is on the Spark plan and this
 * would otherwise be one more thing waiting on Blaze.
 *
 * `clicks` is raw hits, not unique visitors. Deduplicating would mean storing
 * something per visitor, which is a tracking cookie with a retention question
 * attached — and for deciding whether an email worked, the raw number compared
 * against other links is enough.
 */
export interface CampaignLinkDoc extends BaseDoc {
  /** The short code. Matches the document id. */
  code: string;
  /** Path on the marketing site, always relative — never an absolute URL. */
  destination: string;
  /** What this link is for, in an organizer's words. */
  label: string;
  /**
   * Who gets credit. A speaker's name for a referral contest, a partner's for
   * co-marketing, absent for a plain campaign link. This is the only thing
   * separating Campaign Link Tracking from Referral Contest.
   */
  owner?: string;
  /** Which surface it was made for: "email", "linkedin", "partner". */
  channel?: string;
  clicks: number;
  lastClickedAt?: Timestamp;
  /** Set to stop counting without deleting the history. A dead link 404s. */
  active: boolean;
}

/**
 * `booths/{id}` — one sellable space on the exhibition floor.
 *
 * Whova prices an exhibitor package *per booth size* and then allocates a
 * specific space afterwards, and those really are two decisions: the catalogue
 * is priced months before the venue confirms a floor plan. So a `ticketTypes`
 * entry sells "a 3m × 2m booth" and this document is the particular one an
 * exhibitor ends up standing in.
 *
 * ── Why the assignment lives here and not on the exhibitor ──────────────────
 *
 * A booth has exactly one occupant and an exhibitor may hold several (a premium
 * booth plus an overflow table is normal). Storing `boothNumber` on the
 * exhibitor — which `ExhibitorDoc` also does, for display — cannot express the
 * second case and cannot answer "which spaces are still free?" without reading
 * every exhibitor. Occupancy is a property of the space.
 *
 * `ExhibitorDoc.boothNumber` stays as a denormalised label for the app's
 * exhibitor list, written when an assignment is made. Nothing is ever decided
 * from it.
 *
 * ── The number is the id ────────────────────────────────────────────────────
 *
 * `booths/A12` rather than a generated id. Booth numbers are printed on floor
 * plans, spoken over radios and written on packing crates, so an opaque id
 * would need translating at every one of those moments. It also makes seeding
 * idempotent and makes a double-assignment a failed `create` rather than a
 * race.
 */
export interface BoothDoc extends BaseDoc {
  /** As printed on the floor plan: "A12". Matches the document id. */
  number: string;
  /** Free text, matching the package that sells it: "3m × 2m". */
  size: string;
  /** Which aisle or zone, for grouping a long list into something walkable. */
  zone?: string;
  /**
   * The package this space is sold as. Optional because a venue floor plan
   * arrives before the catalogue is finalised, and a booth with no package yet
   * is a real state rather than an error.
   */
  ticketTypeId?: string;
  /**
   * Occupancy. All three are absent on a free booth, and all three are written
   * together — a booth with an exhibitor but no order is how an allocation made
   * by hand becomes indistinguishable from one made by a purchase.
   */
  exhibitorId?: string;
  exhibitorName?: string;
  orderId?: string;
  assignedAt?: Timestamp;
  assignedBy?: string;
  /**
   * `held` is neither free nor sold: a space promised in a sales conversation
   * that has not been paid for. Without it an organizer either double-sells the
   * booth or marks it occupied and loses track of the fact that no money has
   * arrived.
   */
  status: "available" | "held" | "assigned" | "blocked";
  /** Why a booth is blocked — a pillar, a fire exit, the AV desk. */
  note?: string;
}

/**
 * `tasks/{id}` — the organizing team's own checklist.
 *
 * Whova calls this Projects & Checklists. It is the one feature in the console
 * that is not about attendees at all — it is about the six people running the
 * event remembering to book the AV company.
 *
 * `assignee` is a free-text name rather than a uid on purpose: half the people
 * on a conference checklist are volunteers and suppliers who will never hold an
 * account, and requiring one would mean the tasks that matter most cannot be
 * assigned to anybody.
 */
export interface TaskDoc extends BaseDoc {
  title: string;
  notes?: string;
  /** Groups tasks into Whova's project buckets. */
  project: string;
  assignee?: string;
  dueOn?: string;
  status: "todo" | "doing" | "done" | "blocked";
  /** Lower sorts first within a project. */
  order: number;
  completedAt?: Timestamp;
  completedBy?: string;
}

/**
 * `surveys/{id}` — session feedback and post-event surveys.
 *
 * One shape for both, because they differ only in what they are attached to:
 * a survey with a `sessionId` is session feedback, one without is an event
 * survey. Whova has them as separate screens and they share this document.
 */
export interface SurveyDoc extends BaseDoc {
  title: string;
  description?: string;
  /** Present for session feedback, absent for an event-wide survey. */
  sessionId?: string;
  questions: {
    id: string;
    prompt: string;
    kind: "rating" | "single" | "multi" | "text";
    /** Absent for `rating` and `text`. */
    options?: string[];
    required: boolean;
  }[];
  status: PublishStatus;
  opensAt?: Timestamp;
  closesAt?: Timestamp;
  /** Maintained by a trigger; unbuilt on Spark, so it may lag. */
  responseCount: number;
}

/** `surveys/{surveyId}/responses/{uid}` — one per respondent, keyed by uid. */
export interface SurveyResponseDoc {
  uid: string;
  /** Question id → answer. A rating is a number; multi is a joined string. */
  answers: Record<string, string | number>;
  submittedAt: Timestamp;
}

/**
 * `documents/{id}` — a file or link offered to attendees.
 *
 * ⚠️ `url` is a link, not an upload. Storage rules exist but no upload UI does,
 * so today an organizer pastes a URL to something hosted elsewhere. That is a
 * real limitation and the screen says so rather than implying a file picker
 * that is not there.
 */
export interface DocumentDoc extends BaseDoc {
  title: string;
  description?: string;
  url: string;
  kind: "pdf" | "slides" | "video" | "link";
  /** Restricts visibility to holders of a ticket type, by name. Empty = all. */
  visibleToTicketTypes: string[];
  sessionId?: string;
  status: PublishStatus;
  order: number;
}


// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

/**
 * Who a consent form is put to.
 *
 * Three audiences rather than one form for everybody, because the three
 * documents genuinely differ. An attendee agrees to appear in photographs of
 * the room. A speaker agrees to their talk being recorded and published, which
 * is a licence rather than a permission and is the one with money attached. A
 * volunteer agrees to a liability waiver.
 *
 * ⚠️ `volunteer` is modelled and **cannot currently be collected**: there is no
 * `volunteers` collection and no volunteer role anywhere in this project, so
 * there is no list of people to put the form to. The value exists so that
 * publishing a volunteer waiver does not require a schema change on the day
 * somebody builds the roster, and the volunteer screen says plainly that the
 * roster is what is missing.
 */
export type ConsentAudience = "attendee" | "speaker" | "volunteer";

/**
 * `consentForms/{id}` — a release, as published.
 *
 * ── Why the version is a field and not a guess ─────────────────────────────
 *
 * "Jane consented" is worth nothing without the wording Jane saw. A consent
 * store whose text can change after the fact records only that somebody once
 * pressed a button, which is why `version` and `bodyHash` are on both halves of
 * this pair: the form carries what is being asked *now*, and every response
 * carries what was asked *then*. Republishing changed wording increments
 * `version` and leaves every signature already given pointing at the version it
 * was actually given to — those people are then unsigned against the new one,
 * which is the correct and uncomfortable answer rather than a convenient one.
 *
 * `bodyHash` is sha256 of the exact body text. It is belt-and-braces beside the
 * version number and it is not redundant: the version is an organizer-visible
 * label that a bug or a hand-edit in the Firebase console could reuse, and the
 * hash is derived from the bytes. If the two ever disagree about what version 3
 * said, the hash is the one that was computed from the text somebody read.
 *
 * ── Server-authored, client-readable ───────────────────────────────────────
 *
 * Written only by the dashboard with the Admin SDK. `firestore.rules` gives
 * clients `get` on a published form and nothing else — an attendee has to be
 * able to read the wording in order to agree to it, and a draft is wording an
 * organizer is still arguing about.
 */
export interface ConsentFormDoc extends BaseDoc {
  title: string;
  /**
   * The agreement itself, as plain text. Blank lines separate paragraphs.
   *
   * Not HTML and not a Storage reference. HTML from a textarea into a page that
   * renders it is an injection into a page people are asked to trust, and the
   * Storage bucket for this project has never been created (`OWNER-ACTIONS.md`
   * §1) — a consent flow that depends on an upload path nobody can use is a
   * consent flow that collects nothing. Plain text is legible, hashable, and
   * diffable between versions.
   */
  body: string;
  /** 1 on first publication, then +1 on every change to `title` or `body`. */
  version: number;
  /** Lower-case hex sha256 of `body`, computed at publication. */
  bodyHash: string;
  audience: ConsentAudience;
  /**
   * Whether the conference expects everybody in the audience to sign.
   *
   * Advisory, deliberately: nothing in this project *blocks* on an unsigned
   * form — a ticket still scans, a session still runs. It sets what the
   * register counts as outstanding, and marking a release "required" while the
   * check-in desk ignores it would be the reassuring-microcopy failure
   * AGENTS.md names as this codebase's recurring defect.
   */
  required: boolean;
  status: PublishStatus;
  /** Set the first time it reaches `published`; never moved by a re-publish. */
  publishedAt?: Timestamp;
  /** Allowlisted organizer address, as `auditLog.actor` records it. */
  updatedBy?: string;
}

/**
 * `consentForms/{formId}/responses/{responseId}` — one signature.
 *
 * The id is `consentResponseId(signatory, formVersion)`; read its docblock in
 * `collections.ts` before changing anything here, because the append-only
 * guarantee is carried by the id, not by this shape.
 *
 * ── Nothing on this document may ever be updated ───────────────────────────
 *
 * `update` and `delete` are closed to every client in `firestore.rules`,
 * organizers included, and the dashboard has no write path either. A consent
 * record that can be edited afterwards is a consent record that proves nothing;
 * a withdrawal is therefore **not** an edit to this document and is not built —
 * see the note on the attendee screen, which says so rather than implying a
 * revocation flow that does not exist.
 */
export interface ConsentResponseDoc {
  formId: string;
  /** The version signed. Pinned to the form's current version by the rules. */
  formVersion: number;
  /** The hash of the text as it stood when signed. */
  bodyHash: string;
  audience: ConsentAudience;
  /**
   * The signatory in the vocabulary the id was built from: a Firebase uid for
   * somebody signing in the app, `spk_{speakerId}` for a speaker signing
   * through a capability link. Kept as a field as well as in the id because a
   * document that has to be parsed out of its own path to be understood is the
   * mistake `threadIdFor` made.
   */
  signatory: string;
  /** Present only when the signatory is a signed-in account. */
  uid?: string;
  /**
   * The address the link was sent to, or the account's own. The join key
   * everything else in this project uses — `registrations` to `users`,
   * `speakers` to both — so a register can say who has signed without a
   * membership table.
   */
  email: string;
  /**
   * The typed name. This *is* the signature, in the sense a scrawl on paper is:
   * evidence of a deliberate act by somebody who was shown the wording, not a
   * cryptographic proof of identity. Nothing here pretends otherwise.
   */
  signedName: string;
  /** Always true. A refusal is a form that was never submitted, not a `false`. */
  agreed: boolean;
  signedAt: Timestamp;
  /**
   * `app` — a signed-in client wrote it under `firestore.rules`.
   * `link` — the website wrote it with the Admin SDK after verifying an HMAC
   * capability token, for somebody with no account at all.
   *
   * On the record because the two carry different evidence, and a register that
   * showed them identically would overstate the weaker one.
   */
  channel: "app" | "link";
  /**
   * The last hop of `x-forwarded-for` (the address the droplet's Apache saw),
   * recorded for the `link` channel only. Before T264 it was the first hop,
   * which the client can set to anything.
   *
   * ⚠️ It is corroboration, not identification. It is the address of whatever
   * proxy or phone network the browser came through, it is trivially not the
   * signatory's if they used a VPN, and on the `app` channel it is absent
   * entirely — a client cannot be asked to report its own IP address, since a
   * client that can write the field can write any value into it. Present for a
   * link signature because there is no account there to corroborate anything
   * else, and absent where the uid already does that job better.
   */
  ip?: string;
  /** Truncated to 300 characters. Same standing as `ip`: corroboration only. */
  userAgent?: string;
}


// ---------------------------------------------------------------------------
// Call for abstracts
// ---------------------------------------------------------------------------

/**
 * The five shapes below are the call for abstracts (`CFA-PLAN.md` §2), and all
 * five are server-owned: `calls`, `submissions`, `submissions/{id}/identity`,
 * `submissions/{id}/reviews/{reviewerId}` and `reviewers` have **no `match`
 * block in `firestore.rules`** and must not get one. Every write is Admin-SDK,
 * through a server action, the same posture `orders` and `ticketTypes` have.
 *
 * That is not a precaution, it is the only arrangement that works. `CFA-PLAN.md`
 * §3: the gate for everything in the rules file is `isRegistered()`, the
 * `registered` custom claim, and it is minted only for ticket holders. A
 * prospective speaker holds no ticket and must not be given the claim — a call
 * for papers that requires a ticket is not a call for papers — and an external
 * reviewer who will sign in twice in their life is in the same position. Both
 * reach their own work through an HMAC capability token and a server action, the
 * scheme `scripts/src/lib/order-token.ts` and `consent-token.ts` already prove.
 * So there is no client identity here for a rule to evaluate, and a rule that
 * admitted anybody would be admitting *everybody*.
 *
 * `tests/rules/firestore.test.ts` asserts the absence, on both verbs, because
 * "secure because nobody wrote a rule" is a property a later edit can remove
 * without anyone noticing.
 */

/**
 * How much of an author a reviewer may see.
 *
 * `CFA-PLAN.md` §1.1: **build for double-blind, run single-blind by default.**
 * KGC is an applied-industry conference where affiliation is often load-bearing,
 * so hiding it by default would make the reviewing worse — but anonymity is not
 * a UI preference. It decides what the document a reviewer reads may contain,
 * and retrofitting that onto a flat submission is the rewrite this schema exists
 * to avoid. Hence `submissions/{id}/identity`: turning the blind up is then a
 * decision about which document the review screen loads.
 *
 * `open` is here because it is a real editorial choice for an industry track and
 * not a fourth state of "off"; it means the reviewer sees the identity document
 * and knows the author sees their name too.
 */
export type BlindReviewMode = "open" | "single-blind" | "double-blind";

/**
 * `CFA-PLAN.md` §2. Two fields carry the whole state machine and this is the
 * first of them.
 *
 * `draft` is not optional, and it is the one people leave out. Whova has an
 * Incomplete Submissions tab because most of the work of running a call is
 * chasing the people who started and stopped — a submission that only exists
 * once it is finished cannot be chased, and phase 2 of the plan is entirely
 * about chasing them.
 *
 * `withdrawn` is an author's own retraction and `rejected` is a decision; they
 * are separate values because a call's acceptance rate is a number somebody
 * will quote, and folding the two would quietly flatter it.
 */
export type SubmissionStatus =
  | "draft"
  | "submitted"
  | "under-review"
  | "accepted"
  | "rejected"
  /**
   * Held in reserve: good enough to take if an accepted author drops out. A
   * decision like the other two, so it carries a `decision` map and is undone
   * the same way, and it is its own value rather than a flag on `rejected`
   * because the acceptance rate must not count it as a rejection.
   */
  | "waitlisted"
  | "withdrawn";

/** Where a reviewer is in the invitation, before any submission is assigned. */
export type ReviewerStatus = "invited" | "accepted" | "declined" | "removed";

/**
 * A review exists from the moment of assignment, which is what makes
 * "who has not reviewed yet" answerable by a query rather than by subtraction.
 * `declined` is the conflict-of-interest exit: the assignment happened, the
 * reviewer said no, and the record of that has to survive so the same person is
 * not assigned the same submission again by the next run of the matcher.
 */
export type ReviewStatus = "assigned" | "submitted" | "declined";

/**
 * One question on a call's submission form.
 *
 * Structurally `QuestionFieldDef` with two differences, and the plan (§4, phase
 * 1) is explicit that the *builder and the validator* are shared with Question
 * Forms — "building them separately is how a codebase ends up with two". This is
 * the stored shape, not a second builder.
 *
 * The two differences each have a reason:
 *
 * · No `ticketTypeIds`. That field asks a question only of certain ticket tiers.
 *   A call has no tiers, and a conditional that can never be true is a field
 *   somebody eventually reads as if it worked.
 *
 * · A `description` kind — a block of prose that collects no answer, which a
 *   call needs ("your abstract will be read by three reviewers; 300 words") and
 *   a checkout form does not. It is added on `FormFieldDef` rather than widened
 *   onto `QuestionFieldDef` deliberately: `apps/web`'s checkout renderer
 *   switches on `kind` with a text-input fallback, so widening the shared union
 *   would render an explanatory paragraph as an empty box on the payment page,
 *   and typecheck cleanly while doing it.
 *
 * ⚠️ It is an alias of `FormFieldDef` and not a second declaration of one. The
 * builder, the validator and the version planner in
 * `@kgc/scripts/src/lib/question-forms.ts` all take `FormFieldDef`, and a
 * separately-declared call field would be structurally *almost* the same — which
 * is worse than either identical or different, because it typechecks until the
 * day somebody adds a property to one of them.
 */
export type CallFormFieldDef = Omit<FormFieldDef, "ticketTypeIds"> & {
  /**
   * Ask this question only of these session types. Empty or absent means
   * every type, which is what every question written before T249 means.
   *
   * The call-for-papers counterpart of `ticketTypeIds`, and the reason the
   * Omit above is not the whole story: one call takes talks and workshops,
   * and a workshop has to say what attendees must install while a talk must
   * not be asked. A question hidden from a type is not validated for it
   * either, so "required" on a workshop-only question means required of
   * workshops.
   */
  sessionTypes?: CallSessionType[];
};

/**
 * A superseded version of a call's form, kept so an old submission can still be
 * read back.
 *
 * `CFA-PLAN.md` §1.2 versions the form rather than freezing it, which is the
 * whole reason this type exists: a submission stores the `formVersion` its
 * answers were given against, and rendering those answers needs the questions as
 * they stood *then*. Without the archive, `formVersion` is a number that names
 * nothing.
 *
 * An array on the call document rather than a subcollection, because a call
 * accumulates a handful of versions over its life and the portal reads the form
 * on every page load. If one ever approaches the 1 MB document ceiling the fix
 * is to move the archive underneath the call — never to drop the oldest entries,
 * because the entry that gets dropped is the one an early submission points at.
 */
export interface CallFormVersion {
  version: number;
  fields: CallFormFieldDef[];
  /** When this version stopped being the current one. */
  supersededAt: Timestamp;
}

/**
 * One line of the review rubric (`CFA-PLAN.md` §4, phase 3).
 *
 * `id` is stable for the life of the criterion and is the key scores are stored
 * under — the same rule `QuestionFieldDef.id` has, for the same reason:
 * rewording "Novelty" must not orphan every score already given to it.
 */
export interface RubricCriterionDef {
  id: string;
  label: string;
  /** What a reviewer is being asked to judge. Shown beside the scale. */
  description?: string;
  /** Inclusive. A 1–5 scale is `min: 1, max: 5`. */
  min: number;
  max: number;
  order: number;
}

/**
 * `calls/{slug}` — one call for abstracts.
 *
 * Keyed by a slug because the id is in a public URL (`/submit/{callId}`) that
 * goes on a poster and into a mailing. Nothing else is derived from it and
 * nothing parses it.
 */
export interface CallDoc extends BaseDoc {
  title: string;
  /**
   * What the call asks for, as plain text. Blank lines separate paragraphs.
   *
   * Not HTML, for the reason `ConsentFormDoc.body` gives: text typed into a
   * textarea and rendered into a public page is an injection into a page people
   * are asked to trust.
   */
  instructions: string;
  /**
   * The same text with formatting (T277): a TipTap document as a JSON string,
   * in the shape `call-text-core.ts` allows. Written by the dashboard's editor
   * together with `instructions`, which then holds its plain-text copy.
   *
   * Absent on a call nobody has edited since the editor arrived, and the page
   * then renders `instructions` exactly as before. A string rather than a map
   * so Firestore does not index every node, and because the website parses and
   * sanitises it on every read whatever is stored.
   */
  instructionsDoc?: string;
  status: PublishStatus;
  /**
   * "Show on website" (T277). While set on a published call that has not
   * closed, the site header shows an "Apply to speak" button that links to
   * `/submit/{id}`, and the footer's "Speak at KGC" link points there too. At
   * most one call has it: saving it on one clears it on the others.
   */
  showOnWebsite?: boolean;

  /**
   * Local wall time is the authoring truth and the UTC instants are derived from
   * it, exactly as on `SessionDoc`. An organizer decides "30 September, 23:59 in
   * New York", not an instant, and if the offset rules change it is the instant
   * that should move rather than the deadline — a call that closes an hour early
   * because the clocks went back closes on somebody mid-abstract.
   */
  timeZone: string;
  /** `YYYY-MM-DDTHH:mm` wall clock in `timeZone`. */
  opensAtLocal: string;
  closesAtLocal: string;
  /** Derived UTC instants. Never authored directly. */
  opensAt: Timestamp;
  /**
   * ⚠️ **The deadline is enforced by the server action that accepts a
   * submission, or it is not enforced at all** (`CFA-PLAN.md` §4). There is no
   * rule to fall back on here — the collection has no `match` block — so a
   * closed call that only hides the button is a call anybody can still submit to
   * with a `curl`.
   */
  closesAt: Timestamp;

  /**
   * What a submitter may offer the work as.
   *
   * `SessionFormat` rather than free text, so an accepted submission carries a
   * format the agenda already understands. Phase 4 promotes accepted work into
   * `sessions/{id}`, and a translation table between two vocabularies is a
   * translation table that will one day be missing a row.
   */
  sessionTypes: CallSessionType[];
  /**
   * `tracks/{id}` ids, not names. Renaming a track then leaves every submission
   * still pointing at it, which is the same choice `SessionDoc.trackIds` makes.
   */
  trackIds: string[];
  /**
   * Adds "Other" to the end of the public Track list, with a short text box for
   * the topic (T271). Not a track document, so it never reaches Track Manager,
   * the agenda or the app. Absent means off.
   */
  allowOtherTrack?: boolean;
  /**
   * Ask the Track question at all (T276). On a call run with `cfp` settings
   * absent means off, so the live call stopped asking without an edit; on
   * any other call absent means on, as before.
   */
  askTrack?: boolean;
  /**
   * Ask a talk its length (T276). Only a `cfp` call ever asks, and absent
   * means off.
   */
  askTalkLength?: boolean;

  /** The questions as they stand now. */
  form: CallFormFieldDef[];
  /**
   * The version `form` is at. Stamped onto every submission.
   *
   * §1.2: adding a question is allowed and leaves old submissions simply without
   * an answer for it; *changing or removing* one mints a new version and pushes
   * the old fields into `priorVersions`. Whova freezes the form outright once
   * one submission exists, which its own research notes call a known pain point
   * — brutal for a call that runs for months.
   */
  formVersion: number;
  /** Every superseded version, oldest first. Never pruned — see `CallFormVersion`. */
  priorVersions: CallFormVersion[];

  /** How the author is shown to a reviewer. See `BlindReviewMode`. */
  blindReview: BlindReviewMode;
  /** The criteria every review of this call is scored against. */
  rubric: RubricCriterionDef[];
  /** How many reviews each submission should collect. Three is the usual answer. */
  reviewsPerSubmission: number;

  /**
   * Days before `closesAt` at which incomplete submitters should be nudged —
   * `[14, 7, 3]` is the plan's suggestion (§4, phase 2).
   *
   * ⚠️ **Nothing sends these on a schedule.** Scheduled reminders want Cloud
   * Tasks, and everything in `functions/` is blocked on one IAM grant
   * (`OWNER-ACTIONS.md` §3). Until that lands this is the list of dates a
   * dashboard button is offered on, and the screen has to say so rather than
   * imply an automation that is not running.
   */
  reminderDaysBefore: number[];
  /** Addresses told about each new submission. Empty means nobody is told. */
  notifyEmails: string[];

  /**
   * The rolling-review settings Min's plan runs on (T249). Absent on a call
   * made before it, which then behaves exactly as it always did.
   */
  cfp?: CallCfpSettings;

  /** Allowlisted organizer address, as `auditLog.actor` records it. */
  updatedBy?: string;
}

/**
 * Dates and addresses the KGC 2027 call for papers reads, all optional.
 *
 * ── An unset date is left out, never printed as a placeholder ──────────────
 *
 * Every one of these was still undecided when the flow was built (Min's plan
 * §7). The page and the emails therefore drop the sentence that would carry
 * an unset date rather than show "[DECISION DATE]" to a submitter, and the
 * dashboard warns while any is missing.
 *
 * Dates are `YYYY-MM-DD` in the call's own zone, because they are said to
 * people ("by Friday 15 January 2027") and never compared to the clock, with
 * one exception: `closeDate` is also written through to `closesAtLocal` as
 * 23:59 that day, so the date on the page and the deadline the server enforces
 * cannot disagree.
 */
export interface CallCfpSettings {
  /** The last day submissions are taken. Shown on the page and in E1. */
  closeDate?: string;
  /** Everyone has an answer by this day. Page, E1, E6 and S1. */
  decisionDate?: string;
  /** E2: "Your session day and time will be shared by …". */
  sessionNoticeDate?: string;
  /** Who is told about every acceptance, to start onboarding. Min. */
  acceptNoticeEmail?: string;
  /** Who gets the Thursday reminder to review. François. */
  reviewerReminderEmail?: string;
  /** Abstract length, in words. 150 and 300 when absent. */
  abstractMinWords?: number;
  abstractMaxWords?: number;
  /** The talk lengths offered, in minutes. 25 and 45 when absent. */
  talkMinutes?: number[];
  /**
   * When the reviewer last finished a pass, epoch ms. The review screen lists
   * what arrived since first. Set by "Finish this pass" on that screen.
   */
  lastPassAtMs?: number;
  /** The ISO week (`2026-W46`) the last Thursday reminder went out in. */
  lastReminderWeek?: string;
}

/**
 * The decision on a submission — `CFA-PLAN.md` §2's second state-carrying field.
 *
 * **Absent until it is made**, which is the point of it being a map rather than
 * a pair of booleans: "undo this decision" is then a field delete, and there is
 * no way to represent the contradiction of an accepted-and-rejected submission.
 */
export interface SubmissionDecision {
  /** The organizer address that decided, as `auditLog.actor` records it. */
  by: string;
  at: Timestamp;
  /**
   * Which round of decisions this was. A committee that accepts twenty, waits
   * for confirmations and then goes back to the waiting list has made two
   * rounds, and the second one is not a correction of the first.
   */
  round: number;
}

/**
 * `submissions/{id}` — one abstract, minus its author.
 *
 * ── Nothing that identifies the author belongs on this document ─────────────
 *
 * Author name, affiliation, email and co-authors live in
 * `submissions/{id}/identity` (`CFA-PLAN.md` §1.1). That split *is* the blind
 * review: with it, showing or hiding an author is a decision about which
 * document the review screen loads, and without it the same feature is a
 * migration of every submission ever written.
 *
 * So the guarantee here is carried by the fields not existing, not by anything
 * filtering them — and the way it breaks is somebody adding
 * `authorName` "just for the list screen". That screen can read the identity
 * document; it already runs on the Admin SDK.
 *
 * ⚠️ The same trap has a subtler form: any field *derived* from a name is a name.
 * `speakerId` is `slug(name)` plus a hash, so it would hand a double-blind
 * reviewer the author in a field that does not look like one. It is on the
 * identity document for exactly that reason.
 *
 * ── Minted id ──────────────────────────────────────────────────────────────
 *
 * Server-minted and opaque, like `registrations`. The id is what a mailed
 * capability link resolves to, so an id anybody can compute is a link anybody
 * can forge.
 */
export interface SubmissionDoc extends BaseDoc {
  /** `calls/{callId}`. On every submission, so the schema supports two calls at once. */
  callId: string;
  title: string;
  /** Plain text, for the reason `CallDoc.instructions` gives. */
  abstract: string;
  /** One of the call's `trackIds`. Absent while the submission is still a draft. */
  trackId?: string;
  /**
   * The topic typed under "Other" when the call allows it (T271). Set only
   * when `trackId` is absent. Shown as "Other: <text>".
   */
  trackOther?: string;
  /** One of the call's `sessionTypes`. Absent while still a draft. */
  sessionType?: CallSessionType;
  /**
   * "Link to Additional Resources or Supporting Materials" (T276). A web
   * address the author typed; optional.
   */
  resourceLink?: string;
  /** Answers to the call's form, keyed by `CallFormFieldDef.id`. */
  answers: Record<string, string | string[] | boolean>;
  /**
   * The version of the call's form these answers were given against.
   *
   * `consentForms` already does exactly this and for the same reason: a record
   * that names no version records nothing that can be relied on later. There, a
   * `get()` in `firestore.rules` pins the version to what the form actually
   * published, because the signer is a client writing the document directly.
   * Here the reasoning is identical and the mechanism cannot be, because there
   * is no client write and no rules evaluation to hang it on — the submitter
   * holds a capability token, not an identity. **The server action that accepts
   * the write stamps this from the call it just read**, and it must never copy a
   * number the request supplied, or a submission can claim to have been asked
   * questions nobody ever published.
   */
  formVersion: number;

  status: SubmissionStatus;
  /**
   * Set the first time the submission leaves `draft`, and never restamped.
   *
   * An editor who fixes a typo after the deadline has not resubmitted, and a
   * `submittedAt` that moved would put them outside the call. This is the same
   * mistake the Stripe webhook must not make with `purchasedAt`.
   *
   * ⚠️ It is **absent on a draft**, and Firestore drops documents that lack the
   * ordering field from a query entirely. So the incomplete-submissions tab —
   * the whole of phase 2 — cannot order by this one: it orders by `updatedAt`,
   * which is also the more useful question there ("who touched this last, and
   * how long ago"). Both orderings have their own entry in
   * `firestore.indexes.json`, because JSON cannot hold this comment and the
   * emulator enforces neither.
   */
  submittedAt?: Timestamp;
  /** Absent until a decision is made. See `SubmissionDecision`. */
  decision?: SubmissionDecision;

  /**
   * A talk's length in minutes, one of the call's `cfp.talkMinutes`. Talks
   * only; a workshop runs its half day and is never asked.
   */
  durationMinutes?: number;
  /** What happened when this was accepted through the call-for-papers flow. */
  acceptance?: SubmissionAcceptance;
  /** What the speaker sent through their self-service link after acceptance. */
  details?: SubmissionDetails;
  /** E4, the decision after the close. Set once; it is never sent twice. */
  closeDecision?: {
    version: "accepted" | "declined";
    /** The one-line reason in the declined version, as it was sent. */
    reason?: string;
    sentAt: Timestamp;
    by: string;
  };
  /**
   * The one-line reason the declined E4 will carry, typed ahead of the send.
   * Editable per submission until E4 goes, and copied into `closeDecision`.
   */
  declineReason?: string;
  /** E6, the mid-point note. Set once, by the one manual send. */
  stillOpenSentAt?: Timestamp;
  /**
   * Leave, on the weekly review (T378): the latest press. Status does not
   * change. The talk is off the list until the next "Finish this pass" (a
   * pass later than `at`), then back, without the New tag.
   */
  reviewLeft?: { at: Timestamp; by: string };
  /**
   * E1, the acknowledgement. Claimed in a transaction before it is sent, so a
   * double press of Submit mails it once (T258 #17).
   */
  e1SentAt?: Timestamp;

  /**
   * Lower-case hex sha256 of the nonce inside the submitter's capability link.
   *
   * The token itself is an HMAC and verifies without a lookup, exactly as
   * `order-token.ts` does; what the stored hash buys is **revocation**. A link
   * mailed to the wrong address, or forwarded into a mailing list archive, can
   * be killed by rotating this field — where a pure HMAC over the submission id
   * can only be invalidated by rotating the secret for every submitter at once.
   * The plaintext token never reaches Firestore, so a database read is not a
   * set of working links into every draft in the call.
   */
  submitterTokenHash: string;

  /**
   * Review progress, maintained by the same server action that writes a review,
   * in the same transaction.
   *
   * Unlike `replyCount` and the other counters in this project these do **not**
   * wait on the IAM grant that blocks `functions/`: those exist because a
   * *client* writes the thing being counted and a trigger has to react to it.
   * Nothing here is client-written, so the writer can simply keep the count.
   */
  reviewsAssigned: number;
  reviewsSubmitted: number;
  /**
   * The mean of the submitted reviews' `overall` scores, on the same 0 to 10
   * scale, absent until there is one. Reviews under a conflict are left out. Stored rather than computed because the ranking screen sorts on it and
   * Firestore cannot order by a value it does not hold.
   */
  scoreAverage?: number;

  /**
   * `sessions/{id}`, set when accepted work is promoted onto the agenda.
   *
   * Promotion is a deliberate step in Session Manager and not a side effect of
   * acceptance — Whova's marketing claims the opposite and its own help centre
   * corrects it (`CFA-PLAN.md` §4, phase 4), because scheduling is a decision
   * about rooms and times that acceptance does not make. This field is what
   * makes pressing the button twice harmless.
   */
  sessionId?: string;
}

/**
 * The accept step of the KGC 2027 call (T249): one click creates the speaker,
 * mails E2 with the self-service link and tells the onboarding inbox.
 */
export interface SubmissionAcceptance {
  /**
   * `speakers/{id}`, found or created from the author. Absent only for the
   * moment between the accept claim and the speaker being written.
   */
  speakerId?: string;
  at: Timestamp;
  by: string;
  /**
   * When E2 went out, which starts the week. Absent while E2 is held for E4:
   * an acceptance made after the close is announced by E4's accepted version,
   * which promises that E2 follows it.
   */
  e2SentAt?: Timestamp;
  /** E2 sent plus seven days: the date E2 and E3 both name. */
  detailsDueAt?: Timestamp;
  /** True while E2 waits for E4. Cleared when E4 sends it. */
  e2HeldForE4?: boolean;
  /**
   * True while E2 is owed: it was due (on accept, or right after E4's accepted
   * version) and the send failed. Its own state rather than a missing
   * `e2SentAt`, because E4 is already stamped by then and nothing else would
   * ever select it again (T258 #5). The hourly run and the E4 button retry it.
   */
  e2Owed?: boolean;
  /** E3, the nudge. Sent at most once. */
  nudgedAt?: Timestamp;
  /**
   * Set when an acceptance the author was already told about is changed to a
   * rejection (T262). Such a submission is kept out of E4's "not accepted"
   * send: the author was told yes, and the change is for a person to explain.
   */
  withdrawnAt?: Timestamp;
  withdrawnBy?: string;
  /**
   * The acceptance email as the organizer edited it in the Accept dialog
   * (T378). Kept so an hourly retry of a refused E2 sends the words that were
   * approved, not the standard ones.
   */
  e2Edited?: { subject: string; text: string };
}

/**
 * Final session details from the speaker, through `/speaker/{token}`.
 *
 * On the submission rather than on the speaker's profile draft because they
 * describe this session and nothing else, and because "details received" is
 * a status the inbox reads off the submission. Not published by arriving:
 * the session is still written by Session Manager.
 */
export interface SubmissionDetails {
  title?: string;
  description?: string;
  /** Workshops only. */
  outline?: string;
  /** Workshops only: what attendees must install or bring. */
  install?: string;
  receivedAt: Timestamp;
}

/** A co-author, as typed by the submitter. Nothing here is verified. */
export interface SubmissionCoAuthor {
  name: string;
  affiliation?: string;
  /** Often absent — most submitters know a colleague's name and not their address. */
  email?: string;
}

/**
 * `submissions/{id}/identity/author` — who wrote it.
 *
 * A subcollection document rather than fields on the submission, and the id is
 * the constant `SUBMISSION_IDENTITY_DOC`, so the whole of blind review is which
 * of two documents a screen fetches. `CFA-PLAN.md` §1.1 is the argument; the
 * short form is that field-level redaction does not exist here — in the rules
 * because rules filter documents and not fields, and in the dashboard because a
 * projection somebody forgets to use is a projection that leaked.
 *
 * ⚠️ Firestore does not cascade deletes. Deleting a submission leaves this
 * document behind — an orphaned name, affiliation and address under a path
 * nothing lists. Withdrawal is a `status`, not a delete, for that reason among
 * others; anything that ever does hard-delete a submission must delete this
 * first.
 *
 * `eventId` is here, on a subcollection document that does not extend `BaseDoc`,
 * because this is one of the two paths in the call queried as a **collection
 * group** — "has this person submitted before?", asked across every submission —
 * and a collection-group query with no `eventId` to lead on is a query that
 * silently spans KGC 2027 and KGC 2028.
 */
export interface SubmissionIdentityDoc {
  eventId: string;
  /** The parent's id, so this document is legible without being parsed out of its path. */
  submissionId: string;
  callId: string;
  name: string;
  /**
   * Lower case, always. The join key everything in this project already uses —
   * `registrations` to `users`, `speakers` to both — so an accepted author can
   * be matched to a ticket without a membership table, and so the phase-2
   * incompletes screen can search on it.
   */
  email: string;
  affiliation?: string;
  /**
   * Optional, typed by the author (T276). Here beside the email because it is
   * contact data: organizers see it, reviewers and the public never do.
   */
  phone?: string;
  coAuthors: SubmissionCoAuthor[];
  /** Offered to the programme committee, and reused as the speaker bio on acceptance. */
  bio?: string;

  /**
   * `speakers/{id}`, once this author has been promoted onto the agenda.
   *
   * Written by the phase-4 promotion step, which computes it with the existing
   * `speakerId(name, company)` so an author who is already a speaker updates
   * that document rather than appearing twice on the public page.
   *
   * On *this* document rather than on the submission because `speakerId` is
   * `slug(name)` plus a hash of name and company — it is the author's name in a
   * field that does not look like one, and a double-blind reviewer reading the
   * submission must not be handed it.
   */
  speakerId?: string;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * `submissions/{id}/reviews/{reviewerId}` — one reviewer's verdict.
 *
 * Keyed by the `reviewers/{id}` document id, so one reviewer holds at most one
 * review of a submission and a double assignment is a `create` that fails with
 * `already-exists` — the mechanism `checkIns`, `scanEvents` and the consent
 * register all use, rather than a read-then-write race to lose.
 *
 * The document is created **at assignment**, carrying `status: 'assigned'` and
 * no scores. That is what makes reviewer progress a query rather than a
 * subtraction, and it is what "hide other reviewers' scores until yours is
 * entered" (`CFA-PLAN.md` §4, phase 3) is decided from: the server action reads
 * the caller's own review first and refuses to send the others until it says
 * `submitted`. That rule is server-side or it is decoration.
 *
 * `eventId` is present for the same reason it is on the identity document: a
 * reviewer's queue is a collection-group query across every submission.
 */
export interface ReviewDoc {
  eventId: string;
  submissionId: string;
  callId: string;
  /** `reviewers/{id}` — also this document's id, kept as a field so it reads on its own. */
  reviewerId: string;
  status: ReviewStatus;

  /**
   * Score per `RubricCriterionDef.id`. Keyed by criterion id rather than by
   * label, so renaming a criterion does not orphan the scores given to it.
   * Absent while `status` is `assigned`.
   */
  scores?: Record<string, number>;
  /**
   * A remark per `RubricCriterionDef.id`, beside the score it explains. For the
   * committee only, like `commentsToCommittee`. Only criteria that were given a
   * remark have a key.
   */
  criterionComments?: Record<string, string>;
  /**
   * The mean of `scores` with each first placed on a 0 to 10 scale, so that
   * criteria with different scales count the same (`overallOf` in
   * `@kgc/scripts/src/lib/review-core.ts`). Stored because the ranking screen
   * sorts on it and Firestore cannot order by a value it does not hold. Written
   * when the review is submitted, from the rubric in force at that moment.
   */
  overall?: number;
  /**
   * Confidence in the assessment, 1–5. A reviewer who says "outside my field"
   * is telling the committee something a low score does not.
   */
  confidence?: number;

  /**
   * Comments for the committee only. These are never shown to an author, which
   * is why they are a separate field from the ones that are — one textarea
   * doing both jobs is how a private remark about a submitter ends up in the
   * rejection mail.
   */
  commentsToCommittee?: string;
  /** Comments the committee may forward to the author with the decision. */
  commentsToAuthors?: string;

  /**
   * Declared conflict of interest — same institution, a co-author, a former
   * student. The assignment is then excluded from the averages rather than
   * deleted, so the matcher does not hand the same submission back tomorrow.
   */
  conflict: boolean;
  conflictNote?: string;
  /**
   * The organizer address that excluded this reviewer from this submission.
   * Absent when the reviewer declared the conflict themselves. Either way the
   * document stays, `declined`, which is what stops the matcher handing the
   * pair back.
   */
  excludedBy?: string;

  /**
   * How this assignment was made. Recorded because "random" is the one an
   * organizer will be asked to justify, and a draw nobody can reconstruct is a
   * draw somebody will suspect.
   */
  assignedBy?: "manual" | "topic" | "random";
  assignedAt: Timestamp;
  submittedAt?: Timestamp;
  updatedAt: Timestamp;
}

/**
 * `reviewers/{id}` — somebody who scores submissions.
 *
 * Deliberately **not** a `users` document (`CFA-PLAN.md` §2): a reviewer need
 * not hold a ticket, and most external academics on a programme committee never
 * buy one. Making them a user would mean either minting the `registered` claim
 * for somebody who is not registered — the claim's whole meaning is that it is
 * not given away — or a second kind of user document that half the app's queries
 * would then have to know about.
 *
 * They reach their queue through a capability link, the same scheme the
 * submitter uses. If reviewers ever do need a real session they become a
 * `roles: ['reviewer']` claim, which `Role` already carries and
 * `scripts/src/set-claims.ts` already mints; `uid` below is where that would
 * land, and nothing yet writes it.
 */
export interface ReviewerDoc extends BaseDoc {
  name: string;
  /** Lower case. The join key, and the address the invitation went to. */
  email: string;
  affiliation?: string;
  /**
   * The tracks this reviewer covers, as `tracks/{id}` ids rather than free text.
   *
   * Assignment "by topic" matches on these, and free-text topics make that
   * matcher silently return nothing for a reviewer who typed "Knowledge Graphs"
   * where the call says "Knowledge Graph Engineering" — a mismatch that looks
   * exactly like a reviewer with no expertise.
   */
  trackIds: string[];
  status: ReviewerStatus;

  invitedAt?: Timestamp;
  respondedAt?: Timestamp;
  /** When the invitation email was last sent. Absent until one has been. */
  lastInvitationAt?: Timestamp;
  /**
   * Lower-case hex sha256 of the nonce in the reviewer's capability link. Same
   * shape and the same revocation argument as `SubmissionDoc.submitterTokenHash`
   * — and it matters more here, because this link opens somebody else's
   * unpublished work.
   */
  inviteTokenHash: string;

  /**
   * The most submissions this reviewer is willing to take.
   *
   * ⚠️ **Nothing enforces this.** No assignment action exists yet, so it is a
   * stated intent that the assignment screen should respect — the same standing
   * `SessionDoc.capacity` has, and recorded here in the same words so that
   * nobody later reads it as a limit that is already being applied.
   */
  maxAssignments: number;
  /** Assignments actually made, kept by the assignment action in the same write. */
  assignedCount: number;
  /** Set only if this reviewer is ever given a real account. See the docblock. */
  uid?: string;
}

/**
 * `volunteers/{id}` — one person working one shift.
 *
 * ── Why a volunteer is not a `contacts` row and not a `Role` ────────────────
 *
 * `contacts` is a mailing list: it carries `unsubscribedAt`, and a suppression
 * that stops a newsletter must never stop "you are on the 07:00 registration
 * desk". `Role` is the list the custom claim mirrors, and a claim is minted only
 * by `scripts/src/set-claims.ts` from a laptop — so a volunteer expressed as a
 * role could be added here and silently grant nothing, which is the defect class
 * AGENTS.md counts.
 *
 * ── The shift lives on the row, not in a `shifts` subcollection ─────────────
 *
 * One person working Friday morning and Saturday afternoon is two documents. It
 * duplicates the name and the address, and that is the cheaper mistake: the
 * question an organizer asks is "who is on the desk at 08:00", which is a filter
 * over rows, and the alternative — a person with an array of shifts — cannot
 * answer it without unrolling the array in memory on every read. Deduplicating
 * the person is a join on `email`, the same fallback key every other
 * cross-collection read in this project uses.
 *
 * `registrationId` is set when the volunteer also holds a ticket, so a volunteer
 * badge and a volunteer check-in reuse the registration that already exists
 * rather than minting a second identity for the same human.
 */
export type VolunteerStatus = "invited" | "confirmed" | "declined" | "no-show";

export interface VolunteerDoc extends BaseDoc {
  name: string;
  /** Lower case. The join key against `registrations` and consent signatures. */
  email: string;
  phone?: string;
  /** What they are doing: "Registration desk", "Room steward". Free text. */
  role: string;
  /**
   * The day key, `YYYY-MM-DD`, in the event's timezone — the same denormalised
   * shape `SessionDoc.day` carries, so a roster and the agenda can be compared
   * without either one doing timezone arithmetic.
   */
  day?: string;
  /** Wall clock in the event's timezone, `HH:mm`. Authoring truth, like sessions. */
  startsAtLocal?: string;
  endsAtLocal?: string;
  status: VolunteerStatus;
  notes?: string;
  /** Present when this volunteer also holds a ticket. Matched on the address. */
  registrationId?: string;
}

/**
 * `certificates/{registrationId}` — an issued attendance certificate.
 *
 * Keyed by registration rather than auto-id, so issuing twice corrects one
 * certificate instead of putting two contradictory ones into the world. That is
 * the opposite of the `checkIns` rule next door, and deliberately: a check-in is
 * an event that happened at a time and must never be restamped, while a
 * certificate is a *statement* about the record, and the current statement is
 * the only one worth holding.
 *
 * ⚠️ `minutes` and `sessionTitles` are copied at issue time, not read live. A
 * certificate that silently changed its hours when a later scan landed would be
 * a document somebody has already sent to an accrediting body.
 */
export interface CertificateDoc extends BaseDoc {
  registrationId: string;
  name: string;
  email: string;
  /** Scheduled minutes across the sessions this person was counted into. */
  minutes: number;
  /** Titles as they read at issue, for the printed body. */
  sessionTitles: string[];
  /** The wording this certificate was issued under — printed, and pinned. */
  statement: string;
  /**
   * The event mark printed at the head of the certificate, pinned like the
   * wording rather than read live from a settings document.
   *
   * A certificate is handed over and then kept; changing the logo next year
   * must not change what the copy in somebody's file looks like, and a URL read
   * at render time would do exactly that.
   *
   * Two forms, both pinned the same way: a Firebase Storage download URL when
   * an organizer uploaded their own — see `apps/organizer/src/lib/uploads.ts`,
   * which is the only writer of those — or the dashboard-relative path of the
   * bundled KGC mark, which is what a first run stamps on by default. Absent
   * means a certificate deliberately issued with no mark at all.
   */
  logoUrl?: string;
  /** Who signs it: a person's name and their role, both as printed. */
  signatoryName: string;
  signatoryRole: string;
  issuedAt: Timestamp;
  /** The allowlisted organizer identity, as every other audited write records it. */
  issuedBy: string;
  /**
   * T567. The template this was issued from. Absent on a certificate issued
   * before templates existed, which is keyed `certificates/{registrationId}`
   * and read as the attendance template. New ones are keyed
   * `certificateDocId(templateId, registrationId)`.
   */
  templateId?: string;
  /** T567. Absent means `attendance`. */
  kind?: CertificateKind;
  /** T567. The heading printed, pinned: "Certificate of Attendance". */
  title?: string;
  /** T567. CE credit in minutes, pinned at issue. Only on `kind: 'ce'`. */
  ceMinutes?: number;
  /** T567. The short reference printed on it, e.g. `KGC27-7QF2-K9MX`. */
  certificateCode?: string;
  /**
   * T567. When the holder was last emailed their certificate link. Email
   * certificates skips anybody whose certificates all carry one, so pressing
   * it twice does not write to them twice.
   */
  emailedAt?: Timestamp;
}

/** T567. What a certificate states. */
export type CertificateKind = "attendance" | "ce";

/** T567. What makes somebody eligible for a template's certificate. */
export type CertificateRule = "door" | "sessions" | "survey";

/**
 * `certificateTemplates/{templateId}` (T567): one certificate an organizer
 * issues, with its wording, signatory and issue rule. Server-only.
 *
 * The id is a short slug (`attendance`, `ce`) and is part of every issued
 * certificate's document id, so it never changes once anything is issued.
 */
export interface CertificateTemplateDoc extends BaseDoc {
  kind: CertificateKind;
  title: string;
  statement: string;
  signatoryName: string;
  signatoryRole: string;
  /** Same two forms as `CertificateDoc.logoUrl`. Absent prints no mark. */
  logoUrl?: string;
  rule: CertificateRule;
  /** `rule: 'sessions'`: at least this many session check-ins. */
  minSessions?: number;
  /** `rule: 'survey'`: the survey whose respondents qualify. */
  surveyId?: string;
  /**
   * Only holders of this ticket type qualify, on its own, as an extra or
   * inside a bundle. The CE template sets `continuing-education`.
   */
  requiresTierId?: string;
  /**
   * CE credit, fixed per certificate, in minutes. Absent or 0 means the
   * scheduled length of the sessions the person was counted into.
   */
  ceMinutes?: number;
  updatedBy?: string;
}

/**
 * What a dashboard team member may open. `owner` is everything; the rest each
 * name one area, and a member may hold several. The path rules behind each one
 * live in `apps/organizer/src/lib/team-core.ts`.
 */
export type TeamRole = "owner" | "finance" | "agenda" | "sponsors" | "sponsorManager" | "checkin" | "reviews" | "learn" | "trackOwner" | "moderator";

/**
 * `teamMembers/{id}` — one person invited to the organizer dashboard.
 *
 * Server-only, like `orders`. These sit alongside the addresses in the
 * dashboard's `CONSOLE_ALLOWLIST`, which stay owners and keep the shared
 * passphrase; a member here signs in with a passphrase of their own.
 *
 * The id is derived from the address, so inviting the same person twice is one
 * document rather than two with different roles.
 */
export interface TeamMemberDoc extends BaseDoc {
  /** Lower case. What they type at sign-in, and the audit actor. */
  email: string;
  name?: string;
  roles: TeamRole[];
  /**
   * With the `trackOwner` role (T444, T446): what part of the call for papers
   * this person sees and manages, as scope keys. `type:<sessionType>` is one of
   * a call's session types (`type:hcls`), which is what the live call calls its
   * tracks; `track:<id>` is a `tracks/{id}`, for a call that asks for a track.
   * A submission is theirs when its session type or its track matches any key.
   * Ignored without the role, and deleted when the role is taken away, so a
   * missing field means nothing.
   */
  cfpScopes?: string[];
  /**
   * `invited` until they open the link in their invitation or first sign in,
   * whichever comes first. Either way access still needs an emailed code.
   */
  status: "invited" | "active";
  /**
   * The random value in the invitation link. Opening a link that carries it
   * turns `invited` into `active`; it is deleted when that happens, and a
   * re-invite (a new document) gets a new one.
   */
  inviteToken?: string;
  /** `scrypt$N$salt$hash`. Absent until the link has been used. */
  passphraseHash?: string;
  /**
   * Lower-case hex sha256 of the nonce in the outstanding set-passphrase link.
   * Deleted when the link is used, which is what makes it one-time, and
   * replaced when a new link is issued, which is what kills the old one.
   */
  setupNonceHash?: string;
  setupExpiresAt?: Timestamp;
  /**
   * Copied into the session cookie at sign-in and compared on every request.
   * Changing it signs the member out everywhere; deleting the document does the
   * same, because there is then nothing to compare against.
   */
  sessionEpoch: string;
  invitedBy: string;
  lastSignInAt?: Timestamp;
  updatedBy: string;
}

/**
 * `blogMembers/{email}`: who may sign in to the blog editor at
 * blog.knowledgegraph.tech, and as what. Server-only. Written by the organizer
 * dashboard (Attendees › Admin Settings), which is where the list is managed,
 * and read by the website on every blog request.
 *
 * Every change to someone's access rotates `sessionEpoch`, which ends their
 * sessions on their next request.
 */
export interface BlogMemberDoc {
  email: string;
  name: string;
  /** Editors publish and review; writers draft their own posts and submit them. */
  role: "editor" | "writer";
  status: "invited" | "active" | "removed";
  bio?: string;
  /** A photo uploaded through the editor, served from `/blog-media`. */
  avatar?: string;
  invitedBy?: string;
  invitedAt?: unknown;
  lastSignInAt?: unknown;
  /** As on `TeamMemberDoc`: opening the invitation link with it marks them active. */
  inviteToken?: string;
  sessionEpoch: string;
}

/**
 * `submissions/{id}/contactMessages/{auto}`: one message an organizer wrote to
 * the author (T378). A subcollection, not a field: the body names the author,
 * and the submission document is what a blind reviewer is handed.
 */
export interface SubmissionContactMessageDoc {
  eventId: string;
  at: Timestamp;
  /** The organizer who pressed Send. */
  by: string;
  to: string;
  subject: string;
  text: string;
  /**
   * `sending` while a message to every speaker of a track holds its place and
   * has not been handed to Resend yet (T446). A retry finds it and skips it.
   */
  outcome: "sent" | "skipped" | "failed" | "sending";
  /** Set when it was one of a message to every speaker of a track (T446). */
  broadcast?: { key: string; scope: string };
  /** Set when it was the reminder to finish a draft (T599): the reminder date it was for. */
  reminder?: { date: string; daysBefore: number };
}

export type FeedbackStatus = "new" | "done";

/**
 * `feedback/{id}`: one report sent from the app with the three-finger long
 * press (T481). The attendee creates it, after uploading the marked-up
 * screenshot to `imagePath`; `firestore.rules` pins every key on create.
 * Organizers read it and move `status` between `new` and `done`.
 */
export interface FeedbackDoc {
  eventId: string;
  uid: string;
  /** What the attendee typed. Up to 2,000 characters; may be empty. */
  comment: string;
  /** The route the attendee was on, e.g. `/agenda/abc123`. */
  screen: string;
  /** "iPhone 17 Pro", "Pixel 9". Empty when the device does not say. */
  deviceModel: string;
  os: "ios" | "android";
  osVersion: string;
  appVersion: string;
  buildNumber: string;
  /**
   * `feedback/{uid}/{id}.png` in Storage. Never a download URL. Empty when
   * no screenshot was sent (the demo login, T512).
   */
  imagePath: string;
  status: FeedbackStatus;
  /** Demo login only (T512): the name the tester typed, if any. */
  senderName?: string;
  createdAt: Timestamp;
  /** Set by the dashboard when an organizer moves the status. */
  updatedAt?: Timestamp;
  updatedBy?: string;
}

/**
 * `feedbackLimits/{uid}`: the per-attendee cap on in-app feedback (T481).
 * Written by the attendee in the same batch as each `feedback/{id}`, and
 * checked by `firestore.rules`: at least 30 s since `lastAt`, at most 20 in
 * the day that started at `windowStart`.
 */
export interface FeedbackLimitDoc {
  lastAt: Timestamp;
  windowStart: Timestamp;
  count: number;
  /** The `feedback/{id}` this write admitted. */
  lastId: string;
}

/**
 * `ticketTransfers/{id}` (T567): one row per ticket handed from one person to
 * another, by the holder on `/order/{token}` or by an organizer on Attendees.
 *
 * Server-only, no rules match block. The registrations carry `transferredTo`
 * and `transferredFrom` already; this is the history the dashboard lists, with
 * who did it and how, which the two registrations cannot say on their own.
 */
export interface TicketTransferDoc {
  eventId: string;
  fromRegistrationId: string;
  toRegistrationId: string;
  fromEmail: string;
  fromName?: string;
  toEmail: string;
  toName: string;
  ticketType?: string;
  /** `attendee` from the order page, `organizer` from the dashboard. */
  via: "attendee" | "organizer";
  /** The organizer's address, or the old holder's for a self-serve transfer. */
  actor: string;
  /** True when an organizer transferred past the deadline or with transfers off. */
  override?: boolean;
  createdAt: Timestamp;
}

/**
 * `waitlist/{id}` (T567): somebody waiting for a seat on a sold-out ticket.
 * The id is `wl_` + sha256(email + tier), so joining twice is one row.
 *
 * Server-only, no rules match block: it holds names and addresses.
 *
 * An `offered` row holds one seat on its tier until `offerExpiresAt`: the
 * website counts it as taken for everybody except the holder of the offer
 * link. Expiry is read at request time, so nothing has to run to free it.
 */
export interface WaitlistEntryDoc {
  eventId: string;
  ticketTypeId: string;
  /** The tier's name when they joined, for the list and the emails. */
  tierName: string;
  email: string;
  name: string;
  status: "waiting" | "offered" | "purchased" | "removed";
  offeredAt?: Timestamp;
  offerExpiresAt?: Timestamp;
  offeredBy?: string;
  /** How many times a seat has been offered to this row. */
  offers?: number;
  /** The order that bought the offered seat. */
  orderId?: string;
  purchasedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
