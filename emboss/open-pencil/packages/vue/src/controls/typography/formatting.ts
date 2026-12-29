import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import type { MixedTextField } from '#vue/editor/selection-state/nodes'

/** The fields the formatting toggles read. */
const FORMAT_FIELDS = ['fontWeight', 'italic', 'textDecoration'] as const

type ShownFormat = Pick<SceneNode, (typeof FORMAT_FIELDS)[number]>

/**
 * The formatting every shown character of `texts` has, so a mixed toggle reads as off. `mixed` are
 * the fields the characters of some text differ in.
 */
export function sharedFormatting(
  editor: Editor,
  texts: readonly SceneNode[],
  mixed: ReadonlySet<MixedTextField>
): string[] {
  if (texts.length === 0) return []
  const differs = FORMAT_FIELDS.some((field) => mixed.has(field))
  const styles = texts.flatMap((text): ShownFormat[] => {
    const shown = differs ? editor.getTextSelectionStyles(text) : []
    return shown.length > 0 ? shown.map((style) => ({ ...text, ...style })) : [text]
  })
  const result: string[] = []
  if (styles.every((style) => style.fontWeight >= 700)) result.push('bold')
  if (styles.every((style) => style.italic)) result.push('italic')
  if (styles.every((style) => style.textDecoration === 'UNDERLINE')) result.push('underline')
  if (styles.every((style) => style.textDecoration === 'STRIKETHROUGH'))
    result.push('strikethrough')
  return result
}
