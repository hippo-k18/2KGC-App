import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isSafeHref } from '@kgc/shared';
import { LinkedIn } from '@/components/linkedin-icon';
import { canonicalOrigin, eventJsonLd, jsonLdScript } from '@/lib/event-jsonld';
import { listAgenda, shownSpeakerBySlug, siteEvent, siteVisibility, type ShownSpeaker } from '@/lib/data';
import { formatDayHeading, localTime } from '@/lib/site';
import { speakerDescription, speakerJsonLd, speakerPageTitle, speakerRoleLine } from '@/lib/speaker-page-core';
import type { SpeakerTalk } from '@/lib/confirmed-speakers';

/**
 * `/speakers/<slug>`: one speaker's own page (T549).
 *
 * Exists for exactly the people `/speakers` lists, and for nobody else: the
 * lookup goes through `listConfirmedSpeakers()`, so an imported, unlisted or
 * unannounced person with no published session is a 404 like a slug that was
 * never anybody's. The whole page is a 404 while Speakers is switched off in
 * the dashboard, as `/speakers` itself is then hidden.
 *
 * The slug is the name (`lib/speaker-slugs.ts`). The old WordPress
 * `/speakers/<name>` addresses are 301s in the middleware and never reach this
 * route, and the slug assignment steps around them.
 *
 * Revalidated like `/speakers`, so an announcement in Speaker Manager shows
 * here within a minute: thirty seconds here over thirty in the shared read.
 */
export const revalidate = 30;

/**
 * None at build time, where the database may not be reachable. Each page is
 * rendered on its first visit and then cached for the window above.
 */
export function generateStaticParams(): { slug: string }[] {
  return [];
}

async function find(slug: string): Promise<ShownSpeaker | null> {
  if (!(await siteVisibility()).speakers) return null;
  return shownSpeakerBySlug(decodeURIComponent(slug));
}

const edition = async () => {
  const ev = await siteEvent();
  return `${ev.shortName} ${ev.year}`;
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const s = await find(slug);
  if (!s) return {};
  const ed = await edition();
  const title = speakerPageTitle(s, ed);
  const description = speakerDescription(s, ed);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: `/speakers/${s.slug}` },
    openGraph: {
      type: 'profile',
      title,
      description,
      url: `/speakers/${s.slug}`,
      images: s.photoURL ? [s.photoURL] : undefined,
    },
  };
}

/** Paragraphs on a blank line, as `/speakers` and the agenda split them. */
const paragraphs = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

/** "Keynote · Wednesday 5 May, 09:00", leaving out whatever is not set. */
function talkMeta(t: SpeakerTalk): string {
  const format = t.format ? t.format[0].toUpperCase() + t.format.slice(1) : '';
  const when = t.day && t.startsAtLocal ? `${formatDayHeading(t.day)}, ${localTime(t.startsAtLocal)}` : '';
  return [format, when].filter(Boolean).join(' · ');
}

export default async function SpeakerRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await find(slug);
  if (!s) notFound();

  const [ev, agenda] = await Promise.all([siteEvent(), listAgenda()]);
  const ed = `${ev.shortName} ${ev.year}`;
  const origin = canonicalOrigin();
  const jsonLd = jsonLdScript(
    speakerJsonLd({
      speaker: s,
      origin,
      edition: ed,
      event: eventJsonLd({
        origin,
        pageUrl: `${origin}/speakers/${s.slug}`,
        agenda,
        tiers: [],
        event: ev,
        description: `${ev.name}, ${ev.datesShort}.`,
      }),
      eventName: ev.name,
      venue: ev.venue,
    }),
  );

  const role = speakerRoleLine(s);
  const links = [
    s.x && isSafeHref(s.x) ? { href: s.x, label: 'X' } : null,
    s.website && isSafeHref(s.website) ? { href: s.website, label: 'Website' } : null,
  ].filter((l): l is { href: string; label: string } => l !== null);
  const hasLinks = Boolean(s.linkedin) || links.length > 0;

  return (
    <section className="ps-profile">
      {jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} /> : null}
      <div className="wrap narrow">
        <p className="ps-crumb">
          <Link href="/speakers">Speakers</Link>
        </p>

        <div className="ps-head">
          {s.photoURL ? (
            <figure className="ps-head-figure">
              {/* A plain <img>: portraits come from any host, as on /speakers. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="ps-head-photo"
                src={s.photoURL}
                alt={s.name}
                width={s.photoWidth ?? 400}
                height={s.photoHeight ?? 400}
                fetchPriority="high"
              />
            </figure>
          ) : null}
          <div>
            <h1>{s.name}</h1>
            {role ? <p className="ps-role">{role}</p> : null}
            <p className="ps-spoke">Speaking at {ed}</p>
            {hasLinks ? (
              <p className="ps-links">
                {s.linkedin ? <LinkedIn href={s.linkedin} /> : null}
                {links.map((l) => (
                  <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
                    {l.label}
                  </a>
                ))}
              </p>
            ) : null}
          </div>
        </div>

        {s.bio?.trim() ? (
          <>
            <h2 className="ps-h2">Biography</h2>
            <div className="ps-bio">
              {paragraphs(s.bio).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </>
        ) : null}

        {s.talks.length ? (
          <>
            <h2 className="ps-h2">{s.talks.length === 1 ? 'Talk' : 'Talks'}</h2>
            <div className="ps-talks">
              {s.talks.map((t) => {
                const meta = talkMeta(t);
                return (
                  <div key={t.id} className="ps-talk">
                    <p className="ps-talk-title">
                      <Link href={`/agenda/${t.id}`}>{t.title}</Link>
                    </p>
                    {meta ? <p className="ps-talk-label">{meta}</p> : null}
                    {t.description?.trim() ? (
                      <div className="ps-talk-desc">
                        {paragraphs(t.description).map((p, i) => (
                          <p key={i}>{p}</p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        ) : null}

        <p className="ps-next">
          <Link href="/speakers">See all speakers</Link>
        </p>
      </div>
    </section>
  );
}
