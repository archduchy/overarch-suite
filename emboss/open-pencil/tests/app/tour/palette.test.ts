import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'

import { tourRun } from '@/app/tour'

import { openPalette } from '#tests/helpers/ask/palette'
import { later } from '#tests/helpers/async'
import { until } from '#tests/helpers/collab/until'
import { runningTour, useTourPage } from '#tests/helpers/tour/page'

useTourPage()

test('taken from the palette, the tour starts once the focus is back where it was', async () => {
  document.body.innerHTML = `
    <button id="before">Before</button>
    <div data-command-palette><input id="search" /></div>`
  document.getElementById('search')?.focus()
  openPalette().answers('take the tour')[0].onSelect?.()
  await later(100)
  expect(tourRun.value).toBeNull()

  document.querySelector('[data-command-palette]')?.remove()
  document.getElementById('before')?.focus()
  await until(() => tourRun.value !== null)
  expect(runningTour().opener?.id).toBe('before')
})
