/**
 * The Live Activity timeline moved to `@kgc/shared` (T562), because the
 * server now builds the same content for a push-to-update. This keeps the
 * app's imports and tests where they were.
 */
export {
  activityContent,
  buildDayPlan,
  contentKey,
  dayKey,
  needsRestart,
  phaseAt,
  planEnd,
  runDecision,
  todaysItems,
  RESTART_AFTER_MS,
  START_LEAD_MS,
  type ActivityContent,
  type DayPlan,
  type Instant,
  type Phase,
  type PlanInput,
  type PlanItem,
  type RunDecision,
  type SessionLike,
} from '@kgc/shared';
