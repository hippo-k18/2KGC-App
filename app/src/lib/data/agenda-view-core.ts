/**
 * The agenda's "Only my sessions" switch, as arithmetic.
 *
 * The switch replaced a Full / Mine segmented control that nobody used. It
 * does not swap the list for another one: sessions you have not added fold
 * away in place, with an animation, and come back the same way. So the list
 * keeps every row and each row is told whether it is folded, and which of the
 * rows still showing are the first and last of their time slot (they carry
 * the card's rounded corners). A slot whose every row is folded folds its
 * label too.
 */

export interface SlotIn<T extends { id: string }> {
  title: string;
  data: T[];
}

export interface RowPlan {
  hidden: boolean;
  /** First row still showing in its slot. */
  first: boolean;
  /** Last row still showing in its slot. */
  last: boolean;
}

export interface SlotPlan<T extends { id: string }> {
  title: string;
  data: T[];
  /** Every row in the slot is folded. */
  hidden: boolean;
  rows: Map<string, RowPlan>;
}

export function planHideUnadded<T extends { id: string }>(
  slots: SlotIn<T>[],
  saved: ReadonlySet<string>,
  hideUnadded: boolean,
): { slots: SlotPlan<T>[]; shown: number; total: number } {
  let shown = 0;
  let total = 0;
  const out = slots.map((slot) => {
    const visible = slot.data.filter((s) => !hideUnadded || saved.has(s.id));
    const firstId = visible[0]?.id;
    const lastId = visible[visible.length - 1]?.id;
    const rows = new Map<string, RowPlan>();
    for (const s of slot.data) {
      const hidden = hideUnadded && !saved.has(s.id);
      rows.set(s.id, { hidden, first: s.id === firstId, last: s.id === lastId });
    }
    shown += visible.length;
    total += slot.data.length;
    return { title: slot.title, data: slot.data, hidden: visible.length === 0, rows };
  });
  return { slots: out, shown, total };
}

/** "3 of 14 sessions" under the switch, or null when it is off. */
export function hiddenSummary(shown: number, total: number, on: boolean): string | null {
  if (!on) return null;
  if (total === 0) return null;
  return `${shown} of ${total} ${total === 1 ? 'session' : 'sessions'}`;
}
