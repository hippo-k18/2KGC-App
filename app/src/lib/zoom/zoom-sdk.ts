import type { JoinPlan } from './join-core';

/**
 * The Zoom Meeting SDK, where there is none: the web build (T540). The native
 * build resolves `zoom-sdk.native.ts` instead. "Join in app" then opens the
 * join link, which is the same handoff the app always had.
 */
export type SdkJoinResult = { ok: true } | { ok: false; message: string };

export function zoomSdkAvailable(): boolean {
  return false;
}

export async function joinWithSdk(
  _plan: Extract<JoinPlan, { kind: 'sdk' }>,
  _onLeft: () => void,
): Promise<SdkJoinResult> {
  return { ok: false, message: 'Zoom cannot open inside the app here.' };
}
