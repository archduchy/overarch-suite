import { styleFolder } from '@open-pencil/core'
import type { SceneNode, SharedStyleType } from '@open-pencil/scene-graph'

/** The order the panel lists the types of styles in, as Figma does. */
export const STYLE_TYPES = ['TEXT', 'FILL', 'EFFECT', 'GRID'] as const satisfies SharedStyleType[]

export interface StyleFolder {
  /** Its path, such as `Brand/Primary`; empty for the styles in no folder. */
  path: string
  styles: SceneNode[]
}

/**
 * Styles by folder: the ones in no folder first, then each folder where its first style is, so
 * the list keeps the styles' own order.
 */
export function stylesByFolder(styles: readonly SceneNode[]): StyleFolder[] {
  const folders = new Map<string, SceneNode[]>()
  for (const style of styles) {
    const path = styleFolder(style.name)
    const folder = folders.get(path)
    if (folder) folder.push(style)
    else folders.set(path, [style])
  }
  return [...folders]
    .map(([path, entries]) => ({ path, styles: entries }))
    .sort((left, right) => Number(left.path !== '') - Number(right.path !== ''))
}

/** Every folder of `styles` and the folders around them, which a style can move into. */
export function styleFolderPaths(styles: readonly SceneNode[]): string[] {
  const paths = new Set<string>()
  for (const style of styles) {
    const folder = styleFolder(style.name)
    if (!folder) continue
    const parts = folder.split('/')
    parts.forEach((_, index) => paths.add(parts.slice(0, index + 1).join('/')))
  }
  return [...paths]
}
