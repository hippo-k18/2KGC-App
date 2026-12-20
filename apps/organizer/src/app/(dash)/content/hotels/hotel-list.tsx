'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { bookByText } from '@kgc/shared';
import { ConfirmButton, FormBanner, type FormState } from '../../form';
import { Table, Tag } from '../../ui';
import { hotelRowAction } from './actions';
import type { EditableHotel } from './hotel-form';

const PLAIN = { fontSize: 12 } as const;

/** The hotels in the order visitors see them, with the row buttons. */
export function HotelList({ hotels, today }: { hotels: EditableHotel[]; today: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(hotelRowAction, {});

  const button = (h: EditableHotel, op: string, label: string, spoken: string, off = false) => (
    <form action={action}>
      <input type="hidden" name="id" value={h.id} />
      <input type="hidden" name="op" value={op} />
      <button className="whova-btn-main small secondary" disabled={off || pending} aria-label={spoken}>
        {label}
      </button>
    </form>
  );

  return (
    <>
      <FormBanner state={state} style={{ marginBottom: 12 }} />
      <Table
        rowKeys={hotels.map((h) => h.id)}
        cols={[
          { key: 'h', label: 'Hotel', className: 'cell-fill' },
          { key: 's', label: 'Status', className: 'cell-xs' },
          { key: 'a', label: 'Actions', className: 'cell-md' },
        ]}
        rows={hotels.map((h, i) => [
          <span key="h">
            <a href={h.url} target="_blank" rel="noreferrer">
              {h.name} ↗
            </a>
            {[h.address, h.rate, bookByText(h.bookBy, today), h.note].filter(Boolean).map((line, n) => (
              <div key={n} className="muted" style={PLAIN}>
                {line}
              </div>
            ))}
          </span>,
          <Tag key="s" color={h.visible ? 'green' : 'grey'} fill="outline" small>
            {h.visible ? 'showing' : 'hidden'}
          </Tag>,
          <div key="a" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {button(h, 'up', 'Up', `Move ${h.name} up`, i === 0)}
            {button(h, 'down', 'Down', `Move ${h.name} down`, i === hotels.length - 1)}
            {h.visible
              ? button(h, 'hide', 'Hide', `Hide ${h.name}`)
              : button(h, 'show', 'Show', `Show ${h.name}`)}
            <Link
              href={`?edit=${encodeURIComponent(h.id)}`}
              className="whova-btn-main small secondary"
              aria-label={`Edit ${h.name}`}
            >
              Edit
            </Link>
            <ConfirmButton
              action={action}
              label="Remove"
              confirmLabel="Remove hotel"
              trigger="button"
              hidden={{ id: h.id, op: 'remove' }}
              width={240}
            >
              This deletes {h.name} from the list. To take it off the website and the app for now, use
              Hide.
            </ConfirmButton>
          </div>,
        ])}
      />
    </>
  );
}
