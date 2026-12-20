import type { ComponentProps } from 'react';
import { SoldCountForm } from './sold-count-form';
import { TicketForm } from './ticket-form';

/**
 * The ticket form and, when editing, the sold-count form under it (T619).
 *
 * `?edit=` changes by client-side navigation, so the page keys this whole
 * component by the ticket once. Keying the two forms separately with the same
 * id left the previous ticket's forms on screen beside the new ones, and
 * leaving them unkeyed carried typed text from one ticket onto the next.
 * Kept free of data fetching so `tests/dashboard-row-keys` can render it.
 */
export function TicketEditForms({
  ticket,
  sold,
  ...form
}: Omit<ComponentProps<typeof TicketForm>, 'existing' | 'sold'> & {
  ticket?: ComponentProps<typeof TicketForm>['existing'];
  sold?: number;
}) {
  return (
    <>
      <TicketForm existing={ticket} sold={ticket ? sold : undefined} {...form} />
      {ticket && (
        <SoldCountForm id={ticket.id} name={ticket.name} stored={ticket.quantitySold} ledger={sold ?? 0} />
      )}
    </>
  );
}
