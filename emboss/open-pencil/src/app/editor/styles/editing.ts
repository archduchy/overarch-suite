import { pick } from 'es-toolkit/object'
import { shallowReactive } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/session'

/** What a style's editor keeps to itself, so the canvas's selection and handles stay as they are. */
type OwnState = Pick<
  EditorStore['state'],
  'selectedIds' | 'editingTextId' | 'gradientEdit' | 'meshEdit' | 'shaderEdit' | 'blurRampEdit'
>

/**
 * The store of a shared style's editor: `store` with the layer that keeps the style's values as
 * its selection, so the panel's own sections edit them. Each edit also changes everything that
 * uses the style, in the same undo step. A value still being scrubbed changes only the style's
 * layer, and what uses it follows on commit.
 */
export function styleEditingStore(
  store: EditorStore,
  styleId: string,
  nodeId: string
): EditorStore {
  const own = shallowReactive<OwnState>({
    selectedIds: new Set([nodeId]),
    editingTextId: null,
    gradientEdit: null,
    meshEdit: null,
    shaderEdit: null,
    blurRampEdit: null
  })
  const state = new Proxy(store.state, {
    get: (target, key) => Reflect.get(Object.hasOwn(own, key) ? own : target, key),
    set: (target, key, value) => Reflect.set(Object.hasOwn(own, key) ? own : target, key, value)
  })
  const layer = () => store.graph.getNode(nodeId)

  /** Runs `edit` as an edit of the style when it is the style's layer that changes. */
  function edit<T>(id: string, label: string, run: () => T): T {
    if (id !== nodeId) return run()
    let result: { value: T } | undefined
    store.editStyle(
      styleId,
      () => {
        result = { value: run() }
      },
      label
    )
    if (!result) throw new Error('The style was not edited')
    return result.value
  }

  const overrides: Partial<EditorStore> = {
    state,
    getSelectedNodes: () => {
      const node = layer()
      return node ? [node] : []
    },
    getSelectedNode: () => layer(),
    updateNodeWithUndo: (id, changes, label) => {
      if (id === nodeId) store.updateStyle(styleId, changes, label)
      else store.updateNodeWithUndo(id, changes, label)
    },
    commitNodeUpdate: (id, previous, label) => {
      const node = layer()
      if (id !== nodeId || !node) {
        store.commitNodeUpdate(id, previous, label)
        return
      }
      // What was previewed goes back first, so the step holds the whole change.
      const next = structuredClone(pick(node, Object.keys(previous) as (keyof SceneNode)[]))
      store.updateNode(id, previous)
      store.updateStyle(styleId, next, label)
    },
    bindVariable: (id, path, variableId) =>
      edit(id, 'Bind variable', () => store.bindVariable(id, path, variableId)),
    unbindVariable: (id, path) => edit(id, 'Unbind variable', () => store.unbindVariable(id, path)),
    setShaderPaint: (ids, ...change) =>
      edit(ids[0] ?? '', 'Edit style', () => store.setShaderPaint(ids, ...change)),
    setMeshPaint: (ids, ...change) =>
      edit(ids[0] ?? '', 'Edit style', () => store.setMeshPaint(ids, ...change)),
    setShaderEffect: (ids, ...change) =>
      edit(ids[0] ?? '', 'Edit style', () => store.setShaderEffect(ids, ...change)),
    setShaderEffects: (ids, ...change) =>
      edit(ids[0] ?? '', 'Edit style', () => store.setShaderEffects(ids, ...change))
  }
  return new Proxy(store, {
    get: (target, key) => Reflect.get(Object.hasOwn(overrides, key) ? overrides : target, key)
  })
}
