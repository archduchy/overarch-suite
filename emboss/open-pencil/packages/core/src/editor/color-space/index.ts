import type { ColorProfile, SceneGraph } from '@open-pencil/scene-graph'
import { convertColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

/**
 * How a document takes another color profile, as Figma's File color profile dialog offers it:
 * `assign` keeps every stored number and reads it in the new profile, so colors change; `convert`
 * rewrites the numbers so colors look the same, mapping those the new profile cannot show to the
 * nearest it can.
 */
export type DocumentColorProfileMode = 'assign' | 'convert'

interface ColorSpaceHost {
  loadPageNodes: (pageId: string) => Promise<void>
  /**
   * Runs writes without syncing instances: converting gives every instance layer its own
   * converted colors, which syncing from the converted components would only write again.
   */
  withoutComponentSync: <T>(fn: () => T) => T
  /** Why `setDocumentColorSpace` would be refused now, checked again after pages load. */
  refusal: (colorSpace: ColorProfile, mode: DocumentColorProfileMode) => Error | null
}

export function createColorSpaceActions(
  ctx: EditorContext,
  { loadPageNodes, withoutComponentSync, refusal }: ColorSpaceHost
) {
  /** Gives `graph` the profile `space`; undo and redo announce the profile they restore. */
  function setProfile(graph: SceneGraph, space: ColorProfile) {
    graph.documentColorSpace = space
    ctx.emitEditorEvent('document:color-space-changed', space)
    ctx.requestRender()
  }

  /**
   * Gives the document `colorSpace` as one undo step. Assigning keeps every value; converting
   * rewrites every stored color so it looks the same: layers' paints, effects, text runs, layout
   * grids, and vector regions, page backgrounds, and color variables, on every page, loading
   * the pages not opened yet first, internal ones too, so none keeps values in the old profile.
   */
  async function setDocumentColorSpace(
    colorSpace: ColorProfile,
    mode: DocumentColorProfileMode = 'assign'
  ): Promise<void> {
    if (ctx.graph.documentColorSpace === colorSpace) return
    if (mode === 'assign') {
      assignDocumentColorSpace(colorSpace)
      return
    }
    ;(await prepareColorConversion(colorSpace))?.()
  }

  /** Reads the document's stored colors in another profile, as one undo step. */
  function assignDocumentColorSpace(colorSpace: ColorProfile): void {
    const graph = ctx.graph
    if (graph.documentColorSpace === colorSpace) return
    recordEdit(ctx, { label: 'Assign color profile', selection: 'keep' }, () =>
      setProfile(graph, colorSpace)
    )
  }

  /**
   * Loads what converting the document to `colorSpace` needs, and resolves with the function that
   * converts it at once, or null when the document changed while its pages loaded.
   */
  async function prepareColorConversion(colorSpace: ColorProfile): Promise<(() => void) | null> {
    const graph = ctx.graph
    const previous = graph.documentColorSpace
    // Converting walks every stored color, which most sessions never need at startup.
    const [{ convertColors }] = await Promise.all([
      import('./convert'),
      ...graph.getPages(true).map((page) => loadPageNodes(page.id))
    ])
    // The document may have been closed, replaced, converted, or made read-only while its pages
    // loaded, or before it is converted; the editor's guard only checked the call as it started.
    const changed = () => ctx.graph !== graph || graph.documentColorSpace !== previous
    if (changed()) return null
    return () => {
      if (changed()) return
      const refused = refusal(colorSpace, 'convert')
      if (refused) throw refused
      // The step records every rewritten color with the profile, so undo puts both back together.
      recordEdit(ctx, { label: 'Convert color profile', selection: 'keep' }, () => {
        withoutComponentSync(() =>
          convertColors(graph, (color: Color) => convertColor(color, previous, colorSpace, 'map'))
        )
        setProfile(graph, colorSpace)
      })
    }
  }

  return {
    assignDocumentColorSpace,
    prepareColorConversion,
    setDocumentColorSpace
  }
}
