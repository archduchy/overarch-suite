import type { SceneGraph } from '@open-pencil/scene-graph'

import { PictureImages } from './images'
import { PictureStore } from './store'

/** Lets `graph` hold painted pictures from now on, beside the images it has. */
export function ensurePictureStore(graph: SceneGraph): PictureImages {
  if (graph.images instanceof PictureImages) return graph.images
  const images = new PictureImages(graph, graph.images, new PictureStore())
  graph.images = images
  return images
}
