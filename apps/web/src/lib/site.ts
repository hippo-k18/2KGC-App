import { EVENT } from '@kgc/shared';

/**
 * The KGC Slack workspace.
 *
 * ── The site said two opposite things about this URL, and this settles it ────
 *
 * `SITE.social` carried no Slack entry, under a comment arguing that the one it
 * used to hold pointed at `https://www.knowledgegraph.tech/` — a link labelled
 * Slack that lands on the homepage — and that "until someone has that URL, no
 * link is better than a wrong one". Meanwhile `/community` had been publishing
 * this address as its featured channel since 2026-08-20, taken from the live
 * community page's own markup. So the site simultaneously refused to link to
 * Slack because nobody had the URL and linked to Slack from a page that did.
 *
 * Resolved in favour of the link. The objection was to a *wrong* URL, not to
 * linking at all, and this one is the workspace's own address rather than a
 * redirect to a marketing homepage. It is declared once here and read by both
 * the footer socials and `/community`, so the two cannot disagree again.
 *
 * Since 2026-12-24 (T621) it is the shared invite link, so someone who is not
 * yet a member can join. The site has no separate link for existing members:
 * both the footer and the Community page's "Join the Slack" read this one.
 */
export const SLACK_WORKSPACE =
  'https://join.slack.com/t/knowledgegraphconf/shared_invite/zt-q2px0zub-qYQSn3d9YM8uE1mt9Jd7Sg';

/**
 * The conference's YouTube channel, read by the footer socials, /about and
 * /community. The handle has "the" in it: @knowledgegraphconference is a 404.
 */
export const YOUTUBE_CHANNEL = 'https://www.youtube.com/@theknowledgegraphconference';

/**
 * Facts about the event that the marketing pages repeat, in one place.
 *
 * The name, venue and time zone come from `@kgc/shared` so the website and the
 * app cannot disagree about what the conference is called. The dates are here
 * because they are presentation strings — `@kgc/shared` holds the machine
 * truth (`EVENT_ID`, `TIME_ZONE`) and has no business holding "3–7 May 2027".
 *
 * No server imports: client components read this too.
 */
export const SITE = {
  name: EVENT.name,
  shortName: EVENT.shortName,
  venue: EVENT.venue,
  venueShort: 'Jay Conference Bryant Park, New York',
  city: 'New York City',
  timeZone: EVENT.timeZone,

  /**
   * The edition, on its own, because the hero shouts it as a bare "KGC 2027"
   * above the conference name — the way the live site does.
   */
  year: 2027,

  /** Monday to Friday. Workshops open the week, the main conference closes it. */
  datesLong: '3–7 May 2027',
  datesShort: 'May 3–7, 2027',
  workshopDays: 'Monday 3 – Tuesday 4 May',
  conferenceDays: 'Wednesday 5 – Friday 7 May',

  tagline: 'Where enterprise data becomes something a machine can reason about.',
  /*
   * Declared in `@kgc/shared` rather than typed here, because the organizer
   * dashboard has to name the same address: it is the fallback the code of
   * conduct prints when no reporting address has been set, and the dashboard
   * tells the organizer which address that is. Two copies could disagree.
   */
  contactEmail: EVENT.contactEmail,
  /*
   * Where sponsorship enquiries go (T381, Thomas, 2026-11-08): the "Email us"
   * button on `/sponsor`. Everything else, talk proposals included, stays on
   * `contactEmail`.
   */
  partnerEmail: 'partner@knowledgegraph.tech',
  /*
   * KGC Learn and CEU questions (change request BlxSxfwJ5qsTGMNh7Xxs,
   * 2026-11-27): shown in the footer beside `contactEmail`. The /learn page
   * names it too, from the Learn editor's own data rather than this constant.
   */
  educationEmail: 'education@knowledgegraph.tech',
  /*
   * The conference's real switchboard, read off the live /hcls "Find us" block.
   * Not invented — a wrong phone number on a conference site is worse than none,
   * which is why this had been left out entirely rather than guessed.
   */
  contactPhone: '1-833-857-0355 x 156',

  social: [
    { label: 'LinkedIn', href: 'https://www.linkedin.com/company/knowledge-graph-conference/' },
    { label: 'X', href: 'https://x.com/KGConference' },
    { label: 'YouTube', href: YOUTUBE_CHANNEL },
    { label: 'Slack', href: SLACK_WORKSPACE },
  ],
} as const;

/**
 * The standing line at the head of the strip, when there is no live news.
 *
 * On the live site this reads "SOLD OUT – REPLAY PURCHASES OPEN SOON", which is
 * true of the finished 2026 event and would be a lie about 2027. It lives here,
 * as one string, so that changing what the site announces is a one-line edit by
 * someone who knows the answer — rather than a hunt through JSX by someone who
 * does not. Set it to `null` to drop it.
 *
 * ⚠️ This is no longer the only thing the strip can say. Announcements posted
 * from the organizer dashboard are read live by `listAnnouncements()` and
 * displace this line while they exist — see `components/ticker.tsx`. Editing
 * this string will not silence a room change that an organizer has posted, and
 * it should not: the collection is the newer, more specific truth.
 */
export const ANNOUNCEMENT: string | null = 'Tickets for KGC 2027 open soon';

/**
 * What scrolls past in the ticker under the header.
 *
 * The bar was one static sentence. It is the widest, most persistent element on
 * every page of the site and it was spending all of that on six words, so it now
 * carries the handful of facts a visitor is actually deciding on — when, where,
 * how much, how big — and moves, which is what makes a strip that thin worth
 * reading at all.
 *
 * A live announcement leads the loop, and `ANNOUNCEMENT` above leads it when
 * there is none — so the most specific thing anyone has said is the first thing
 * read. Keep these short: they are read in passing.
 */
export const TICKER: string[] = [
  'May 3–7, 2027',
  'Jay Conference Bryant Park, New York',
  '1,000+ attendees expected',
  'Workshops Mon–Tue · Conference Wed–Fri',
  'Every session recorded',
  'Virtual tickets from $349',
  'HCLS symposium included with any in-person ticket',
];

/**
 * The badge on the healthcare & life sciences panel.
 *
 * The live site renders "HCLS sold out" — true of the finished 2026 symposium,
 * and a lie about 2027, exactly like `ANNOUNCEMENT` above. Same treatment: one
 * declaration, changed by whoever knows the answer. Set `label` to
 * `'HCLS sold out'` and `href` to `null` to reproduce the live 2026 state; set
 * the whole export to `null` to drop the badge.
 */
export const HCLS_BADGE: { label: string; href: string | null } | null = {
  label: 'HCLS tickets open soon',
  href: null,
};

/*
 * `SPEAKERS_PAGE_SOURCE` used to be declared here, and copied by hand into
 * `apps/organizer/src/lib/webpages.ts` because "the two apps are separate
 * installs and neither may import the other".
 *
 * That premise was false: both apps depend on `@kgc/shared`, which is how
 * `PAGE_CONTENT_KEYS` and the document types already cross the same boundary.
 * The copies were the bug — while this said `'2026-roster'`, the dashboard went
 * on counting Firestore speakers with no headshot and reporting them as
 * problems with a page that rendered none of those records.
 *
 * It now lives in `packages/shared/src/speakers-page.ts`, declared once, with
 * the full argument for both values in its docblock.
 */

/**
 * The attendance figure in the first stat block.
 *
 * The other two stat blocks count real Firestore documents. This one cannot:
 * `registrations` holds ticket holders for *this* edition mid-sale, which in a
 * seeded demo is fifty-odd people and would render "52 Attendees" under a
 * headline claiming a thousand. So this is what it says it is — a stated
 * expectation, phrased as one — and it is here rather than in JSX so that
 * nobody has to guess whether the number was counted or typed. It was typed.
 */
export const ATTENDEES_EXPECTED = '1,000+';

/**
 * How an attendee actually gets the app, stated as one editable sentence.
 *
 * The confirmation page used to say "Search 'Knowledge Graph Conference' on the
 * App Store or Google Play". The app is published to neither — it runs in Expo
 * Go — so every purchaser was being sent to a store search that returns nothing,
 * on the one page they are guaranteed to read. This is here, next to
 * `ANNOUNCEMENT` and `HCLS_BADGE`, for the same reason those are: it is a claim
 * about the world that only the owner can make true, and it should be changed in
 * one place by whoever knows the answer.
 *
 * ⚠️ Set to the store sentence on 2026-09-26 at the owner's request, knowing
 * the app was not yet listed on either store (checked that day: no App Store
 * result, Google Play 404 for tech.knowledgegraph.kgc). Buyers who search
 * before it is listed will find nothing. That was the owner's decision; do not
 * revert it without asking.
 */
export const APP_DISTRIBUTION =
  'Download the Knowledge Graph Conference app from the App Store or Google Play.';

/**
 * Where the attendee app is hosted.
 *
 * The Expo app exported to the web, so a buyer can open it from the
 * confirmation page on whatever device they are already holding. It is not the
 * shipping distribution — that is the app stores — but it is the only one that
 * needs nothing installed and no shared Wi-Fi. Null while there is no hosted
 * build (the old Netlify one is gone), and the order page then hides its links.
 */
export const APP_URL: string | null = process.env.APP_PUBLIC_URL || null;

/**
 * The conference's video and resource site. `hub.knowledgegraph.tech`, the
 * old Resource Hub, times out; the team moved the menu entry and the
 * /community video link here on 2026-09-28. Since 2026-10-13 it is "Watch" on
 * the top row, where the old WordPress site had "Video Library", because
 * people could not find it inside About KGC.
 */
export const RESOURCE_HUB = 'https://watch.knowledgegraph.tech';

/** The newsletter sign-up form on the conference's HubSpot. */
export const NEWSLETTER_SIGNUP = 'https://info.knowledgegraph.tech/kgc-newsletter-sign-up';

/**
 * The header navigation.
 *
 * The live site's own navigation, scraped: `2026 Speakers`, `Sponsor KGC`,
 * `Blog`, `Learn`, `About KGC`, `Community`, `Resource Hub`, `Healthcare & Life
 * Sciences Symposium`, `Meet the Team`, and a `Previous Events` menu going back
 * to KGC 2019 — twenty internal pages in all. This list is that one intersected
 * with what exists here, because a navigation item that 404s is worse than an
 * absent one.
 *
 * Nothing on the live site's row is missing here any more. This note used to
 * list `/team`, `/community`, `/knowledge-graph-learning-program`, `/blog` and
 * the archive pages as gaps; all five were built by 2026-08-20 and four of them
 * are in `ABOUT_MENU` a dozen lines below, which is what makes a comment like
 * this worth checking rather than trusting. The learning programme is `/learn`,
 * and the 2019–2025 archives are one `/previous-events` index that links out to
 * them rather than seven rebuilt pages.
 */
export interface NavChild {
  href: string;
  label: string;
  /** Opens in a new tab and gets the external affordance. */
  external?: boolean;
}

export const NAV: readonly NavChild[] = [
  { href: '/speakers', label: `${2027} Speakers` },
  /*
   * Agenda is here and not behind the dropdown, which is the one deliberate
   * departure from the live site's row. Its agenda is a homepage widget; ours
   * is a page, and the single thing people come to a conference site for should
   * not be two interactions away.
   */
  { href: '/agenda', label: 'Agenda' },
  { href: '/sponsor', label: 'Sponsor KGC' },
  { href: '/blog', label: 'Blog' },
  { href: '/learn', label: 'Learn' },
  /*
   * The video library, a separate site. It was "Resource Hub" inside About KGC
   * until the owner asked for it back on the top row (2026-10-13). It is not in
   * the dropdown as well, because the phone menu lists both in one column.
   */
  { href: RESOURCE_HUB, label: 'Watch', external: true },
];

/**
 * The "About KGC" dropdown, transcribed from the live site's own menu on
 * 2026-08-19 by opening it and reading the rendered anchors.
 *
 * This exists because the previous arrangement hid real pages. `NAV_MORE`
 * computed to `display: none` at desktop widths, so `/hcls` and `/tickets` were
 * reachable only from the hamburger — which desktop visitors never open. The
 * live site solves the same problem with this dropdown, and so do we.
 *
 * Every entry resolves. Community, Meet the Team and the Lifetime Achievement
 * Award were built on 2026-08-20 for exactly this reason — a menu entry with
 * nowhere to point is worse than no entry, and an entry that renders the words
 * "not built yet" to a paying visitor is worse than either. There is deliberately
 * no way to express a placeholder in this type: an item ships when its page does.
 */
export const ABOUT_MENU: readonly NavChild[] = [
  { href: '/about', label: 'About KGC' },
  { href: '/community', label: 'Community' },
  { href: '/hcls', label: 'Healthcare & Life Sciences Symposium' },
  { href: '/team', label: 'Meet the Team' },
  /*
   * The talks, not the whole archive. The menu carries Blog on the top level
   * as well, and both entries pointed at the same page, so one of the two was
   * always going to look like a mistake.
   */
  { href: '/blog?category=KGC%20Talks', label: 'KGC Talks' },
  { href: '/kgc-lifetime-achievement-awards', label: 'Lifetime Achievement Award' },
  /*
   * The live menu expands this into seven per-edition links. Ours is one index
   * page that links out to the same seven archives — see `previous-events/page.tsx`
   * for why they are not rebuilt here.
   */
  { href: '/previous-events', label: 'Previous Events' },
  /*
   * Beside Previous Events, the other way into past editions. It was a
   * top-level item for a day (2026-10-01); the owner moved it here.
   */
  { href: '/past-speakers', label: 'Past Speakers' },
  {
    href: 'https://the-knowledge-graph-conference.myspreadshop.com/',
    label: 'KGC Store',
    external: true,
  },
] as const;

/** Kept for the mobile menu, which shows everything in one flat list. */
export const NAV_MORE = [
  { href: '/tickets', label: 'Tickets' },
] as const;

/** `2027-05-05` → `Wednesday 5 May`. Parsed as a plain date, never as an instant. */
export function formatDayHeading(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  // `Date.UTC` + a UTC formatter: constructing `new Date('2027-05-05')` and
  // formatting it locally shifts the label a day west of Greenwich.
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
}

/**
 * `2027-05-05` → `{ weekday: 'Wed', date: 'May 05' }`.
 *
 * The two-line label the day tabs show, stacked. Same UTC-anchored parse as
 * `formatDayHeading` and for the same reason: these are plain dates, and
 * `new Date('2027-05-05')` formatted locally reads a day early west of
 * Greenwich.
 */
export function formatDayTab(day: string): { weekday: string; date: string } {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(dt);
  return { weekday: fmt({ weekday: 'short' }), date: fmt({ month: 'short', day: '2-digit' }) };
}

/**
 * A submission deadline, as a person writes one.
 *
 * `2026-12-15T23:59` in `America/New_York` becomes
 * "15 December 2026, 23:59 New York time". Four pages printed the stored value
 * and the zone verbatim, which reads as a machine field rather than a date.
 *
 * String surgery rather than `Date`, deliberately, and this is the load-bearing
 * half: the stored value is wall time in the call's own zone, and putting it
 * through a `Date` on a server running in UTC is how 23:59 in New York becomes
 * 03:59 the next morning on the public page. Nothing here converts anything.
 *
 * The zone is named by its city, because that is how the reader holds it, and
 * it is never dropped: a deadline without a zone is not a deadline.
 */
export function formatDeadline(wallClock: string, timeZone: string): string | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(wallClock);
  if (!parts) return null;
  const [, year, month, day, hour, minute] = parts;
  const named = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
  const city = timeZone.split('/').pop()?.replace(/_/g, ' ') ?? timeZone;
  return `${named}, ${hour}:${minute} ${city} time`;
}

/** `2027-05-05T09:00` → `09:00`. The stored wall clock is already event-local. */
export function localTime(wallClock: string): string {
  return wallClock.slice(11, 16);
}

/**
 * The home page says "Bryant Park" where every other page says "Jay Conference
 * Bryant Park". The user asked for that on 2026-09-27, for the home page and its
 * footer only. Applied to the saved venue too, so a venue edited in Content >
 * Basics keeps the short form there.
 */
export const homeVenue = (venue: string) =>
  venue
    .replace('Jay Conference Bryant Park', 'Bryant Park')
    // "New York City" on the home page, at the team's request (2026-09-28).
    .replace(/, New York(, NY)?$/, ', New York City');

/**
 * An empty element the home page renders so the shared footer can switch to
 * `homeVenue` with CSS alone (`body:has(...)` in `globals.css`).
 *
 * Not `usePathname()`: on the blog host `/` is rewritten to the blog index, so
 * the path would say "home" on a page that is not. Not a request header read in
 * the root layout either, which would make every page on the site dynamic.
 */
export const HOME_VENUE_MARKER = 'data-home-venue';
