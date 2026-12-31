import { getTool } from '#core-tests/helpers/tools'

import { SceneGraph } from '@open-pencil/scene-graph'
import { colorToHex } from '@open-pencil/scene-graph/color'
import { expectDefined } from '@open-pencil/test-support/assert'

import { FigmaAPI } from '#core/figma-api'
import { headlessRenderNodes } from '#core/io/formats/raster/headless'
import { decodePicture } from '#core/pixels/decode'

interface Made {
  id: string
  name: string
  added?: boolean
}

export interface InkAnswer {
  results: Made[]
  [field: string]: unknown
}

export function setupInk() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  const pageId = figma.currentPageId
  const call = async (name: string, args: Record<string, unknown>) =>
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Every drawing tool answers so.
    (await getTool(name).execute(figma, args)) as InkAnswer
  const layer = (id: string) => expectDefined(graph.getNode(id), id)
  /** The one layer a call made or changed. */
  const made = async (name: string, args: Record<string, unknown>) =>
    layer(expectDefined((await call(name, args)).results[0], 'result').id)
  const picture = async (ids: string[], scale = 1) =>
    expectDefined(await headlessRenderNodes(graph, pageId, ids, { scale }), 'picture')
  /** The colour a picture of `ids` shows at a place from its top left corner. */
  const colorsAt = async (ids: string[], places: [x: number, y: number][]) => {
    const grid = expectDefined(await decodePicture(await picture(ids), null), 'pixels')
    return places.map(([x, y]) => {
      const [r, g, b, a] = grid.colorAt(x, y)
      return a === 0 ? 'none' : colorToHex({ r: r / 255, g: g / 255, b: b / 255, a: 1 })
    })
  }
  return { graph, figma, pageId, call, layer, made, picture, colorsAt }
}
