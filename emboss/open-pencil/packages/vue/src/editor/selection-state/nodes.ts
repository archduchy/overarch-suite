import { tryOnScopeDispose, watchImmediate } from '@vueuse/core'
import { mapValues } from 'es-toolkit/object'
import { isEqual, isPlainObject } from 'es-toolkit/predicate'
import { computed, shallowReactive, shallowRef } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { useEditor } from '#vue/editor/context'
import { useRetainedActivity } from '#vue/lifecycle/retention/context'

export interface SelectedNodeState {
  /** The fields a selected text's shown characters differ in, on any selected layer. */
  mixedFields: ComputedRef<ReadonlySet<MixedTextField>>
  nodes: ComputedRef<SceneNode[]>
  node: ComputedRef<SceneNode | null>
  dispose: () => void
}

/**
 * The selected layers as the panel shows them: text has the style of its first character, or of
 * its selected characters while it is edited, which the panel then edits.
 */
export function selectedNodesAsShown(editor: Editor): SceneNode[] {
  if (editor.state.editingTextId) void editor.state.textSelectionVersion
  return editor.getSelectedNodes().map((node) => {
    const style = editor.getTextSelectionStyle(node)
    return style ? { ...node, ...style } : node
  })
}

/** The style fields a text's shown characters can differ in, with the styles they use. */
export type MixedTextField = keyof SceneNode

/**
 * The style fields the characters the panel shows of `node` differ in, which it shows as mixed, as
 * Figma does: its selected characters while it is edited, or all of them.
 */
export function mixedTextFields(editor: Editor, node: SceneNode): ReadonlySet<MixedTextField> {
  const mixed = new Set<MixedTextField>()
  const [first, ...others] = editor.getTextSelectionStyles(node)
  if (others.length === 0) return mixed
  for (const field of Object.keys(first) as MixedTextField[]) {
    if (others.some((style) => !isEqual(style[field], first[field]))) mixed.add(field)
  }
  return mixed
}

/** A copy of a plain value that shares nothing with it. */
function copyValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyValue)
  if (isPlainObject(value)) return mapValues(value, copyValue)
  return typeof value === 'object' && value !== null ? structuredClone(value) : value
}

/** A copy of a layer: as `structuredClone` makes, many times faster on a layer's small records. */
function copyNode(node: SceneNode): SceneNode {
  const copy = { ...node }
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'object' && value !== null)
      Object.assign(copy, { [key]: copyValue(value) })
  }
  return shallowReactive(copy)
}

/** The selected layers as every panel of one editor shows them, copied once for all of them. */
interface SelectedCopies {
  nodes: ComputedRef<SceneNode[]>
  mixedFields: ComputedRef<ReadonlySet<MixedTextField>>
  /** Keeps the copies following the document until the returned function is called. */
  follow: () => () => void
}

function createSelectedCopies(editor: Editor): SelectedCopies {
  const revision = shallowRef(0)
  /** The current copies by id, or null when the next read makes new ones. */
  let current: ReadonlyMap<string, SceneNode> | null = null
  /** Whether a panel that stopped following still shows the current copies. */
  let held = false
  let followers = 0
  let subscriptions: (() => void)[] = []

  // An event only marks the copies stale: an edit of many layers sends one for each, and copying
  // the selection on every one would cost the square of its size.
  const refresh = () => {
    current = null
    revision.value++
  }
  const nodes = computed<SceneNode[]>(() => {
    void revision.value
    void editor.state.sceneVersion
    void editor.state.currentPageId
    const copies = selectedNodesAsShown(editor).map(copyNode)
    current = new Map(copies.map((node) => [node.id, node]))
    held = false
    return copies
  })
  const mixedFields = computed<ReadonlySet<MixedTextField>>(() => {
    void revision.value
    void editor.state.sceneVersion
    void editor.state.textSelectionVersion
    return new Set(editor.getSelectedNodes().flatMap((node) => [...mixedTextFields(editor, node)]))
  })

  function updatePreview(id: string, changes: Partial<SceneNode>) {
    const selected = current?.get(id)
    if (!selected || !editor.state.selectedIds.has(id)) return
    // What a panel that stopped following shows stays as it was, so the others get new copies.
    if (held) refresh()
    else Object.assign(selected, copyValue(changes))
  }

  function follow() {
    if (followers++ === 0) {
      refresh()
      subscriptions = [
        editor.onEditorEvent('node:previewUpdated', updatePreview),
        editor.onEditorEvent('node:updated', (id) => {
          if (editor.state.selectedIds.has(id)) refresh()
        }),
        editor.onEditorEvent('selection:changed', refresh),
        editor.onEditorEvent('graph:replaced', refresh),
        editor.onEditorEvent('page:changed', refresh),
        editor.onEditorEvent('node:created', refresh),
        editor.onEditorEvent('node:deleted', refresh),
        editor.onEditorEvent('node:reparented', refresh),
        editor.onEditorEvent('node:reordered', refresh)
      ]
    }
    return () => {
      held = true
      if (--followers > 0) return
      for (const stop of subscriptions) stop()
      subscriptions = []
    }
  }
  return { nodes, mixedFields, follow }
}

const copiesByEditor = new WeakMap<Editor, SelectedCopies>()

function selectedCopies(editor: Editor): SelectedCopies {
  const existing = copiesByEditor.get(editor)
  if (existing) return existing
  const created = createSelectedCopies(editor)
  copiesByEditor.set(editor, created)
  return created
}

/**
 * A panel's view of the selected layers: copies with property-level preview tracking, which never
 * proxy the graph. The panels of one editor share the copies, so an edit copies the selection
 * once however many of them show it. While `active` is false the panel keeps the layers it last
 * showed, and disposed it follows no more previews.
 */
export function createSelectedNodeState(
  editor: Editor,
  active?: Readonly<Ref<boolean>>
): SelectedNodeState {
  const copies = selectedCopies(editor)
  const disposed = shallowRef(false)

  function shown<T>(source: ComputedRef<T>): ComputedRef<T> {
    let shownVersion = -1
    return computed<T>((previous) => {
      const kept = previous !== undefined
      if (kept && active?.value === false) return previous
      if (kept && disposed.value && editor.state.sceneVersion === shownVersion) return previous
      shownVersion = editor.state.sceneVersion
      return source.value
    })
  }
  const nodes = shown(copies.nodes)
  const mixedFields = shown(copies.mixedFields)
  const node = computed(() => (nodes.value.length === 1 ? nodes.value[0] : null))

  const stop = watchImmediate(
    () => active?.value ?? true,
    (enabled, _previous, onCleanup) => {
      if (enabled) onCleanup(copies.follow())
    },
    { flush: 'sync' }
  )
  return {
    nodes,
    node,
    mixedFields,
    dispose: () => {
      disposed.value = true
      stop()
    }
  }
}

export function useSelectedNodeState(editor = useEditor()): SelectedNodeState {
  const state = createSelectedNodeState(editor, useRetainedActivity())
  tryOnScopeDispose(state.dispose)
  return state
}
