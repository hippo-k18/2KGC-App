/**
 * Rolling Accept emails every ticked author at once, so the bar shows who will
 * be accepted and posts their ids as `confirmIds`. The server accepts only when
 * the ticked ids are exactly those (T619). A count was not enough: a tick that
 * moved to another row kept the count and passed.
 */
export function confirmedExactly(ticked: readonly string[], confirmed: readonly string[]): boolean {
  const a = new Set(ticked.filter(Boolean));
  const b = new Set(confirmed.filter(Boolean));
  return a.size > 0 && a.size === b.size && [...a].every((id) => b.has(id));
}
