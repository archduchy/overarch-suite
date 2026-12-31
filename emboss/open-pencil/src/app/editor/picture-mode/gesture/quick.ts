import { QuickSelection } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { SLICE_MS, reportFailure } from '../run'
import { pictureSettings } from '../settings'
import { tintSheet } from '../sheets'
import type { StartGesture } from './types'

/**
 * The brush that selects what looks alike round it, up to the edges. It works in short turns, so
 * the page goes on answering, and may still be at it when the pointer is up.
 */
export const startQuick: StartGesture = ({ mode, point, keys }) => {
  const { session } = mode
  if (!session) return null
  const { how, ...settings } = pictureSettings.quick
  const start = session.selection
  const turned = how === 'add' ? 'subtract' : 'add'
  const quick = new QuickSelection(
    session.grid,
    { ...settings, soft: pictureSettings.select.soft, how: keys.alt ? turned : how },
    start
  )
  const sheet = tintSheet(quick.mask)
  mode.sheet = sheet
  let timer: ReturnType<typeof setTimeout> | undefined
  let drawing = true

  function stop() {
    clearTimeout(timer)
    timer = undefined
    if (mode.sheet === sheet) mode.sheet = null
    if (mode.settle === settle) {
      mode.settle = null
      mode.working--
    }
  }

  function keep() {
    stop()
    // The selection may have changed since, as by undo; then nobody waits for this one any more.
    if (!session || session.closed || session.selection !== start) return
    try {
      session.setSelection(quick.mask.empty ? null : quick.mask, 'Select')
    } catch (error) {
      reportFailure(error)
    }
  }

  function settle() {
    quick.flush()
    keep()
  }

  function work() {
    timer = undefined
    quick.flush(SLICE_MS)
    mode.drawn++
    if (quick.waiting) timer = setTimeout(work)
    else if (!drawing) keep()
  }

  function add(points: readonly Vector[]) {
    for (const { x, y } of points) quick.add(x, y)
    timer ??= setTimeout(work)
  }

  add([point])
  return {
    move: add,
    end() {
      drawing = false
      mode.settle = settle
      mode.working++
      timer ??= setTimeout(work)
    },
    cancel: stop
  }
}
