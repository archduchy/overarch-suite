import { shallowReadonly, shallowRef } from 'vue'

const taken = shallowRef(false)
/** The start under way, which a second press joins instead of starting another tour. */
let starting: Promise<void> | null = null

/** Whether the tour was taken since the app started, so its card has to be there. */
export const tourTaken = shallowReadonly(taken)

/** Starts the tour, whose code loads only now: most starts of the app do without it. */
export function takeTour(): Promise<void> {
  starting ??= loadAndStart().finally(() => {
    starting = null
  })
  return starting
}

async function loadAndStart(): Promise<void> {
  const { startTour } = await import('@/app/tour')
  taken.value = true
  await startTour()
}
