/**
 * Settle with `promise`, or reject with `onTimeout()` after `ms`. The
 * deadline is ours, not the SDK's: a socket that accepts and never answers
 * hangs the SDK's own request forever (React Native's OkHttp has no read
 * timeout, and `maxUploadRetryTime` only stops retries), so a spinner tied
 * to the SDK can spin until the app is killed (gate T485).
 */
export function withDeadline<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(onTimeout()), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
