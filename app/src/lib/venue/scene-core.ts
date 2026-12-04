/**
 * The venue plan as boxes for the 3D map: one per place, in `plan.places`
 * order, plus a slab per floor. Pure, and cached per plan, so the map and the
 * mini maps share one copy.
 */
import { placeElevation, placeHeight, type VenuePlan } from '@/data/demo/venue';
import type { Box, Pivot } from '@/lib/venue/projection-core';

/** How thick a floor slab is drawn, below its elevation. */
export const SLAB = 6;

const boxCache = new WeakMap<VenuePlan, Box[]>();

export function boxesOf(plan: VenuePlan): Box[] {
  let boxes = boxCache.get(plan);
  if (!boxes) {
    boxes = plan.places.map((p) => ({
      x: p.rect.x,
      y: p.rect.y,
      w: p.rect.w,
      h: p.rect.h,
      z0: placeElevation(p, plan),
      height: placeHeight(p),
    }));
    boxCache.set(plan, boxes);
  }
  return boxes;
}

/** Each floor's slab: its outline, `SLAB` thick, its top at its elevation. */
export function slabsOf(plan: VenuePlan): Box[] {
  const floors = plan.floors.length
    ? plan.floors
    : [{ id: 'ground', name: '', elevation: 0, outline: plan.floor }];
  return floors.map((f) => ({ ...f.outline, z0: f.elevation - SLAB, height: SLAB }));
}

export function pivotOf(plan: VenuePlan): Pivot {
  return { x: plan.width / 2, y: plan.height / 2 };
}

/** The highest roof on the plan, for framing the whole floor. */
export function topOf(plan: VenuePlan): number {
  return boxesOf(plan).reduce((m, b) => Math.max(m, b.z0 + b.height), 0);
}
