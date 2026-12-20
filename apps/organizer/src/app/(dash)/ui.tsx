import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { gapNotesVisible } from '@/lib/gap-notes';

/**
 * The page furniture every Whova screen repeats.
 *
 * Whova's content area is not free-form: it is a white card whose top 4px is an
 * interactive-blue rule, then a 24px header holding the feature name at 24/500
 * with a right-aligned action group, then a link row, then the body. Sixty-odd
 * screens share it, so it is a component here rather than sixty copies.
 *
 * `PageHeader` deliberately takes `links` as a separate slot from `actions`:
 * Whova puts secondary navigation ("Watch tutorial", "Learn more") on the lower
 * line as plain links separated by a thin vertical bar, and primary actions on
 * the upper line as buttons. Collapsing the two loses the distinction that makes
 * the header readable at a glance.
 *
 * ── The form controls are next door, in `form.tsx` ──────────────────────────
 *
 * Everything in this file shows data; nothing in it writes any. `Field`,
 * `Select`, `Textarea`, `DateTimeField`, `MoneyField`, `CheckboxField`,
 * `FieldSet`, `FormGrid`, `FormActions`, `SubmitButton`, `FormBanner`, `Modal`,
 * `ConfirmButton` and the shared `FormState` live in `./form`.
 *
 * A separate module rather than more of this one, and not re-exported from
 * here, because this file has to stay usable from a Server Component:
 * `GapPanel`, `GapTag` and `NotBuilt` read `process.env.SHOW_GAP_NOTES`, which
 * Next replaces with `undefined` in a browser bundle. A `'use client'`
 * directive here — or a re-export that pulls this module across the client
 * boundary — would make every gap note rendered through it disappear, silently
 * and in the one direction nobody checks. Import from `./form` inside a form
 * component, and from here everywhere else.
 */

/** Row actions are text links; this gives them a finger-sized box. */
export const ROW_ACTION = {
  alignItems: 'center',
  display: 'inline-flex',
  fontSize: 12,
  minHeight: 32,
  padding: '0 6px',
} as const;

export function PageHeader({
  title,
  info,
  tags,
  actions,
  links,
}: {
  title: string;
  /**
   * The screen's caveats, shown behind a hover "i" beside the feature name.
   *
   * This is where a limitation belongs. A caveat that is true but not urgent —
   * "the switches below are saved and not enforced", "there is no kiosk mode" —
   * used to be a full-width `Banner`, so an organizer read a paragraph about
   * what the software does not do before reaching the thing it does, on nearly
   * every screen. Behind the `i` it costs no vertical space, stays one hover
   * away, and is still in the DOM for anyone reading with a screen reader.
   *
   * A `Banner` is still right for something the organizer must act on *now* —
   * an export that carries personal data, an unsaved change, a closed call.
   * The test is whether it changes what they do in the next minute.
   */
  info?: ReactNode;
  tags?: ReactNode;
  actions?: ReactNode;
  links?: ReactNode[];
}) {
  return (
    <div className="whova-header">
      <div className="whova-header__blue-bar" />
      <div className="whova-header__container">
        <div className="whova-header__top">
          <span className="whova-header__feature">
            {title}
            {info ? <InfoTip>{info}</InfoTip> : null}
          </span>
          {tags ? <span className="whova-header__tag-group">{tags}</span> : null}
          {actions ? <span className="whova-header__action-group">{actions}</span> : null}
        </div>
        {links && links.length > 0 ? (
          <div className="whova-header__bottom">
            <div className="whova-header__link-group">
              {links.map((l, i) => (
                <span key={i} style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                  {i > 0 ? <span className="whova-header__vertical-bar">|</span> : null}
                  {l}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Panel({
  children,
  id,
  style,
}: {
  children: ReactNode;
  /** An anchor target, for a link that has to land on this panel rather than the page. */
  id?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className="panel" id={id} style={style}>
      {children}
    </div>
  );
}

/** Whova's three stat tiles: uppercase letter-spaced label over a large numeral. */
export function StatTiles({ tiles }: { tiles: { label: string; value: ReactNode; sub?: string }[] }) {
  return (
    <div className="stat-tiles" style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
      {tiles.map((t) => (
        <div
          key={t.label}
          style={{
            background: 'var(--surface-alt)',
            border: '1px solid var(--hairline)',
            borderRadius: 4,
            flex: '1 1 160px',
            padding: '14px 16px',
          }}
        >
          <div
            className="stat-tile-label"
            style={{
              color: 'var(--muted)',
              // 11px here and 12 on a phone, where uppercase and letter-spaced
              // at 11 was the smallest thing on the screen. The phone size is
              // in `globals.css`, inside the `max-width: 767px` block: this
              // component is on 99 screens and the desktop dashboard does not
              // move for a legibility problem that only exists on a phone.
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.8px',
              textTransform: 'uppercase',
            }}
          >
            {t.label}
          </div>
          <div style={{ color: 'var(--ink)', fontSize: 28, fontWeight: 500, lineHeight: '34px' }}>
            {t.value}
          </div>
          {t.sub ? <div style={{ color: 'var(--faint)', fontSize: 12 }}>{t.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

export type Col = {
  key: string;
  label: ReactNode;
  className?: string;
  /**
   * When set, the header becomes a link that sets `?sort=<sortKey>` and toggles
   * `?dir=`. Sorting itself happens in the page's server component, because at
   * conference volumes the whole list is already in memory and a client-side
   * sort would mean shipping it twice.
   */
  sortKey?: string;
};

/**
 * A cell whose whole content is one address, and nothing else.
 *
 * Deliberately strict. `Email` inserts break points, which is right for an
 * address on its own and wrong inside a sentence, so a cell reading "Sent to
 * ada@example.com on Tuesday" is left alone. No spaces, one `@`, a dot after
 * it: that is the shape that pushes a stacked card off the screen.
 */
function looksLikeAddress(cell: ReactNode): cell is string {
  return typeof cell === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cell);
}

/**
 * Whova's table is flexbox, not `<table>` — `.whova-table-row` is a flex row and
 * the width classes (`cell-sm` 136px, `cell-md` 272px, `cell-fill` grow) are
 * fixed pixel min/max pairs rather than percentages. Reproduced literally,
 * including the semantic `role` attributes their markup omits.
 *
 * Because those widths are absolute, a table whose fixed columns sum past the
 * 850px content frame silently starves the `cell-fill` column down to nothing —
 * a Title column one character wide, which looks like a rendering bug rather
 * than a sizing one. Whova's answer is `.whova-table-wrapper.table-scroll`, so
 * that is the wrapper here, and `.cell-fill` carries a floor of its own.
 */
export function Table({
  cols,
  rows,
  empty,
  sort,
  stackSm = true,
  rowClassName,
  rowKeys,
}: {
  cols: Col[];
  rows: ReactNode[][];
  empty?: ReactNode;
  /**
   * A stable id per row, by index. Without it rows are keyed by position, so
   * state inside a row (an open confirm panel, a typed value) moves to the row
   * that takes its place when one is removed (T614). Pass it on any table whose
   * rows hold controls.
   */
  rowKeys?: readonly string[];
  /** An extra class for one row, by index: the form builder greys out its built-in rows. */
  rowClassName?: (index: number) => string | undefined;
  /**
   * Under 768px, lay each row out as a card: one cell per line with its column
   * name above it, so nothing in the row waits behind a sideways swipe. Wider
   * screens are untouched.
   *
   * On by default, and that default is the fix rather than a convenience. It
   * was opt-in for its first three rounds and roughly a third of the tables
   * opted in, which is the wrong third: the tables nobody remembered were the
   * ones whose last column is a sentence or whose row actions are the only way
   * to act on the row, and on a phone both sat off the right edge with nothing
   * on screen to say so. An author cannot be relied on to notice, because the
   * screen looks right on the laptop they are building it on.
   *
   * Pass `stackSm={false}` for a table that is genuinely a grid — a few short
   * numeric columns that read across — where a card per row is the worse shape.
   * A ledger of four lines becomes twenty, and a poll with four options becomes
   * a 700px block that says no more than the 120px one did. Those tables get
   * `read-across-sm` instead, which shrinks the columns to the frame rather
   * than letting them run off the right edge.
   */
  stackSm?: boolean;
  /** Current sort state plus the query string to build header links from. */
  sort?: { by?: string; dir?: 'asc' | 'desc'; baseParams: URLSearchParams };
}) {
  return (
    <div className="whova-table-wrapper">
      <div
        className={`whova-table${rows.length === 0 ? ' is-empty' : ''}${stackSm ? ' stack-rows-sm' : ' read-across-sm'}`}
        role="table"
      >
        <div className="whova-table-head" role="rowgroup">
          <div className="whova-table-row" role="row">
            {cols.map((c) => {
              const sortable = sort && c.sortKey;
              if (!sortable) {
                return (
                  <div
                    key={c.key}
                    className={`whova-table-header ${c.className ?? 'cell-fill'}`}
                    role="columnheader"
                  >
                    {c.label}
                  </div>
                );
              }
              const active = sort.by === c.sortKey;
              const nextDir = active && sort.dir === 'asc' ? 'desc' : 'asc';
              const q = new URLSearchParams(sort.baseParams);
              q.set('sort', c.sortKey!);
              q.set('dir', nextDir);
              q.delete('page');
              return (
                <div
                  key={c.key}
                  className={`whova-table-header sortable-header ${active ? 'sorted ' : ''}${c.className ?? 'cell-fill'}`}
                  role="columnheader"
                  aria-sort={active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none'}
                >
                  <Link
                    href={`?${q.toString()}`}
                    style={{ color: 'inherit', display: 'flex', textDecoration: 'none' }}
                  >
                    {c.label}
                    <span className="sort-glyph" aria-hidden="true">
                      {active ? (sort.dir === 'desc' ? '▼' : '▲') : '⇅'}
                    </span>
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
        <div className="whova-table-body" role="rowgroup">
          {rows.length === 0 ? (
            <div className="whova-empty-table">
              <div className="description">{empty ?? 'Nothing here yet'}</div>
            </div>
          ) : (
            rows.map((r, i) => (
              <div className={`whova-table-row${rowClassName?.(i) ? ` ${rowClassName(i)}` : ''}`} role="row" key={rowKeys?.[i] ?? i}>
                {r.map((cell, j) => (
                  <div
                    key={cols[j]?.key ?? j}
                    className={`whova-table-cell ${cols[j]?.className ?? 'cell-fill'}`}
                    role="cell"
                    data-label={typeof cols[j]?.label === 'string' ? cols[j].label : undefined}
                  >
                    {/*
                      A cell that is nothing but an address is wrapped here
                      rather than at the call site. `Email` was added as an
                      opt-in and reached ten of the places that needed it; the
                      ones it missed are the ones nobody thought of as an email
                      column — an actor, a buyer, a contact. A plain string is
                      unambiguous and costs one test per cell, so the table
                      does it and no author has to remember.
                    */}
                    {looksLikeAddress(cell) ? <Email address={cell} /> : cell}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Whova prints `Items 1–N of M` and four arrow buttons under every table,
 * right-aligned, outside the border. Ours now actually pages.
 *
 * The page number is a query parameter rather than component state, which is
 * both simpler on a server-rendered page and better behaved: "page 3 of the
 * attendee list" is a link you can send someone, and the browser back button
 * does what it looks like it does. Whova keeps it in React state and loses your
 * place on reload.
 */
export function Pagination({
  total,
  page,
  perPage,
  baseParams,
}: {
  total: number;
  page: number;
  perPage: number;
  /** Current query string minus `page`, so filters survive paging. */
  baseParams: URLSearchParams;
}) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const first = total === 0 ? 0 : (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, total);

  const href = (p: number) => {
    const q = new URLSearchParams(baseParams);
    if (p > 1) q.set('page', String(p));
    else q.delete('page');
    const s = q.toString();
    return s ? `?${s}` : '?';
  };

  const arrow = (glyph: string, target: number, disabled: boolean, label: string) =>
    disabled ? (
      <span key={glyph} className="pager-btn" aria-disabled="true" aria-label={label}>
        {glyph}
      </span>
    ) : (
      <Link key={glyph} className="pager-btn" href={href(target)} aria-label={label}>
        {glyph}
      </Link>
    );

  return (
    <div
      style={{
        alignItems: 'center',
        color: 'var(--muted)',
        display: 'flex',
        fontSize: 13,
        gap: 6,
        justifyContent: 'flex-end',
        marginTop: 10,
      }}
    >
      <span style={{ marginRight: 6 }}>
        Items {first}–{last} of {total}
      </span>
      {arrow('«', 1, page <= 1, 'First page')}
      {arrow('‹', page - 1, page <= 1, 'Previous page')}
      <span style={{ padding: '0 4px' }}>
        {page} / {pages}
      </span>
      {arrow('›', page + 1, page >= pages, 'Next page')}
      {arrow('»', pages, page >= pages, 'Last page')}
    </div>
  );
}

/**
 * Read `?page=` and slice. Kept beside `Pagination` so a screen cannot use one
 * without the other and end up rendering "1–25 of 300" over all 300 rows.
 */
export function paginate<T>(rows: T[], page: number, perPage: number): T[] {
  return rows.slice((page - 1) * perPage, page * perPage);
}

/**
 * A circled "i" that reveals its content on hover or keyboard focus.
 *
 * Pure CSS (see `globals.css`), because every screen that uses one is a Server
 * Component and a `useState` tooltip would pull the whole page across the client
 * boundary. `tabIndex={0}` plus `:focus-within` gives keyboard users the same
 * reveal, and the text is in the DOM unconditionally so a screen reader finds it
 * whether or not anyone hovers.
 *
 * `align="right"` flips the bubble to hang from the right edge, for an `i` close
 * enough to the viewport edge that a centred bubble would be clipped.
 */
export function InfoTip({
  children,
  label = 'More information',
  align = 'center',
}: {
  children: ReactNode;
  label?: string;
  align?: 'center' | 'right';
}) {
  return (
    <span
      className={`infotip${align === 'right' ? ' right' : ''}`}
      tabIndex={0}
      role="note"
      aria-label={label}
    >
      <span className="infotip__icon" aria-hidden="true">
        i
      </span>
      <span className="infotip__bubble">{children}</span>
    </span>
  );
}

/**
 * The one empty state this dashboard uses when a real collection is real and
 * empty.
 *
 * "No sessions yet", "Nothing here", "0 results" and "—" were all in use and all
 * meant the same thing, and two of them read as an error. One phrase, used
 * everywhere, means an organizer learns it once: nothing has been entered, the
 * screen is working, and the fix is to enter something.
 *
 * It never stands in for data that exists — a query that fails renders an error,
 * not this — and it never stands in for invented rows. There is no seeded
 * sample data anywhere in this dashboard on purpose.
 */
export function NotInputted({
  what,
  action,
  compact,
}: {
  /** What is missing, in the organizer's words: "sessions", "a sponsor logo". */
  what?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <EmptyState icon="◌" action={action} compact={compact}>
      <p className="empty-title">Nothing here yet</p>
      {what ? <p className="empty-sub">No {what} yet.</p> : null}
    </EmptyState>
  );
}

export function Banner({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'warning' | 'danger' | 'success';
  children: ReactNode;
}) {
  return (
    <div className={`whova-banner ${kind}`}>
      <div>{children}</div>
    </div>
  );
}

/**
 * The panel a screen uses to list what it does *not* do — "Not built here".
 *
 * A `Panel` that disappears when `SHOW_GAP_NOTES` is off, which is the default.
 * Gating it here rather than at each of the 126 call sites means the flag has
 * one definition and cannot be half-applied: a screen either renders its gap
 * note or renders nothing where it would have been, and no screen can be left
 * behind when the flag flips.
 *
 * The content stays in the source either way. It is the accurate remainder, and
 * deleting it to make the dashboard look finished would make the dashboard lie.
 *
 * See `lib/gap-notes.ts` for why the default is off.
 */
export function GapPanel({
  children,
  style,
}: {
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  if (!gapNotesVisible()) return null;
  return <Panel style={style}>{children}</Panel>;
}

/**
 * A page-header tag reading "not built", hidden by the same flag as `GapPanel`.
 *
 * Separate from `GapPanel` because it sits in a header's `tags` slot rather than
 * in the body, and a header with a stray empty tag renders a gap in the row.
 * Returning `null` removes the element entirely.
 */
export function GapTag({ children = 'not built' }: { children?: ReactNode }) {
  if (!gapNotesVisible()) return null;
  return <Tag color="grey">{children}</Tag>;
}

/**
 * The honest gap note.
 *
 * Whova has a screen here and we do not. A greyed-out table or a disabled button
 * implies "this half-works", which is worse than saying what is missing — so
 * this states what Whova does, what this repo would need, and roughly how big
 * that is, and it is deliberately styled as prose rather than as a broken
 * feature.
 *
 * Hidden by `SHOW_GAP_NOTES` along with `GapPanel`, for the same reason: it is
 * written for whoever is building this, not for the room being shown it.
 */
export function NotBuilt({
  whova,
  needs,
  size,
  refs,
}: {
  whova: string;
  needs: string;
  size?: string;
  refs?: string;
}) {
  if (!gapNotesVisible()) return null;
  return (
    <Panel>
      <h2 className="section-header">Not built</h2>
      <dl className="gap-grid">
        <dt>Whova does</dt>
        <dd>{whova}</dd>
        <dt>We would need</dt>
        <dd>{needs}</dd>
        {size ? (
          <>
            <dt>Rough size</dt>
            <dd>{size}</dd>
          </>
        ) : null}
        {refs ? (
          <>
            <dt>Read</dt>
            <dd>{refs}</dd>
          </>
        ) : null}
      </dl>
    </Panel>
  );
}

/**
 * Whova's tag, with their two axes: a colour and a fill.
 *
 * `outline` is a tinted pill with a coloured border and coloured text; `solid`
 * is filled. The exact hex pairs are theirs (see `globals.css`). This replaces
 * the ad-hoc `.whova-tag good|bad|draft` set the first pass invented, which
 * happened to look similar and did not match anything.
 */
export function Tag({
  color = 'grey',
  fill = 'outline',
  small,
  children,
}: {
  color?: 'red' | 'orange' | 'green' | 'purple' | 'blue' | 'grey';
  fill?: 'outline' | 'solid';
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={`whova-tag-main ${color}-tag ${fill}-tag${small ? ' small' : ''}`}>
      {children}
    </span>
  );
}

/** Status tag for a session or an announcement — one mapping, used everywhere. */
export function StatusTag({ status }: { status: string }) {
  const color =
    status === 'published' || status === 'active' || status === 'ok'
      ? 'green'
      : status === 'cancelled' || status === 'error'
        ? 'red'
        : 'orange';
  return (
    <Tag color={color} fill="outline">
      {status}
    </Tag>
  );
}

/**
 * Someone's face, or their initials when there is no face on file.
 *
 * ── The fallback is the whole component ─────────────────────────────────────
 *
 * Two different things make a portrait absent here and both are real: 13 of the
 * imported speakers have no `photoURL` at all, and any stored URL can stop
 * resolving — the roster's headshots are files on the *website's* origin, and a
 * hotlinked one is a file on somebody else's blog. An `<img>` alone turns both
 * into a broken-image glyph beside a name, which reads as a bug in the
 * dashboard rather than as a gap in the data.
 *
 * So the initials are painted on the container and the image sits on top of
 * them. When it loads it covers them; when there is no `src`, or the fetch
 * fails, they are simply what is there. That is a fallback with no JavaScript
 * in it — worth having, because every screen that renders one of these is a
 * Server Component and an `onError` handler would pull the page across the
 * client boundary to handle a missing file.
 *
 * `alt=""` for the same reason: the name is always rendered beside the
 * portrait, so announcing it twice is noise, and an empty alt is also what
 * stops a failed image drawing its glyph over the initials.
 */
export function Portrait({
  src,
  name,
  size = 48,
}: {
  src?: string;
  name: string;
  size?: number;
}) {
  return (
    <span
      className="portrait"
      style={{ fontSize: Math.round(size * 0.36), height: size, width: size }}
    >
      <span aria-hidden="true">{initials(name)}</span>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote hosts we cannot enumerate in next.config.ts; see sponsor-manager for the same call.
        <img className="portrait__img" src={src} alt="" />
      ) : null}
    </span>
  );
}

/**
 * Up to two letters from a name.
 *
 * Punctuation is stripped before the split because the roster is not tidy:
 * `(Phil) (Meredith)` is a real row in the imported 2026 list, and initialling
 * the brackets would put `((` on the tile.
 */
function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}

/**
 * Label/value pairs — a real `<dl>`, for the head of a detail view.
 *
 * A detail modal is mostly this: six or seven facts about one record, where the
 * label matters as much as the value. `StatTiles` is the wrong shape (it is for
 * three numbers) and a table is worse (one row is not a list). Rows whose value
 * is `undefined` are dropped by the caller, not here, because "no room" and
 * "room not set" are sometimes worth saying out loud and sometimes not.
 */
export function DetailList({
  items,
}: {
  items: { label: ReactNode; value: ReactNode }[];
}) {
  return (
    <dl className="detail-list">
      {items.map((it, i) => (
        <div key={i} className="detail-list__row">
          <dt>{it.label}</dt>
          <dd>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * In-page tabs. Whova has two styles and uses both: `underline` for switching
 * views of one thing (Sponsors List / Sponsor Profile Reminder), `solid` for a
 * segmented control.
 */
export function Tabs({
  tabs,
  style = 'underline',
}: {
  tabs: { label: ReactNode; href: string; active?: boolean }[];
  style?: 'underline' | 'solid';
}) {
  return (
    <nav className={`whova-tabs ${style}`}>
      {tabs.map((t) => (
        <Link key={t.href} className={`nav-link${t.active ? ' active' : ''}`} href={t.href}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Whova's custom 16px checkbox. Native controls do not match anything else here. */
export function Checkbox({
  name,
  value,
  label,
  description,
  defaultChecked,
  disabled,
}: {
  name?: string;
  value?: string;
  label: ReactNode;
  description?: ReactNode;
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="whova-checkbox-label">
        <input
          className="whova-checkbox-input"
          type="checkbox"
          name={name}
          value={value}
          defaultChecked={defaultChecked}
          disabled={disabled}
        />
        <span>{label}</span>
      </label>
      {description ? <div className="whova-checkbox-description">{description}</div> : null}
    </div>
  );
}

export function Radio({
  name,
  value,
  label,
  description,
  defaultChecked,
  disabled,
}: {
  name: string;
  value?: string;
  label: ReactNode;
  description?: ReactNode;
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="whova-radio-label">
        <input
          className="whova-radio-input"
          type="radio"
          name={name}
          value={value}
          defaultChecked={defaultChecked}
          disabled={disabled}
        />
        <span>{label}</span>
      </label>
      {description ? <div className="whova-radio-description">{description}</div> : null}
    </div>
  );
}

/** Whova's standalone empty state, distinct from the one inside a table. */
export function EmptyState({
  icon = '◌',
  children,
  action,
  compact,
}: {
  icon?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`whova-empty-state ${compact ? 'compact' : 'default'}`}>
      <div className="whova-empty-state__icon" aria-hidden="true">
        {icon}
      </div>
      <div className="whova-empty-state__content">{children}</div>
      {action}
    </div>
  );
}

/** Whova's striped progress bar — the blue-to-cyan repeating gradient is theirs. */
export function ProgressBar({ pct }: { pct: number }) {
  return (
    <div
      className="whova-progress-bar"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="progress-bar-estimated" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

/**
 * An email address that breaks where a reader expects it to.
 *
 * Table cells carry `overflow-wrap: anywhere`, which they need — an address or
 * an id has no space in it and would otherwise push the column off the screen.
 * The cost is that on a phone, where a cell is half a card wide, the break
 * lands mid-word: one line ends `example.t` and the next starts `est`, which
 * reads as a truncation rather than a wrap.
 *
 * A `<wbr>` after the `@` and each dot gives the line breaker somewhere sane to
 * go. It only falls back to breaking mid-word when even one segment will not
 * fit, which is the case the rule was there for. Nothing is added to the text
 * itself: a copy of the element yields the address unchanged.
 */
export function Email({ address }: { address: string | null | undefined }) {
  // An erased person's records keep the row and lose the address (`null`).
  if (!address) return <span className="muted">—</span>;
  const parts = address.split(/(?<=[@.])/);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  );
}

/** The magnifier-prefixed search box Whova uses on every list screen. */
export function SearchInput({
  name = 'q',
  defaultValue,
  placeholder,
  width = 420,
}: {
  name?: string;
  defaultValue?: string;
  placeholder: string;
  width?: number;
}) {
  return (
    <div className="whova-search-input" style={{ flex: `0 1 ${width}px`, maxWidth: width, width: '100%' }}>
      <span className="search-glyph" aria-hidden="true">
        ⌕
      </span>
      <input
        className="whova-text-input"
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        autoComplete="off"
        aria-label={placeholder}
      />
    </div>
  );
}

/** Rows per page. Whova's tables page at 25; matching it keeps the pager honest. */
export const PER_PAGE = 25;

/**
 * Read paging and sorting out of the query string.
 *
 * One helper so every list screen agrees on the parameter names (`page`,
 * `sort`, `dir`) and so `baseParams` — the query minus `page` — is built the
 * same way each time. Getting that wrong is how a filter silently drops when
 * you turn the page.
 */
export function listParams(sp: Record<string, string | string[] | undefined>) {
  const one = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const page = Math.max(1, Number(one('page') ?? 1) || 1);
  const by = one('sort');
  const dir = one('dir') === 'desc' ? 'desc' : 'asc';

  const baseParams = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === 'page' || v == null) continue;
    baseParams.set(k, Array.isArray(v) ? v[0] : v);
  }

  return { page, sort: { by, dir: dir as 'asc' | 'desc', baseParams }, baseParams };
}

/** Sort a list by a named accessor, stable and case-insensitive for strings. */
export function sortRows<T>(
  rows: T[],
  by: string | undefined,
  dir: 'asc' | 'desc',
  accessors: Record<string, (r: T) => string | number>,
): T[] {
  const get = by ? accessors[by] : undefined;
  if (!get) return rows;
  const sign = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), undefined, { sensitivity: 'base' }) * sign;
  });
}
