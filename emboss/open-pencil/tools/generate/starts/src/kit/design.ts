import type { TreeNode } from '@open-pencil/design-jsx'

import type { TypeStyles } from './type'

/** Where a design puts its main components, one under the other. */
export type AddPart = (part: TreeNode) => Promise<string>

/** One ready start: a screen, and the components it is made of. */
export interface StartDesign {
  /** The file's name in `public/starts`. */
  id: string
  /** The name of the screen and its page. */
  name: string
  size: readonly [width: number, height: number]
  /** What the page shows around the screen. */
  canvas: string
  styles: TypeStyles
  /** Draws the components with `addPart`, which gives each one's id, and returns the screen. */
  draw(addPart: AddPart): Promise<TreeNode>
}
