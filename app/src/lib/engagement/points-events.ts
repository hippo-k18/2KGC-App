import type { EngagementAction } from '@kgc/shared';

/**
 * "This action just succeeded" (T555), for the points toast. Screens call
 * `notePoints` after a write lands; `PointsToast` decides whether it earns
 * anything and says so. Deliberately not a score: the server recomputes the
 * real one from the documents the action left behind.
 */
type Listener = (action: EngagementAction) => void;

const listeners = new Set<Listener>();

export function notePoints(action: EngagementAction): void {
  for (const l of listeners) {
    try {
      l(action);
    } catch {
      /* a toast must never break the action that earned it */
    }
  }
}

export function onPoints(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
