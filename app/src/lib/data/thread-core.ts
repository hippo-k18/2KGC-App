/**
 * Threaded replies on a community post (T498), worked out from the flat list
 * `useReplies` returns. Pure, so the tree, the depth cap, "Continue thread"
 * and collapse are tested without React or Firestore.
 *
 * Shaped after Reddit and Slack: two levels of indent under a top-level reply,
 * then a "Continue thread" link that opens that branch on its own. A reply
 * whose parent is not in the list (hidden, deleted, from someone you blocked,
 * or older than the loaded page) is shown as a top-level reply rather than
 * dropped.
 */

export interface ThreadItem {
  id: string;
  parentId?: string | null;
}

export interface ThreadNode<R extends ThreadItem> {
  reply: R;
  children: ThreadNode<R>[];
  /** Every reply under this one, at any depth. */
  descendants: number;
}

/** Indents shown under a top-level reply before "Continue thread". */
export const MAX_VISIBLE_DEPTH = 2;

/**
 * The flat list as a forest, keeping the input order among siblings (the
 * list arrives oldest first). Orphans and anything caught in a cycle become
 * roots, so every reply appears exactly once.
 */
export function buildThread<R extends ThreadItem>(replies: R[]): ThreadNode<R>[] {
  const nodes = new Map<string, ThreadNode<R>>();
  for (const reply of replies) {
    if (!nodes.has(reply.id)) nodes.set(reply.id, { reply, children: [], descendants: 0 });
  }

  // A parent counts only if following parents from it reaches a root without
  // coming back round. The rules make a cycle impossible; this keeps a bad
  // import from hiding replies.
  const parentOf = (id: string): string | null => {
    const p = nodes.get(id)?.reply.parentId;
    return p && p !== id && nodes.has(p) ? p : null;
  };
  const reachesRoot = new Map<string, boolean>();
  const settles = (start: string): boolean => {
    const seen = new Set<string>();
    let at: string | null = start;
    while (at) {
      const known = reachesRoot.get(at);
      if (known !== undefined) {
        for (const s of seen) reachesRoot.set(s, known);
        return known;
      }
      if (seen.has(at)) {
        for (const s of seen) reachesRoot.set(s, false);
        return false;
      }
      seen.add(at);
      at = parentOf(at);
    }
    for (const s of seen) reachesRoot.set(s, true);
    return true;
  };

  const roots: ThreadNode<R>[] = [];
  for (const node of nodes.values()) {
    const p = parentOf(node.reply.id);
    if (p && settles(node.reply.id)) nodes.get(p)!.children.push(node);
    else roots.push(node);
  }

  const count = (n: ThreadNode<R>): number => {
    n.descendants = n.children.reduce((sum, c) => sum + 1 + count(c), 0);
    return n.descendants;
  };
  roots.forEach(count);
  return roots;
}

/** The node for `id` anywhere in the forest. */
export function findNode<R extends ThreadItem>(
  roots: ThreadNode<R>[],
  id: string,
): ThreadNode<R> | undefined {
  for (const r of roots) {
    if (r.reply.id === id) return r;
    const hit = findNode(r.children, id);
    if (hit) return hit;
  }
  return undefined;
}

export type ThreadRow<R extends ThreadItem> =
  | {
      kind: 'reply';
      node: ThreadNode<R>;
      /** 0 for a top-level reply, up to `MAX_VISIBLE_DEPTH`. */
      depth: number;
      /** Its replies are folded away. Only set on a reply that has some. */
      collapsed: boolean;
    }
  | {
      kind: 'continue';
      /** The reply whose branch "Continue thread" opens. */
      parentId: string;
      depth: number;
      /** How many replies are behind the link. */
      count: number;
    };

/**
 * The rows to draw, top to bottom.
 *
 * With `focus` set, only that reply's branch is drawn and it becomes depth 0:
 * that is what "Continue thread" opens. A focus that no longer exists falls
 * back to the whole thread.
 */
export function threadRows<R extends ThreadItem>(
  roots: ThreadNode<R>[],
  opts: { collapsed?: ReadonlySet<string>; focus?: string | null; maxDepth?: number } = {},
): ThreadRow<R>[] {
  const collapsed = opts.collapsed ?? new Set<string>();
  const maxDepth = opts.maxDepth ?? MAX_VISIBLE_DEPTH;
  const focused = opts.focus ? findNode(roots, opts.focus) : undefined;
  const start = focused ? [focused] : roots;

  const rows: ThreadRow<R>[] = [];
  const walk = (node: ThreadNode<R>, depth: number) => {
    const isCollapsed = node.children.length > 0 && collapsed.has(node.reply.id);
    rows.push({ kind: 'reply', node, depth, collapsed: isCollapsed });
    if (isCollapsed || !node.children.length) return;
    if (depth >= maxDepth) {
      rows.push({
        kind: 'continue',
        parentId: node.reply.id,
        depth: depth + 1,
        count: node.descendants,
      });
      return;
    }
    node.children.forEach((c) => walk(c, depth + 1));
  };
  start.forEach((n) => walk(n, 0));
  return rows;
}

/** Collapse or expand one reply's branch. Returns a new set. */
export function toggleCollapsed(collapsed: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(collapsed);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/**
 * After replying to `parentId`, the branch to open so the new reply is on
 * screen: the current focus when the new reply already fits in the view,
 * else the parent itself (its branch opened as "Continue thread" would).
 */
export function focusAfterReply<R extends ThreadItem>(
  roots: ThreadNode<R>[],
  parentId: string,
  focus: string | null,
  maxDepth = MAX_VISIBLE_DEPTH,
): string | null {
  const rows = threadRows(roots, { focus, maxDepth });
  const row = rows.find((r) => r.kind === 'reply' && r.node.reply.id === parentId);
  if (row && row.depth < maxDepth) return focus;
  return parentId;
}
