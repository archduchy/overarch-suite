import { noop } from 'es-toolkit/function'

import type { Editor } from '@open-pencil/core'
import { fontManager, type CharacterStyle } from '@open-pencil/core/text'
import type { SceneNode, TextLength } from '@open-pencil/scene-graph'
import { pixelLength } from '@open-pencil/scene-graph/text'
import { maxOf, minOf } from '@open-pencil/std/arrays'

import { detachEditedFace } from '#vue/controls/typography/detach'
import { TYPOGRAPHY_WEIGHTS } from '#vue/controls/typography/weights'
import type { TextStep } from '#vue/editor/commands/text-steps'

type Direction = 1 | -1
type SteppedField = 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing'
type StylePatch = Partial<Pick<SceneNode, SteppedField | 'fontVariations'>>
/** The fields a step replaces whose variable it lets go of; a face's go with the face. */
const BOUND_LENGTHS = ['fontSize', 'lineHeight', 'letterSpacing'] as const

/** The steps, each over the texts it is given or the characters selected in the one being edited. */
export type TextSteppingActions = Record<TextStep, (...nodes: SceneNode[]) => void>

/** An automatic line height, as a multiple of the font size, from which steps start. */
const AUTOMATIC_LINE_HEIGHT = 1.2

/** A length one unit further, in the unit it has, without what adding fractions leaves behind. */
function steppedLength({ value, unit }: TextLength, direction: Direction): TextLength {
  return { value: Number((value + direction).toFixed(4)), unit }
}

/** The next weight in `direction` the characters' family has in their slant, or null at its end. */
function steppedWeight(style: CharacterStyle, direction: Direction): number | null {
  const { fontFamily, fontWeight, italic } = style
  const faces = fontManager.familyFacesSync(fontFamily)?.filter((face) => face.italic === italic)
  const weights = faces?.length
    ? faces.map(({ weight }) => weight)
    : TYPOGRAPHY_WEIGHTS.map(({ value }) => value)
  const further = weights.filter((weight) => (weight - fontWeight) * direction > 0)
  if (further.length === 0) return null
  return direction === 1 ? minOf(further) : maxOf(further)
}

/**
 * Figma's keys that make the selected characters, or whole texts, a step larger, bolder, or
 * further apart. Each stretch of characters steps from its own value, so mixed sizes stay mixed,
 * and each press is one undo step.
 */
export function createTextSteppingActions(store: Editor): TextSteppingActions {
  /** Lets go of the variables a whole text takes the changed values from, as Figma does. */
  function detachReplaced(id: string, changes: Partial<SceneNode>) {
    const node = store.graph.getNode(id)
    if (!node) return
    detachEditedFace(store, node, changes)
    for (const field of BOUND_LENGTHS) {
      if (field in changes && node.boundVariables[field]) store.unbindVariable(id, field)
    }
  }

  function step(
    nodes: readonly SceneNode[],
    label: string,
    patchOf: (style: CharacterStyle) => StylePatch | null
  ) {
    const stepped = nodes.flatMap(({ id }) => {
      // A layer locked itself, or in a locked one, keeps its text.
      if (store.graph.closest(id, (layer) => layer.locked)) return []
      const changes = store.restyleChanges(id, patchOf)
      return changes ? [{ id, changes }] : []
    })
    if (stepped.length === 0) return
    // What was typed before the key is a step before it.
    if (store.state.editingTextId) store.runTextEditStep(noop)
    store.undo.runBatch(label, () => {
      for (const { id, changes } of stepped) {
        detachReplaced(id, changes)
        store.updateNodeWithUndo(id, changes, label)
      }
    })
    for (const { id } of stepped) {
      const updated = store.graph.getNode(id)
      if (updated && store.state.editingTextId === id) store.textEditor?.rebuildParagraph(updated)
    }
    store.requestRender()
  }

  function stepFontSize(direction: Direction, nodes: readonly SceneNode[]) {
    step(nodes, 'Change font size', ({ fontSize }) => {
      const next = Math.max(1, fontSize + direction)
      return next === fontSize ? null : { fontSize: next }
    })
  }

  function stepFontWeight(direction: Direction, nodes: readonly SceneNode[]) {
    step(nodes, 'Change font weight', (style) => {
      const fontWeight = steppedWeight(style, direction)
      if (fontWeight === null) return null
      // A weight set on the variable font's axis would hide the one stepped to.
      const fontVariations = style.fontVariations.filter(({ axis }) => axis !== 'wght')
      return { fontWeight, fontVariations }
    })
  }

  function stepLineHeight(direction: Direction, nodes: readonly SceneNode[]) {
    step(nodes, 'Change line height', ({ lineHeight, fontSize }) => {
      const current = lineHeight ?? pixelLength(Math.round(fontSize * AUTOMATIC_LINE_HEIGHT))
      const next = steppedLength(current, direction)
      return next.value < 0 ? null : { lineHeight: next }
    })
  }

  function stepLetterSpacing(direction: Direction, nodes: readonly SceneNode[]) {
    step(nodes, 'Change letter spacing', ({ letterSpacing }) => ({
      letterSpacing: steppedLength(letterSpacing, direction)
    }))
  }

  return {
    increaseFontSize: (...nodes) => stepFontSize(1, nodes),
    decreaseFontSize: (...nodes) => stepFontSize(-1, nodes),
    increaseFontWeight: (...nodes) => stepFontWeight(1, nodes),
    decreaseFontWeight: (...nodes) => stepFontWeight(-1, nodes),
    increaseLineHeight: (...nodes) => stepLineHeight(1, nodes),
    decreaseLineHeight: (...nodes) => stepLineHeight(-1, nodes),
    increaseLetterSpacing: (...nodes) => stepLetterSpacing(1, nodes),
    decreaseLetterSpacing: (...nodes) => stepLetterSpacing(-1, nodes)
  }
}
