import { afterEach, describe, expect, test } from 'bun:test'

import { writesAfter } from '#tests/helpers/collab/own-writes'
import { REACTIONS } from '#tests/helpers/collab/reactions'
import { endWaits } from '#tests/helpers/collab/until'

afterEach(endWaits)

const TIMES = 200
const MB = 1024 * 1024
/** Beside what is charged: the layers the host touches at the end, and what their app adds. */
const SLACK = 100_000

describe('two hundred times, the host’s app writes nothing the guest is not charged for: ', () => {
  test.each(Object.entries(REACTIONS))(
    '%s',
    async (_what, [first, edit]) => {
      const before = process.memoryUsage().rss
      const done = await writesAfter('b', first, { count: TIMES, edit, pace: 15 })
      if (!done) throw new Error('The board did not take them')
      expect(done.wrote).toBeLessThan(done.charged + SLACK)
      expect(process.memoryUsage().rss - before).toBeLessThan(700 * MB)
    },
    // It takes 16 seconds.
    48_000
  )
})
