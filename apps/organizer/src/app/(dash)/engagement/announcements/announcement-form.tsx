'use client';

import { startTransition, useActionState, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { AnnouncementEmailMode } from '@kgc/shared';
import { ConfirmCodeField } from '@/components/confirm-code';
import { SendProgress } from '@/components/send-progress';
import { CharCount, HelpTip } from '../../menu';
import { submitAnnouncementAction, type SendState } from './actions';

/** One choosable group, counted on the server from the attendee list. */
export interface AudienceOption {
  value: string;
  label: string;
  /** App accounts in it. */
  app: number;
  /** Addresses Email everyone would mail. */
  emailAll: number;
  /** Addresses Email only people without the app would mail. */
  emailNoApp: number;
}

export interface AudienceChoices {
  everyone: AudienceOption;
  tickets: AudienceOption[];
  categories: AudienceOption[];
  segments: { family: string; options: AudienceOption[] }[];
}

export interface DraftValues {
  id: string;
  title: string;
  body: string;
  recipients: 'everyone' | 'tickets' | 'categories' | 'segment';
  ticketTypes: string[];
  categoryIds: string[];
  segment: string;
  push: boolean;
  email: AnnouncementEmailMode;
}

type Kind = DraftValues['recipients'];

/**
 * Whova's "Start from scratch" compose modal, as an inline panel.
 *
 * The field order is theirs: Recipients, Subject, Body, Send options, When to
 * send. The three email options are Whova's own, because the distinction
 * between them ("attendees without the app will only get an email") is the
 * part organizers reason about.
 *
 * The count beside the recipients is worked out on the server from the same
 * attendee rows the send uses, and the send counts again when it goes out, so
 * a scheduled announcement reaches whoever is in the group at that moment.
 * Ticket types and categories are one per person, so ticking several adds
 * their counts up exactly.
 */
export function AnnouncementForm({
  choices,
  draft,
  emailReady,
}: {
  choices: AudienceChoices;
  draft?: DraftValues;
  emailReady: boolean;
}) {
  const [state, action, pending] = useActionState<SendState, FormData>(submitAnnouncementAction, {});
  const [kind, setKind] = useState<Kind>(draft?.recipients ?? 'everyone');
  const [tickets, setTickets] = useState<string[]>(draft?.ticketTypes ?? []);
  const [cats, setCats] = useState<string[]>(draft?.categoryIds ?? []);
  const [segment, setSegment] = useState<string>(draft?.segment ?? '');
  const [email, setEmail] = useState<AnnouncementEmailMode>(draft?.email ?? 'none');
  const [when, setWhen] = useState<'now' | 'schedule'>('now');
  const [round, setRound] = useState(0);

  // React resets a form after its action returns, which put the radios back to
  // their first option while the state above still said otherwise, and threw
  // away a subject and body the organizer had to fix and send again. So the
  // form submits by hand, keeps every field on an error or a draft save, and
  // starts over only once the announcement has gone out or been scheduled.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(fd));
  };
  useEffect(() => {
    if (!state.done) return;
    setKind('everyone');
    setTickets([]);
    setCats([]);
    setSegment('');
    setEmail('none');
    setWhen('now');
    setRound((r) => r + 1);
  }, [state]);

  const allSegments = useMemo(() => choices.segments.flatMap((f) => f.options), [choices.segments]);

  const reach = useMemo(() => {
    const sum = (opts: AudienceOption[]) =>
      opts.reduce(
        (a, o) => ({ app: a.app + o.app, emailAll: a.emailAll + o.emailAll, emailNoApp: a.emailNoApp + o.emailNoApp }),
        { app: 0, emailAll: 0, emailNoApp: 0 },
      );
    if (kind === 'everyone') return { ...choices.everyone, label: choices.everyone.label };
    if (kind === 'tickets') {
      const picked = choices.tickets.filter((o) => tickets.includes(o.value));
      return { ...sum(picked), label: picked.length ? `Ticket: ${picked.map((o) => o.label).join(', ')}` : '' };
    }
    if (kind === 'categories') {
      const picked = choices.categories.filter((o) => cats.includes(o.value));
      return { ...sum(picked), label: picked.length ? `Category: ${picked.map((o) => o.label).join(', ')}` : '' };
    }
    const seg = allSegments.find((o) => o.value === segment);
    return seg ? { ...seg, label: `Segment: ${seg.label}` } : { app: 0, emailAll: 0, emailNoApp: 0, label: '' };
  }, [kind, tickets, cats, segment, choices, allSegments]);

  const emailCount = email === 'all' ? reach.emailAll : email === 'no-app' ? reach.emailNoApp : 0;
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const draftId = state.done ? undefined : (state.id ?? draft?.id);

  return (
    <form key={round} onSubmit={submit}>
      {draftId ? <input type="hidden" name="draftId" value={draftId} /> : null}
      <input type="hidden" name="audienceLabel" value={reach.label} />

      <div className="whova-form-group">
        <div className="whova-form-label">
          <span>Recipients</span>
          <span className="whova-form-label-suffix">*</span>
          <HelpTip>
            Everyone sees it in the announcements list. A smaller group sees it in the app only
            if they are in the group when it is sent.
          </HelpTip>
        </div>
        <div className="whova-radio-group">
          {(
            [
              ['everyone', `Everyone in the app (${choices.everyone.app})`],
              ['tickets', 'By ticket type'],
              ['categories', 'By attendee category'],
              ['segment', 'By segment'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="whova-radio-label">
              <input
                className="whova-radio-input"
                type="radio"
                name="recipients"
                value={value}
                checked={kind === value}
                onChange={() => setKind(value)}
                disabled={value === 'categories' && choices.categories.length === 0}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {kind === 'tickets' ? (
          <div className="whova-checkbox-group" style={{ marginTop: 8, paddingLeft: 24 }}>
            {choices.tickets.length === 0 ? <p className="muted">Nobody holds a ticket yet.</p> : null}
            {choices.tickets.map((o) => (
              <label key={o.value} className="whova-checkbox-label">
                <input
                  className="whova-checkbox-input"
                  type="checkbox"
                  name="ticketType"
                  value={o.value}
                  checked={tickets.includes(o.value)}
                  onChange={() => setTickets(toggle(tickets, o.value))}
                />
                <span>
                  {o.label} ({o.app} in the app)
                </span>
              </label>
            ))}
          </div>
        ) : null}

        {kind === 'categories' ? (
          <div className="whova-checkbox-group" style={{ marginTop: 8, paddingLeft: 24 }}>
            {choices.categories.map((o) => (
              <label key={o.value} className="whova-checkbox-label">
                <input
                  className="whova-checkbox-input"
                  type="checkbox"
                  name="categoryId"
                  value={o.value}
                  checked={cats.includes(o.value)}
                  onChange={() => setCats(toggle(cats, o.value))}
                />
                <span>
                  {o.label} ({o.app} in the app)
                </span>
              </label>
            ))}
          </div>
        ) : null}

        {kind === 'segment' ? (
          <div style={{ marginTop: 8, paddingLeft: 24 }}>
            <select
              name="segment"
              className="whova-text-input"
              value={segment}
              onChange={(e) => setSegment(e.target.value)}
              aria-label="Segment"
              style={{ maxWidth: 420 }}
            >
              <option value="">Choose a segment…</option>
              {choices.segments.map((f) => (
                <optgroup key={f.family} label={f.family}>
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label} ({o.app} in the app)
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        ) : null}

        {kind !== 'everyone' ? (
          <p className="whova-form-description" style={{ marginTop: 8 }}>
            {reach.label
              ? `${reach.app} ${reach.app === 1 ? 'person' : 'people'} will see it in the app.`
              : 'Choose who receives it.'}
          </p>
        ) : null}
      </div>

      <div className="whova-form-group">
        <div className="whova-form-label">
          <label htmlFor="title">Subject</label>
          <span className="whova-form-label-suffix">*</span>
        </div>
        <input
          id="title"
          name="title"
          className="whova-text-input"
          placeholder="Enter subject"
          required
          maxLength={120}
          defaultValue={draft?.title}
        />
        <CharCount id="title" max={120} />
      </div>

      <div className="whova-form-group">
        <div className="whova-form-label">
          <label htmlFor="body">Body</label>
          <span className="whova-form-label-suffix">*</span>
        </div>
        <textarea
          id="body"
          name="body"
          className="whova-text-input"
          rows={6}
          required
          maxLength={2000}
          defaultValue={draft?.body}
        />
        <CharCount id="body" max={2000} />
      </div>

      <div className="whova-form-group">
        <div className="whova-form-label">
          <span>Send options</span>
          <span className="whova-form-label-suffix">*</span>
        </div>
        <div className="whova-checkbox-group">
          <div>
            <label className="whova-checkbox-label">
              <input className="whova-checkbox-input" type="checkbox" name="push" defaultChecked={draft?.push} />
              <span>Also send as a push notification</span>
            </label>
            <div className="whova-checkbox-description">
              Reaches phones that have notifications on. Without it the announcement is still in the
              app the next time they open it.
            </div>
          </div>
        </div>
        <div className="whova-radio-group" style={{ marginTop: 10 }}>
          {(
            [
              ['none', 'Do not email'],
              ['all', `Email everyone in the audience${reach.label ? ` (${reach.emailAll})` : ''}`],
              [
                'no-app',
                `Email only attendees who have not opened the app${reach.label ? ` (${reach.emailNoApp})` : ''}`,
              ],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="whova-radio-label">
              <input
                className="whova-radio-input"
                type="radio"
                name="email"
                value={value}
                checked={email === value}
                onChange={() => setEmail(value)}
                disabled={value !== 'none' && !emailReady}
              />
              <span>{label}</span>
            </label>
          ))}
          {!emailReady ? (
            <div className="whova-radio-description">Email is off: no email provider is set up here.</div>
          ) : null}
        </div>
      </div>

      <div className="whova-form-group">
        <div className="whova-form-label">
          <span>When to send</span>
          <span className="whova-form-label-suffix">*</span>
        </div>
        <div className="whova-radio-group">
          <label className="whova-radio-label">
            <input
              className="whova-radio-input"
              type="radio"
              name="when"
              value="now"
              checked={when === 'now'}
              onChange={() => setWhen('now')}
            />
            <span>Send now</span>
          </label>
          <label className="whova-radio-label">
            <input
              className="whova-radio-input"
              type="radio"
              name="when"
              value="schedule"
              checked={when === 'schedule'}
              onChange={() => setWhen('schedule')}
            />
            <span>Schedule</span>
          </label>
        </div>
        {when === 'schedule' ? (
          <div style={{ alignItems: 'center', display: 'flex', gap: 8, marginTop: 8, paddingLeft: 24 }}>
            <input
              type="datetime-local"
              name="sendAt"
              className="whova-text-input"
              aria-label="Send at"
              style={{ maxWidth: 240 }}
              required
            />
            <span className="muted">New York time (the event&rsquo;s time zone)</span>
          </div>
        ) : null}
      </div>

      {emailCount > 0 ? <ConfirmCodeField /> : null}

      <div className="whova-form-group">
        <label className="whova-checkbox-label">
          <input className="whova-checkbox-input" type="checkbox" name="confirm" />
          <span>
            I understand this {kind === 'everyone' ? 'reaches every attendee' : 'reaches everyone in this group'}
            {emailCount > 0 ? ` and emails ${emailCount} ${emailCount === 1 ? 'person' : 'people'}` : ''}, and
            cannot be recalled.
          </span>
        </label>
      </div>

      {state.error ? <p className="whova-form-error-message">{state.error}</p> : null}
      {state.ok ? <p style={{ color: 'var(--success)', fontSize: 14 }}>{state.message}</p> : null}
      {state.pushNote ? <p className="whova-form-description">{state.pushNote}</p> : null}
      {state.campaignId ? <SendProgress campaignId={state.campaignId} /> : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="submit" name="intent" value="send" className="whova-btn-main primary" disabled={pending}>
          {pending ? 'Working…' : when === 'schedule' ? 'Schedule' : 'Send'}
        </button>
        <button type="submit" name="intent" value="draft" formNoValidate className="whova-btn-main secondary" disabled={pending}>
          Save draft
        </button>
        {emailReady ? (
          <button type="submit" name="intent" value="test" formNoValidate className="whova-btn-main secondary" disabled={pending}>
            Email me a test
          </button>
        ) : null}
      </div>
    </form>
  );
}
