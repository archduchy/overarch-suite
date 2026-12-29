import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { renameStillPaintImage } from '@open-pencil/scene-graph/paints'
import {
  pictureChanges,
  pictureOriginalHashes,
  pictureOriginalOf
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

const fillOf = (imageHash: string): Fill => ({
  type: 'IMAGE',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  imageHash,
  imageScaleMode: 'FILL'
})

function picture(hash = 'photo') {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  return graph.createNode('RECTANGLE', page.id, { fills: [fillOf(hash)] })
}

describe('the picture an edited one came from', () => {
  test('is kept with the layer until its picture goes', () => {
    const node = picture()
    expect(pictureOriginalOf(node, node.fills[0])).toBeNull()
    Object.assign(node, pictureChanges(node, 0, fillOf('cut'), 'photo'))
    expect(pictureOriginalOf(node, node.fills[0])).toBe('photo')
    expect(pictureOriginalHashes(node)).toEqual(['photo'])
    expect(layerMediaHashes(node)).toEqual(['cut', 'photo'])

    const back = pictureChanges(node, 0, fillOf('photo'), null)
    expect(back.pluginData).toEqual([])
    const other = pictureChanges(node, 0, fillOf('other'), null)
    expect(other.pluginData).toEqual([])
  })

  test('is not asked for once another picture was put in its place elsewhere', () => {
    const node = picture()
    Object.assign(node, pictureChanges(node, 0, fillOf('cut'), 'photo'))
    node.fills = [fillOf('replaced in Figma')]
    expect(pictureOriginalOf(node, node.fills[0])).toBeNull()
    expect(layerMediaHashes(node)).toEqual(['replaced in Figma'])
  })

  test('both names follow when a file names its pictures by their content', () => {
    const node = picture()
    const { pluginData } = pictureChanges(node, 0, fillOf('cut'), 'photo')
    const [entry] = pluginData
    const names: Record<string, string> = { cut: 'cut-sha1', photo: 'photo-sha1' }
    const renamed = renameStillPaintImage(entry.key, entry.value, (name) => names[name] ?? null)
    expect(JSON.parse(renamed ?? '')).toEqual({ image: 'cut-sha1', original: 'photo-sha1' })
    const one = renameStillPaintImage(entry.key, entry.value, (name) =>
      name === 'photo' ? 'photo-sha1' : null
    )
    expect(JSON.parse(one ?? '')).toEqual({ image: 'cut', original: 'photo-sha1' })
    expect(renameStillPaintImage(entry.key, entry.value, () => null)).toBeNull()
  })
})
