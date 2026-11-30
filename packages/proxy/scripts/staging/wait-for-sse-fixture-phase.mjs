import {setImmediate as nextTurn} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';

/** Yield to fixture I/O without waiting on or advancing its mocked expiry timer. */
export async function waitForSseFixturePhase(read, expected, timeoutMs=2000) {
  const deadline=performance.now()+timeoutMs;
  for (;;) {
    if (read().phase===expected) return;
    if (performance.now()>=deadline) throw new Error('SSE fixture did not reach phase: '+expected);
    await nextTurn();
  }
}
