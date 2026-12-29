/**
 * Resolves once the browser's main process answers. When that one crashes, its page can go on for
 * some seconds more, run calls and answer them, while nothing it keeps reaches the disk any more.
 * So no call is answered without this: in such a page it stays open, and the agent hears that
 * Emboss ended before it answered, not that a lost edit is done. The browser keeps the locks of all
 * its pages in that process, which makes asking for them the cheapest question it answers.
 */
export async function browserAlive(): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return
  try {
    await locks.query()
  } catch (error) {
    // Refusing is an answer too.
    console.debug('[Automation] The browser did not list its locks:', error)
  }
}
