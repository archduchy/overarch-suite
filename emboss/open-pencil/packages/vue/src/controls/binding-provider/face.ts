import type { Editor } from '@open-pencil/core'
import { variableFontName } from '@open-pencil/scene-graph/variables'

import { useOpenPencilBindingProvider } from '#vue/controls/binding-provider/open-pencil'
import type { BindingTarget } from '#vue/controls/binding-provider/types'

function resolveFace(editor: Editor, id: string, target?: BindingTarget) {
  const value = target
    ? editor.graph.resolveVariableForNode(target.nodeId, id)
    : editor.graph.resolveVariable(id)
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  return variableFontName(value)
}

/** Binds a text's font family to a text variable, as Figma's typography section does. */
export function useFontFamilyBindingProvider() {
  return useOpenPencilBindingProvider<string | number>({
    types: ['STRING'],
    scopes: ['FONT_FAMILY'],
    resolve: resolveFace
  })
}

/**
 * Binds a text's face to a text variable that names its style, such as "Bold Italic", or to a
 * number variable that gives its weight, as Figma's one weight field takes both.
 */
export function useFontStyleBindingProvider() {
  return useOpenPencilBindingProvider<string | number>({
    types: ['STRING', 'FLOAT'],
    scopes: ['FONT_STYLE'],
    paths: { STRING: 'fontStyle', FLOAT: 'fontWeight' },
    resolve: resolveFace
  })
}
