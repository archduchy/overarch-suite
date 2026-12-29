import { isEqual } from 'es-toolkit/predicate'

import {
  TEXT_BINDABLE_FIELDS,
  type SceneNode,
  type SharedStyleKind,
  type SharedStyleType
} from '@open-pencil/scene-graph'
import {
  createSharedStyle,
  isLibraryStyle,
  localStyleNodes,
  orderSharedStyles,
  sharedStylePatch,
  sharedStyleTypeForKind,
  supportsSharedStyle
} from '@open-pencil/scene-graph/shared-styles'
import { faceBindingsEditedBy } from '@open-pencil/scene-graph/variables'

import { assertNodeEditable } from '#core/editor/capabilities'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'
import { applyLayerChanges } from '#core/figma-api/accessors/utils'
import {
  bindStyleVariables,
  releaseUsers,
  restyleUsers,
  styleChanges,
  type LayerUpdate
} from '#core/figma-api/styles/apply'
import { layOutChangedLayers } from '#core/layout/variables'

import { cleanStyleName, renamedInFolder, styleFolder, styleLeafName } from './names'
import { bindLayerStyleValues, blankStyleValues, layerStyleValues } from './values'

export interface CreateStyleOptions {
  kind: SharedStyleKind
  /** The style's name; `/` puts it in folders. */
  name: string
  description?: string
  /** The layer whose current look the style takes; without one it starts with a default. */
  fromNodeId?: string
  /** The layers that use the new style. */
  applyTo?: readonly string[]
}

/**
 * The document's own color, text, effect, and layout guide styles: making, applying, editing,
 * ordering, and deleting them, each one undo step. A style is named by the ID layers use it by;
 * a library's style is the library's to change, so editing one is refused. `selectionStyle` gives
 * the style of the characters the panel shows for a text, while it is edited or mixed.
 */
export function createStyleActions(
  ctx: EditorContext,
  updateNodeWithUndo: (id: string, changes: Partial<SceneNode>, label?: string) => void,
  selectionStyle: (node: SceneNode) => Partial<SceneNode> | null
) {
  function findStyle(styleId: string): SceneNode | undefined {
    const types: SharedStyleType[] = ['FILL', 'TEXT', 'EFFECT', 'GRID']
    for (const type of types) {
      const style = ctx.graph.getSharedStyleNode(styleId, type)
      if (style) return style
    }
    return undefined
  }

  function localStyle(styleId: string): SceneNode {
    const style = findStyle(styleId)
    if (!style) throw new Error(`The document has no style with ID ${styleId}`)
    if (isLibraryStyle(style)) throw new Error(`Style "${style.name}" belongs to a library`)
    return style
  }

  /** Runs `run` as one undo step, or as a part of the edit or batch it is in. */
  function step<T>(label: string, run: () => T, coalesceKey?: string): T {
    const result = recordEdit(ctx, { label, selection: 'keep', coalesceKey }, run)
    ctx.requestRender()
    return result
  }

  const updateUser: LayerUpdate = (node, changes, inInstance) =>
    applyLayerChanges(ctx.graph, node.id, changes, {}, !inInstance)

  /** Gives everything that uses `style` its values, then lays out the text whose size they move. */
  function restyle(style: SceneNode): void {
    const texts = new Set<string>()
    restyleUsers(ctx.graph, style, (node, changes, inInstance) => {
      updateUser(node, changes, inInstance)
      if (style.sharedStyleType === 'TEXT') texts.add(node.id)
    })
    if (texts.size === 0) return
    ctx.graph.withLayoutMutations(() => layOutChangedLayers(ctx.graph, texts))
  }

  /** The layers of `nodeIds` that can use a style of `kind`. */
  function targets(kind: SharedStyleKind, nodeIds: readonly string[]): SceneNode[] {
    return nodeIds.flatMap((id) => {
      const node = ctx.graph.getNode(id)
      if (!node || !supportsSharedStyle(node, kind)) return []
      assertNodeEditable(ctx.graph, id)
      return [node]
    })
  }

  /** Whether an edit to `nodeId` styles its selected characters rather than the text. */
  function editsCharacters(nodeId: string): boolean {
    return ctx.state.editingTextId === nodeId && !!ctx.getTextEditor()?.getSelectionRange()
  }

  function applyTo(node: SceneNode, kind: SharedStyleKind, styleId: string, label: string): void {
    if (editsCharacters(node.id) && (kind === 'text' || kind === 'fill')) {
      const style = ctx.graph.getSharedStyleNode(styleId, sharedStyleTypeForKind(kind)) ?? null
      const patch = sharedStylePatch(ctx.graph, kind, node, styleId, style)
      updateNodeWithUndo(node.id, patch, label)
      return
    }
    const changes = styleChanges(ctx.graph, node, kind, styleId)
    if (!changes) return
    updateNodeWithUndo(node.id, changes, label)
    const updated = ctx.graph.getNode(node.id)
    if (updated) bindStyleVariables(ctx.graph, updated, kind, styleId)
  }

  /** Gives the layers of `nodeIds` that can use it a style; the selected characters of a text being edited. */
  function applyStyle(kind: SharedStyleKind, nodeIds: readonly string[], styleId: string): void {
    if (!ctx.graph.getSharedStyleNode(styleId, sharedStyleTypeForKind(kind))) return
    const label = `Apply ${kind} style`
    step(label, () => {
      for (const node of targets(kind, nodeIds)) applyTo(node, kind, styleId, label)
    })
  }

  /** Takes the layers' style of `kind` off them; they keep the values it gave. */
  function detachStyle(kind: SharedStyleKind, nodeIds: readonly string[]): void {
    const label = `Detach ${kind} style`
    step(label, () => {
      for (const node of targets(kind, nodeIds)) {
        if (editsCharacters(node.id) && (kind === 'text' || kind === 'fill')) {
          updateNodeWithUndo(
            node.id,
            kind === 'text' ? { textStyleId: null } : { fillStyleId: null },
            label
          )
          continue
        }
        const changes = styleChanges(ctx.graph, node, kind, '')
        if (changes) updateNodeWithUndo(node.id, changes, label)
      }
    })
  }

  /** Makes a local style and returns its ID, or null when `name` is empty. */
  function createStyle(options: CreateStyleOptions): string | null {
    const { kind, fromNodeId, applyTo: users = [] } = options
    const name = cleanStyleName(options.name)
    if (!name) return null
    const layer = fromNodeId === undefined ? undefined : ctx.graph.getNode(fromNodeId)
    const source = layer && { ...layer, ...selectionStyle(layer) }
    const type = sharedStyleTypeForKind(kind)
    return step(`Create ${kind} style`, () => {
      const style = createSharedStyle(ctx.graph, type, {
        ...(source ? layerStyleValues(source, kind) : blankStyleValues(type)),
        name,
        symbolDescription: options.description ?? ''
      })
      if (source) bindLayerStyleValues(ctx.graph, style, source, kind)
      const styleId = style.source.id ?? ''
      if (users.length > 0) applyStyle(kind, users, styleId)
      return styleId
    })
  }

  /** Renames a style; `/` in the name moves it between folders. An empty name changes nothing. */
  function renameStyle(styleId: string, name: string): void {
    const style = localStyle(styleId)
    const next = cleanStyleName(name)
    if (!next || next === style.name) return
    step('Rename style', () => ctx.graph.updateNode(style.id, { name: next }))
  }

  /** Renames a folder of styles of one type, and so every style in it and its folders. */
  function renameStyleFolder(type: SharedStyleType, folder: string, name: string): void {
    const next = cleanStyleName(name)
    if (!next || next === folder) return
    step('Rename style folder', () => {
      for (const style of localStyleNodes(ctx.graph, type)) {
        const renamed = renamedInFolder(style.name, folder, next)
        if (renamed !== null) ctx.graph.updateNode(style.id, { name: renamed })
      }
    })
  }

  function setStyleDescription(styleId: string, description: string): void {
    const style = localStyle(styleId)
    if (style.symbolDescription === description) return
    step('Edit style description', () =>
      ctx.graph.updateNode(style.id, { symbolDescription: description })
    )
  }

  /**
   * Runs `edit`, which changes the layer that keeps the style's values, and gives them to every
   * layer and text range that uses the style, in instances too, as one undo step.
   */
  function editStyle(
    styleId: string,
    edit: (style: SceneNode) => void,
    label = 'Edit style',
    coalesceKey?: string
  ): void {
    const style = localStyle(styleId)
    step(
      label,
      () => {
        edit(style)
        const edited = ctx.graph.getNode(style.id)
        if (edited) restyle(edited)
      },
      coalesceKey
    )
  }

  /** Changes a style's values. A text value set here replaces the variable that gave it. */
  function updateStyle(styleId: string, changes: Partial<SceneNode>, label = 'Edit style'): void {
    editStyle(
      styleId,
      (style) => {
        const moved = TEXT_BINDABLE_FIELDS.filter(
          (field) =>
            !changes.boundVariables &&
            Object.hasOwn(style.boundVariables, field) &&
            Object.hasOwn(changes, field) &&
            !isEqual(changes[field], style[field])
        )
        // A face set by weight or slant lets go of the variable that named its style, and back.
        const face = faceBindingsEditedBy(changes).filter(
          (field) => !changes.boundVariables && Object.hasOwn(style.boundVariables, field)
        )
        updateNodeWithUndo(style.id, changes, label)
        for (const field of [...moved, ...face]) ctx.graph.unbindVariable(style.id, field)
      },
      label
    )
  }

  /** Copies a style, listed right after it, and returns the copy's ID. */
  function duplicateStyle(styleId: string, name: string): string | null {
    const style = localStyle(styleId)
    const { sharedStyleType: type } = style
    const copyName = cleanStyleName(name)
    if (!type || !copyName) return null
    return step('Duplicate style', () => {
      const kind = type === 'FILL' ? 'fill' : (type.toLowerCase() as 'text' | 'effect' | 'grid')
      const copy = createSharedStyle(
        ctx.graph,
        type,
        {
          ...layerStyleValues(style, kind),
          name: copyName,
          symbolDescription: style.symbolDescription
        },
        style
      )
      bindLayerStyleValues(ctx.graph, copy, style, kind)
      return copy.source.id
    })
  }

  /** Deletes styles; what used them keeps the values they gave, as in Figma. */
  function deleteStyles(styleIds: readonly string[]): void {
    const styles = styleIds.map(localStyle)
    if (styles.length === 0) return
    step(styles.length > 1 ? 'Delete styles' : 'Delete style', () => {
      for (const style of styles) {
        releaseUsers(ctx.graph, style, updateUser)
        ctx.graph.deleteNode(style.id)
      }
    })
  }

  /** Lists a style right before or after another of its type, in that style's folder. */
  function moveStyle(styleId: string, targetId: string, side: 'before' | 'after'): void {
    const style = localStyle(styleId)
    const target = localStyle(targetId)
    const { sharedStyleType: type } = style
    if (style === target || !type || target.sharedStyleType !== type) return
    step('Reorder styles', () => {
      const others = localStyleNodes(ctx.graph, type).filter((other) => other.id !== style.id)
      const place = others.findIndex((other) => other.id === target.id) + Number(side === 'after')
      orderSharedStyles(ctx.graph, others.toSpliced(place, 0, style))
      const folder = styleFolder(target.name)
      const name = cleanStyleName(`${folder}/${styleLeafName(style.name)}`)
      if (name !== style.name) ctx.graph.updateNode(style.id, { name })
    })
  }

  return {
    createStyle,
    applyStyle,
    detachStyle,
    renameStyle,
    renameStyleFolder,
    setStyleDescription,
    editStyle,
    updateStyle,
    duplicateStyle,
    deleteStyles,
    moveStyle
  }
}
