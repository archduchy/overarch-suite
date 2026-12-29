/** Lets pending promises, and Vue's watchers they wake, run to their end, without any timer. */
export async function settle(): Promise<void> {
  for (let step = 0; step < 20; step++) await Promise.resolve()
}

/** Waits a real `ms`, for what runs on timers of its own. */
export function later(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
