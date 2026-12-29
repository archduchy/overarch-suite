import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'

/** What must be picked before a command or control can do anything. */
export type AskNeed =
  | 'layer'
  | 'layers'
  | 'three-layers'
  | 'aligned'
  | 'text'
  | 'group'
  | 'picture'
  | 'frame'
  | 'copy'

const FRAMES: ReadonlySet<string> = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'])

function isPicture({ fills }: SceneNode): boolean {
  return fills.some((fill) => fill.type === 'IMAGE' && fill.visible)
}

/** One layer lines up with the frame around it, several with each other. */
function linesUp(store: EditorStore, picked: readonly SceneNode[]): boolean {
  if (picked.length !== 1) return picked.length > 1
  const { parentId } = picked[0]
  const parent = parentId ? store.graph.getNode(parentId) : undefined
  return parent !== undefined && parent.type !== 'CANVAS'
}

type Enough = (picked: readonly SceneNode[], store: EditorStore) => boolean

const ENOUGH: Readonly<Record<AskNeed, Enough>> = {
  layer: (picked) => picked.length > 0,
  layers: (picked) => picked.length > 1,
  'three-layers': (picked) => picked.length > 2,
  aligned: (picked, store) => linesUp(store, picked),
  text: (picked) => picked.some(({ type }) => type === 'TEXT'),
  group: (picked) => picked.some(({ type }) => type === 'GROUP'),
  picture: (picked) => picked.some(isPicture),
  frame: (picked) => picked.some(({ type }) => FRAMES.has(type)),
  copy: (picked) => picked.some(({ type }) => type === 'INSTANCE')
}

/** Whether what is selected is enough for a command that needs `need`. */
export function isPicked(store: EditorStore, need: AskNeed): boolean {
  return ENOUGH[need](store.getSelectedNodes(), store)
}
