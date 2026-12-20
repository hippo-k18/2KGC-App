import Link from 'next/link';
import type { ReactNode } from 'react';
import type { TicketAudience } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { listTicketTypes } from '@/lib/commerce';
import { answerSummary, getForm } from '@/lib/question-forms';
import { dayOfInstant } from '@/lib/time';
import {
  Banner,
  GapPanel,
  NotInputted,
  PageHeader,
  Panel,
  ProgressBar,
  StatTiles,
  Table,
  Tag,
} from '../ui';
import { deleteQuestionAction, moveQuestionAction, toggleFormAction } from './question-form-actions';
import { QuestionEditor } from './question-form-editor';
import { ConfirmButton } from '../form';

/**
 * Question Forms, for one audience.
 *
 * Whova ships three — 1.2 for attendees, 2.2 for exhibitors, and an unnumbered
 * one for sponsors — and they are the same editor over
 * `questionForms/{audience}`.
 *
 * ── What this screen used to say, and why it is worth recording ────────────
 *
 * The attendee version was an honest gap note explaining that hosted Stripe
 * Checkout supports three custom fields, text and dropdown only, and that
 * asking anything real meant a form on our own page before the redirect. That
 * was correct, and it is what got built: the form renders on `/tickets`, the
 * answers go into `pendingAnswers` keyed by a reference the checkout carries,
 * and the webhook copies them onto the registration once the payment confirms.
 *
 * ── Answers live on the registration, never on the order ───────────────────
 *
 * A dietary requirement belongs to the person. It survives a transferred
 * ticket, it is still true if the order is refunded and re-bought, and it must
 * not be readable by anything querying orders — an `orders` list is the entire
 * buyer database in one query. Putting answers on the order because that is
 * where the form posted is the mistake the old gap note named, and it is not
 * made here.
 *
 * ── The distribution is the deliverable, not the count ─────────────────────
 *
 * "184 people answered" is not actionable. "23 vegetarian, 4 gluten-free, 2
 * kosher" is the number the caterer needs, and it is why this screen tallies
 * rather than offering an export button.
 */
export async function QuestionFormScreen({
  audience,
  title,
  links,
  intro,
  searchParams,
}: {
  audience: TicketAudience;
  title: string;
  links?: ReactNode[];
  /** Audience-specific paragraph above the editor. */
  intro?: ReactNode;
  searchParams: Promise<{ edit?: string }>;
}) {
  await requireOrganizer();

  const { edit } = await searchParams;
  const [form, allTiers] = await Promise.all([getForm(audience), listTicketTypes()]);
  const editing = edit ? form.fields.find((f) => f.id === edit) : undefined;
  const tiers = allTiers.filter((t) => t.audience === audience);
  const tierName = new Map(allTiers.map((t) => [t.id, t.name]));

  const summary = await answerSummary(form.fields);

  /**
   * The questions a later one can be made to depend on.
   *
   * A choice or a tick box, at the top level, and never the question being
   * edited — a chain of conditions is refused by the shared validator and this
   * is the same rule, made before the organizer can pick something invalid.
   * A tick box offers one answer, `true`, shown as "ticked".
   */
  const parents = form.fields
    .filter(
      (f) =>
        f.id !== editing?.id &&
        !f.showIf &&
        (f.kind === 'choice' || f.kind === 'multi-choice' || f.kind === 'checkbox' || f.kind === 'consent'),
    )
    .map((f) => ({
      id: f.id,
      prompt: f.prompt,
      answers: f.kind === 'checkbox' || f.kind === 'consent' ? ['true'] : (f.options ?? []),
    }))
    .filter((p) => p.answers.length > 0);

  const promptOf = new Map(form.fields.map((f) => [f.id, f.prompt]));

  return (
    <>
      <PageHeader
        title={title}
        info={
          <>
            <strong>Answers are kept with the person</strong>
            <p>
              The buyer answers these questions on the ticket page before paying. The answers are
              saved on their registration and appear in the attendee export.
            </p>
          </>
        }
        tags={
          form.active ? (
            <Tag color="green" fill="outline">
              asked at checkout
            </Tag>
          ) : (
            <Tag color="grey">not asked</Tag>
          )
        }
        links={[
          <Link key="a" href="/attendees/manage-attendees/analytics-and-exports">
            Analytics &amp; Exports
          </Link>,
          <Link key="t" href="/tickets/ticket-setup/1-1-create-tickets">
            Create & Edit Tickets
          </Link>,
          ...(links ?? []),
        ]}
      />

      {form.fields.length > 0 && !form.active && (
        <Banner kind="warning">
          <strong>
            These {form.fields.length} questions are switched off, so nobody is being asked
            anything.
          </strong>{' '}
          Turn the form on below when the questions are ready.
        </Banner>
      )}

      <StatTiles
        tiles={[
          { label: 'Questions', value: form.fields.length, sub: form.active ? 'live' : 'not asked' },
          {
            label: 'Registrations answered',
            value: summary.answered,
            sub: `of ${summary.total}`,
          },
          { label: 'Ticket types', value: tiers.length, sub: `for ${audience}s` },
          {
            label: 'Kept answers',
            value: summary.orphaned.reduce((n, o) => n + o.count, 0),
            sub: summary.orphaned.length ? 'from removed questions' : 'none',
          },
        ]}
      />

      <Panel>
        <div style={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>The form</h2>
          {/*
            A POST, not a link. Switching the form on changes what every buyer
            is asked from the next request onward, and a GET that does that is
            one prefetch away from happening by accident.
          */}
          <form action={toggleFormAction}>
            <input type="hidden" name="audience" value={audience} />
            <input type="hidden" name="active" value={form.active ? '0' : '1'} />
            <button
              type="submit"
              className={form.active ? 'whova-btn-main secondary' : 'whova-btn-main'}
              disabled={form.fields.length === 0}
            >
              {form.active ? 'Stop asking' : 'Start asking'}
            </button>
          </form>
        </div>

        <Table
          stackSm
          cols={[
            { key: 'q', label: 'Question', className: 'cell-fill' },
            { key: 'k', label: 'Type', className: 'cell-sm' },
            { key: 't', label: 'Asked of', className: 'cell-md' },
            { key: 'a', label: 'Answers', className: 'cell-md' },
            { key: 'x', label: '', className: 'cell-sm' },
          ]}
          rowKeys={form.fields.map((f) => f.id)}
          rows={form.fields.map((f, i) => {
            const stats = summary.perField[f.id];
            return [
              <div key="q">
                <div>
                  {f.prompt}
                  {f.required ? (
                    <>
                      {' '}
                      <Tag color="orange" small>
                        required
                      </Tag>
                    </>
                  ) : null}
                </div>
                {/*
                  The field's own id used to print here. It is the key answers
                  are stored under and it never changes, which makes it useful
                  to us and meaningless to an organizer — who reads the question
                  by its wording, one line up.
                */}
                {f.helpText ? (
                  <div className="muted" style={{ fontSize: 11 }}>
                    {f.helpText}
                  </div>
                ) : null}
                {/*
                  A sub-question says what reveals it, on its own row. An
                  organizer reading down the list otherwise has no way to tell
                  that a question is asked of some people and not others.
                */}
                {f.showIf ? (
                  <div className="muted" style={{ fontSize: 11 }}>
                    Shown when “{promptOf.get(f.showIf.fieldId) ?? f.showIf.fieldId}” is{' '}
                    {f.showIf.equals === 'true' ? 'ticked' : `“${f.showIf.equals}”`}
                    {promptOf.has(f.showIf.fieldId) ? '' : ' · that question is no longer on the form'}
                  </div>
                ) : null}
              </div>,

              <span key="k" style={{ fontSize: 12 }}>
                {f.kind}
                {f.options?.length ? (
                  <div className="muted" style={{ fontSize: 11 }}>
                    {f.options.length} options
                  </div>
                ) : null}
              </span>,

              <span key="t" style={{ fontSize: 12 }}>
                {f.ticketTypeIds?.length ? (
                  f.ticketTypeIds.map((id) => tierName.get(id) ?? id).join(', ')
                ) : (
                  <span className="muted">everybody</span>
                )}
              </span>,

              <div key="a">
                {stats ? (
                  <>
                    <div style={{ fontSize: 13 }}>{stats.count}</div>
                    {stats.values.length > 0 ? (
                      <div className="muted" style={{ fontSize: 11 }}>
                        {stats.values
                          .slice(0, 4)
                          .map((v) => `${v.value} ${v.count}`)
                          .join(' · ')}
                        {stats.values.length > 4 ? ` · +${stats.values.length - 4} more` : ''}
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 11 }}>
                        free text, not tallied
                      </div>
                    )}
                    {summary.answered > 0 && (
                      <ProgressBar pct={Math.min(100, (stats.count / summary.answered) * 100)} />
                    )}
                  </>
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>
                    none yet
                  </span>
                )}
              </div>,

              <div
                key="x"
                className="row-actions-col"
                style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
              >
                {/*
                  The hash is the fix, not decoration. The editor is the last
                  panel on the screen, under the whole question list and its
                  answer summaries, so a plain `?edit=` reloaded the page at the
                  top and opened the form 3,200px below the fold on a phone.
                  Tapping Edit looked like it had done nothing at all.
                */}
                <Link href={`?edit=${f.id}#question-editor`} style={{ fontSize: 12 }}>
                  Edit
                </Link>
                {i > 0 && (
                  <form action={moveQuestionAction}>
                    <input type="hidden" name="audience" value={audience} />
                    <input type="hidden" name="id" value={f.id} />
                    <input type="hidden" name="direction" value="up" />
                    <button type="submit" className="linkish">
                      Move up
                    </button>
                  </form>
                )}
                {/* Buyers stop being asked on the next checkout, so it asks first (T262). */}
                <ConfirmButton
                  action={deleteQuestionAction}
                  label="Remove"
                  confirmLabel="Remove question"
                  hidden={{ audience, id: f.id }}
                >
                  “{f.prompt}” is no longer asked at checkout. Answers already given are kept.
                </ConfirmButton>
              </div>,
            ];
          })}
          empty={<NotInputted what="questions" compact />}
        />

        {/*
          The counts above answer "how many vegetarians". This answers "which
          people", which is the one a caterer's seating plan and an accessibility
          coordinator both need, and it is a column per question rather than a
          row per answer for exactly that reason.
        */}
        {summary.answered > 0 && (
          <p style={{ marginBottom: 0, marginTop: 12 }}>
            <a
              href="/export/registration-answers"
              className="whova-btn-main secondary small"
              download
            >
              Download answers
            </a>
            <span className="muted" style={{ fontSize: 12, marginLeft: 10 }}>
              One row per person, one column per question.
            </span>
          </p>
        )}

        {form.updatedAt && (
          <p className="muted" style={{ fontSize: 12, marginBottom: 0, marginTop: 10 }}>
            Last changed {dayOfInstant(form.updatedAt)}
            {form.updatedBy ? ` by ${form.updatedBy}` : ''}.
          </p>
        )}
      </Panel>

      {summary.orphaned.length > 0 && (
        <Panel style={{ marginTop: 16 }}>
          <h2 style={{ fontSize: 15, marginTop: 0 }}>Answers to questions you removed</h2>
          <p className="body-2" style={{ marginTop: 0 }}>
            Removing a question does <strong>not</strong> delete the answers already given to it.
            They are still on the registrations.
          </p>
          <Table
            cols={[
              { key: 'i', label: 'Removed question', className: 'cell-md' },
              { key: 'c', label: 'Registrations', className: 'cell-sm' },
              { key: 'n', label: '', className: 'cell-fill' },
            ]}
            rows={summary.orphaned.map((o) => [
              // The wording went with the question; its key is all that is left to name it by.
              <span key="i">{o.id}</span>,
              o.count,
              <span key="n" className="muted" style={{ fontSize: 12 }}>
                Add the question again with the same wording to reconnect these answers.
              </span>,
            ])}
          />
        </Panel>
      )}

      <Panel id="question-editor" style={{ marginTop: 16, scrollMarginTop: 12 }}>
        <div style={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>
            {editing ? `Edit “${editing.prompt}”` : 'Add a question'}
          </h2>
          {editing && (
            <Link href="?" style={{ fontSize: 12 }}>
              Cancel
            </Link>
          )}
        </div>
        {!editing && intro}
        {/*
          Keyed by the field being edited, so React rebuilds the form rather than
          reusing the previous one's state. Without this, clicking Edit on a
          second question leaves the first one's answer type and options in the
          controlled inputs — and saving would write them.
        */}
        <QuestionEditor
          key={editing?.id ?? 'new'}
          audience={audience}
          editing={editing}
          tiers={tiers.map((t) => ({ id: t.id, name: t.name }))}
          parents={parents}
        />
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>Conditions go one level deep.</strong> A question can depend on one earlier
            answer. A sub-question of a sub-question is refused: a form whose author cannot see
            what any given person will be asked is a form nobody can check.
          </li>
          <li>
            <strong>No file-upload question.</strong> An exhibitor logo is the one people always
            want to send. That needs Storage, a size and type check, and a rule letting an
            unauthenticated buyer write exactly once — it is blocker 3 in{' '}
            <code>ROADMAP.md</code>.
          </li>
          <li>
            <strong>Answers are not editable after purchase.</strong> Whova&rsquo;s organizers use
            that constantly, to fix a misspelled company name before the badge prints. The data is
            on the registration and nothing on the attendee screen edits it yet.
          </li>
          <li>
            <strong>Nothing prunes <code>pendingAnswers</code>.</strong> An abandoned checkout
            leaves a row holding somebody&rsquo;s dietary note. It carries an{' '}
            <code>expiresAt</code> and no scheduled job reads it, because deleting on a schedule
            needs Cloud Functions and the project is on Spark.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
