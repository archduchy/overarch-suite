import type { SceneNode, TextPathData } from '@open-pencil/scene-graph'

export * from './caret'
export * from './chain'
export * from './fitting'
export * from './layout'
export * from './sampling'

export function getTextPathData(node: SceneNode): TextPathData | null {
  return node.textPathData
}
