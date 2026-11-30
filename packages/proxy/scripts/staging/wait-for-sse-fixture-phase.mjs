import {setImmediate as nextTurn} from 'node:timers/promises';

/** Yield to fixture I/O without waiting on or advancing its mocked expiry timer. */
export async function waitForSseFixturePhase(read, expected) {
  for (let attempt=0; attempt<1000; attempt++) {
    if (read().phase===expected) return;
    await nextTurn();
  }
  throw new Error('SSE fixture did not reach phase: '+expected);
}
