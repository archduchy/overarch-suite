import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { closeLine, linesProblem, openLines } from './lines'
import { openPicture } from './open'
import { applyRefine } from './refine'
import { pictureModeMessages, slowly } from './run'
import { dropDrawn, hasLines, type OpenLines, type PictureMode } from './state'
import { commitTransform } from './transform'

/**
 * Starts drawing the two lines a thing is cut out with. The lines drawn last for this layer are
 * there again, to be corrected. They go round the layer's own pixels, whatever its mask hides.
 */
export async function startCutout(store: EditorStore, mode: PictureMode): Promise<void> {
  const { session } = mode
  if (!session || mode.lines) return
  commitTransform(mode)
  if (mode.refine) await applyRefine(mode)
  mode.settle?.()
  if (session.part === 'mask' && !(await openPicture(store, session.nodeId))) return
  dropDrawn(mode)
  mode.lines = mode.kept?.nodeId === session.nodeId ? openLines(mode.kept) : openLines()
}

/** Cuts the layer out between its lines; a mask it has already is replaced only once agreed. */
export async function cutOut(mode: PictureMode, replaceMask = false): Promise<void> {
  const { session } = mode
  if (!session || !mode.lines || mode.busy) return
  const work: OpenLines = closeLine(mode.lines)
  mode.lines = work
  const { inner, outer } = work.lines
  const problem = linesProblem(work.lines)
  if (problem) {
    const t = pictureModeMessages()
    toast.info({ inner: t.linesNoInner, outer: t.linesNoOuter, order: t.linesOrder }[problem])
    return
  }
  if (session.recipe?.mask && !replaceMask) {
    mode.question = { about: 'replace-mask', yes: () => void cutOut(mode, true) }
    return
  }
  const lines = { inner: inner.map((line) => [...line]), outer: outer.map((line) => [...line]) }
  const worked = await slowly(mode, (options) =>
    session.recipes.cutTwoLines(lines, { ...options, replaceMask })
  )
  if (worked && mode.session === session && hasLines(mode)) dropDrawn(mode)
}
