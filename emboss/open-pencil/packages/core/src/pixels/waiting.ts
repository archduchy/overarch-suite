/**
 * What waits while a picture's pixels are being fetched or worked out. Each piece of such work
 * holds the rest back until it is done, and once none does, what waited runs in the order it came.
 */
export class WaitingWork {
  private waiting: (() => void)[] = []
  private holds = 0
  private isClosed = false

  /** Whether something is being fetched or worked out. */
  get busy(): boolean {
    return this.holds > 0
  }

  /** Holds back what comes from now on until the function it gives is called. */
  hold(): () => void {
    let isHeld = true
    this.holds++
    return () => {
      if (!isHeld) return
      isHeld = false
      this.holds--
      this.go()
    }
  }

  /** Runs `work` now, or once nothing holds it back. */
  run(work: () => void): void {
    if (this.busy && !this.isClosed) this.waiting.push(work)
    else work()
  }

  /** Resolves once nothing is being fetched or worked out, or never will be again. */
  async idle(): Promise<void> {
    do {
      // oxlint-disable-next-line no-await-in-loop -- others that waited may have begun by now
      await new Promise<void>((resolve) => {
        this.run(resolve)
      })
    } while (this.busy && !this.isClosed)
  }

  /** Lets everything go that waits, as nothing will be fetched or worked out any more. */
  close(): void {
    this.isClosed = true
    this.go()
  }

  private go(): void {
    if (this.busy && !this.isClosed) return
    const work = this.waiting
    this.waiting = []
    // One of them may hold back those after it, which then wait in the same order.
    for (const run of work) this.run(run)
  }
}
