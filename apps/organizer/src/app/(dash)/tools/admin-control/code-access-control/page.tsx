import Link from 'next/link';
import { requireOrganizer } from '@/lib/auth';
import { SETTINGS_KEYS, readSettings } from '@/lib/settings';
import { dayOfInstant } from '@/lib/time';
import { SettingsReach } from '../../../settings-reach';
import { PageHeader, Panel } from '../../../ui';
import { CodeAccessForm } from '../access-form';

export const dynamic = 'force-dynamic';

/**
 * Tools › Admin Control › Code Access Control.
 *
 * ── The app asks for the code. It is not what lets anybody in ───────────────
 *
 * The gate is the `registered` custom claim, which `firestore.rules` reads on
 * every request. A purchase on the website stamps it when the order is paid
 * (`apps/web/src/lib/app-account-core.ts`), and every app sign-in stamps it when
 * it is missing (`ensureAppAccount` in `scripts/src/lib/app-sign-in.ts`), for any
 * proven address, ticket or not (T477). So comps, hand-adds and imports, which
 * write only a registration, need no step by the team either (T609).
 *
 * So the app prompts for it once, at first sign-in, and records the answer on
 * the attendee's own profile; `firestore.rules` does not read the code and must
 * not be made to. That split is the honest one: the prompt is a front door on a
 * building whose locks are elsewhere, and it is worth having for the reason a
 * front door is — it is the thing an organizer reads out from the stage.
 */
export default async function CodeAccessControlPage() {
  await requireOrganizer();
  const s = await readSettings(SETTINGS_KEYS.access);

  return (
    <>
      <PageHeader
        title="Code Access Control"
        info={
          <>
            <strong>The event code is not what lets people in</strong>
            <p>
              Anybody who signs in can open the app, with or without a ticket. When the code is
              required, the app asks for it once, after the first sign-in. It is a welcome step
              rather than a lock.
            </p>
            <p>
              Nothing else checks the code. Treat it as something you announce, not as a password.
            </p>
          </>
        }
        links={[
          <Link key="p" href="/tools/admin-control/post-event-access-duration">
            Post Event Access
          </Link>,
        ]}
      />

      <Panel>
        {/*
          No panel heading. It said "Event code" directly above a field
          labelled "Event code", and the field label is the one that has to
          stay: it names the input for anybody reading with a screen reader.
        */}
        <CodeAccessForm
          eventCode={s.eventCode}
          codeRequired={s.codeRequired}
          version={s.updatedAt ? Date.parse(s.updatedAt) : 0}
        />
        {s.updatedBy && (
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            Last changed by {s.updatedBy}
            {s.updatedAt ? ` on ${dayOfInstant(s.updatedAt)}` : ''}.
          </p>
        )}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>How an attendee gets in</h2>
        <ol className="muted" style={{ fontSize: 13, lineHeight: 1.8, paddingLeft: 18, marginBottom: 0 }}>
          <li>
            They go on the attendee list: they buy a ticket, get a complimentary pass, or are added
            by hand or imported.
          </li>
          <li>
            They sign in to the app with the email address on their ticket, using a six-digit code we
            email them, Google or Apple.
          </li>
          <li>
            The app opens for them straight away, or once they type the event code if it is required.
          </li>
        </ol>
        <p className="muted" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
          Access is automatic, so there is nothing for the team to do. Somebody without a ticket can
          sign in too, but has no badge and is not on the attendee list.
        </p>
      </Panel>

      <SettingsReach
        bag={SETTINGS_KEYS.access}
        fields={['eventCode', 'codeRequired']}
        style={{ marginTop: 16 }}
      />
    </>
  );
}
