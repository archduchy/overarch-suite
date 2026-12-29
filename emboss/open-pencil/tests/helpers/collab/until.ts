/** Counts finished tests, so a wait left over from one stops when it ends. */
let finishedTests = 0

/** Ends the waits a finished test left over; belongs in `afterEach`. */
export function endWaits(): void {
  finishedTests++
}

/**
 * Waits until `condition` holds, checking every 2 ms; the test's own timeout ends the wait, so a
 * busy machine slows the test down instead of failing it.
 */
export async function until(condition: () => boolean): Promise<void> {
  const test = finishedTests
  while (!condition()) {
    if (finishedTests !== test) throw new Error('The test ended before the condition held')
    await new Promise((resolve) => {
      setTimeout(resolve, 2)
    })
  }
}
