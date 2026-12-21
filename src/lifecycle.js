import { setTimeout as delay } from 'node:timers/promises';
export async function keepListening({
  signal,
  recognize,
  retryMs = 1000,
  onError = console.error,
}) {
  while (!signal.aborted) {
    try {
      await recognize(signal);
    } catch (e) {
      if (!signal.aborted) onError(e);
    }
    if (!signal.aborted)
      await delay(retryMs, undefined, { signal }).catch((e) => {
        if (e.name !== 'AbortError') throw e;
      });
  }
}
