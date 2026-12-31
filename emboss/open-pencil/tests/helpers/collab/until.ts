/** Counts finished tests, so a wait left over from one stops when it ends. */
let finishedTests = 0

/** Ends the waits a finished test left over; belongs in `afterEach`. */
export function endWaits(): void {
  finishedTests++
}

/** Waits until `condition` holds, checking every 2 ms. Fails after `ms`, naming the condition. */
export async function until(condition: () => boolean, ms = 4000): Promise<void> {
  const test = finishedTests
  const end = performance.now() + ms
  while (!condition()) {
    if (finishedTests !== test) throw new Error('The test ended before the condition held')
    if (performance.now() > end)
      throw new Error(`Did not hold within ${ms} ms: ${String(condition)}`)
    await new Promise((resolve) => {
      setTimeout(resolve, 2)
    })
  }
}
