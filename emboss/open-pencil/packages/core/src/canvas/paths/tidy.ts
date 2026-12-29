import type { Path } from '@open-pencil/canvaskit'
import type { VectorNetwork } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { simplifyNetwork } from '#core/vector/simplify'

import { pathToNetwork } from './network'

/** How far a tidied outline may stray: Skia's path operations split curves into many parts. */
const TIDY = 0.02

/** What a path operation made as a vector network, in as few points as draw it. */
export function tidyNetwork(r: SkiaRenderer, path: Path): VectorNetwork {
  return simplifyNetwork(pathToNetwork(r, path, { x: 0, y: 0 }), TIDY)
}
