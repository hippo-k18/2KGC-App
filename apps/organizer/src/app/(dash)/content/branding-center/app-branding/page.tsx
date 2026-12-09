import Link from 'next/link';
import { resolveAppContentSources } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { SETTINGS_KEYS, readSettings } from '@/lib/settings';
import { isUploadedImageUrl } from '@/lib/uploads';
import { SettingsReach } from '../../../settings-reach';
import { GapPanel, PageHeader, Panel } from '../../../ui';
import { AppContentForm, DemoConferenceForm } from '../app-content-form';
import { AppBrandingForm } from '../branding-forms';

export const dynamic = 'force-dynamic';

/**
 * Content › Branding Center › App Branding.
 *
 * Everything on this form has a reader. The website's root layout turns the two
 * colours into its navy and highlight custom properties and shows the logo and
 * banner; the app's `useTheme()` lays the brand colour over its header, tint
 * and accent, and its sign-in and Home screens show the logo, tagline, support
 * address and banner. Both keep their built-in look for any field left empty.
 *
 * `SETTINGS_REGISTER.branding` in `@kgc/shared` is the per-field record of
 * that, and the reach table below is rendered from it.
 *
 * The App content card below it (T503) writes `settings/appContent`: Sample,
 * Auto or Real for each section of the app. It sits here because this is the
 * page that already holds the app's settings. So does the Demo Conference card
 * (T522), which writes `settings/branding.hideDemoConference`.
 */
export default async function AppBrandingPage() {
  await requireOrganizer();

  const [s, content] = await Promise.all([
    readSettings(SETTINGS_KEYS.branding),
    readSettings(SETTINGS_KEYS.appContent),
  ]);

  return (
    <>
      <PageHeader
        title="App Branding"
        info={
          <>
            <strong>Branding</strong>
            <p>
              Colours, logo, banner, tagline and support address. The website and the attendee app
              use what is saved here.
            </p>
          </>
        }
        links={[
          <Link key="b" href="/content/basics">
            Basics
          </Link>,
          <Link key="u" href="/content/branding-center/branded-event-url">
            Branded Event URL
          </Link>,
        ]}
      />

      <Panel>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Branding</h2>
        <AppBrandingForm
          brandColor={s.brandColor}
          accentColor={s.accentColor}
          tagline={s.tagline}
          supportEmail={s.supportEmail}
          hashtag={s.hashtag}
          logoUrl={s.logoUrl}
          bannerUrl={s.bannerUrl}
          logoIsLink={Boolean(s.logoUrl) && !isUploadedImageUrl(s.logoUrl)}
          bannerIsLink={Boolean(s.bannerUrl) && !isUploadedImageUrl(s.bannerUrl)}
        />
        {s.updatedBy && (
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            Last changed by {s.updatedBy}
            {s.updatedAt ? ` on ${s.updatedAt.slice(0, 10)}` : ''}.
          </p>
        )}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 id="app-content" style={{ fontSize: 15, marginTop: 0 }}>
          App content
        </h2>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          Choose what each section of the attendee app shows. Sample shows the built-in sample
          content only. Auto shows real data once there is any. Real never shows sample content.
          Community is the exception: new posts always show, at the top, with any sample topics
          below them. The app labels sample content as such.
        </p>
        <AppContentForm sources={resolveAppContentSources(content.sources)} />
        {content.updatedBy && (
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            Last changed by {content.updatedBy}
            {content.updatedAt ? ` on ${content.updatedAt.slice(0, 10)}` : ''}.
          </p>
        )}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 id="demo-conference" style={{ fontSize: 15, marginTop: 0 }}>
          Demo Conference
        </h2>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          The app opens on a choice between KGC 2027 and the Demo Conference. Tick this to remove the
          Demo Conference from that choice. It takes effect without a new app build.
        </p>
        <DemoConferenceForm hidden={s.hideDemoConference === true} />
      </Panel>

      <SettingsReach
        bag={SETTINGS_KEYS.branding}
        fields={['brandColor', 'accentColor', 'tagline', 'supportEmail', 'hashtag', 'logoUrl', 'bannerUrl']}
        style={{ marginTop: 16 }}
      />

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>A preview.</strong> A phone mock-up here would have to fake it, and a mock-up
            of a change that does not happen is the worst version of this screen available.
          </li>
          <li>
            <strong>Email colours.</strong> Emails keep their built-in header colour.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
