import AsyncStorage from '@react-native-async-storage/async-storage';

import { forgetLocalSets } from '@/lib/local-set';

import { keysToClearOnSignOut } from './sign-out-cleanup-core';

/**
 * Takes the signed-out person's stamps, badges and feedback name off the
 * phone (see `sign-out-cleanup-core.ts`). Never throws: a sign-out must
 * finish whatever storage does.
 */
export async function clearSignedOutUserData(): Promise<void> {
  forgetLocalSets((key) => keysToClearOnSignOut([key]).length > 0);
  try {
    const keys = keysToClearOnSignOut(await AsyncStorage.getAllKeys());
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing more can be done from here.
  }
}
