import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { getCanvasKit } from '#core/canvaskit'
import { createCanvasKitRasterCodec, type RGBAImage } from '#core/io/formats/raster'
import { convertScreen, robloxModel, type RobloxScreen } from '#core/io/formats/roblox'
import { encodePNG } from '#core/io/formats/roblox/pictures/png'
import {
  hidesOverlap,
  LONGEST_PICTURE_SIDE,
  tilesOf,
  tilingFor
} from '#core/io/formats/roblox/pictures/tiles'

import { solid } from './awkward'
import { drawModel } from './draw'
import { readModel } from './studio'

const SKY: Color = { r: 0.95, g: 0.8, b: 0.3, a: 1 }
const HILL: Color = { r: 0.1, g: 0.2, b: 0.4, a: 1 }

/** A made-up menu as large as a screen: shapes across its middles, and a title. */
function wideMenu(fills = [solid(SKY)]) {
  const graph = new SceneGraph()
  const screen = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Menu',
    width: 1920,
    height: 1080,
    clipsContent: true,
    fills
  })
  const shape = (x: number, y: number, width: number, height: number) =>
    graph.createNode('POLYGON', screen.id, {
      name: 'Hill',
      x,
      y,
      width,
      height,
      pointCount: 6,
      fills: [solid(HILL)]
    })
  shape(700, 300, 520, 460)
  shape(-200, 700, 1400, 600)
  shape(1100, 60, 300, 260)
  graph.createNode('TEXT', screen.id, {
    name: 'Title',
    text: 'Play',
    x: 80,
    y: 60,
    width: 200,
    height: 60,
    fontSize: 48,
    fontFamily: 'Inter',
    fills: [solid(HILL)]
  })
  return { graph, screen }
}

const isTile = ({ name }: { name: string }) => name.startsWith('Background')

/** `screen` with its tiles put together to one picture larger than Roblox keeps. */
async function untiled(screen: RobloxScreen) {
  const codec = createCanvasKitRasterCodec(await getCanvasKit())
  const tiles = screen.root.children.filter(isTile)
  const last = tiles[tiles.length - 1]
  const scale = (last.picture?.width ?? 0) / last.box.width
  const width = Math.round(screen.root.box.width * scale)
  const height = Math.round(screen.root.box.height * scale)
  const whole: RGBAImage = { width, height, data: new Uint8Array(width * height * 4) }
  for (const { box, picture } of tiles) {
    const image = picture && (await codec.decode(picture.bytes))
    if (!image) throw new Error('A tile cannot be read')
    const [left, top] = [Math.round(box.x * scale), Math.round(box.y * scale)]
    for (let y = 0; y < image.height; y++)
      whole.data.set(
        image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4),
        ((top + y) * width + left) * 4
      )
  }
  const picture = {
    name: 'Whole',
    file: 'Whole.png',
    width,
    height,
    bytes: encodePNG(whole),
    why: '',
    layers: []
  }
  const kept = screen.root.children.filter((child) => !isTile(child))
  const back = { ...last, name: 'Whole', box: screen.root.box, picture }
  return {
    ...screen,
    root: { ...screen.root, children: [back, ...kept] },
    pictures: [...screen.pictures, picture]
  }
}

async function drawnAt(screen: RobloxScreen, width: number, height: number) {
  const { gui } = readModel(robloxModel(screen))
  const pictures = new Map(screen.pictures.map(({ name, bytes }) => [name, bytes]))
  return drawModel(await getCanvasKit(), gui, pictures, width, height)
}

/** Sizes that put the edges between tiles on whole pixels of the display, and inside them. */
const DISPLAYS = [
  [1920, 1080],
  [1366, 768],
  [1021, 577],
  [853, 481],
  [667, 375],
  [2560, 1440],
  [812, 1200]
] as const

/** What a tile's edge may be off by, as its first pixels blend with none of the tile before. */
const HARDLY_SEEN = 10

describe('a large background in tiles', () => {
  test('takes as few pictures as stay sharp', () => {
    const size = (width: number, height: number) => ({ width, height })
    expect(tilingFor(size(500, 400), 2)).toEqual({ columns: 1, rows: 1, scale: 2 })
    expect(tilingFor(size(390, 844), 1)).toEqual({ columns: 1, rows: 1, scale: 1 })
    expect(tilingFor(size(390, 844), 2)).toEqual({ columns: 1, rows: 2, scale: 2 })
    expect(tilingFor(size(1920, 1080), 1)).toEqual({ columns: 2, rows: 2, scale: 1 })
    expect(tilingFor(size(1920, 1080), 2)).toEqual({ columns: 2, rows: 2, scale: 1 })
    expect(tilingFor(size(1280, 720), 2)).toMatchObject({ columns: 2, rows: 1 })
    expect(tilingFor(size(4000, 4000), 2)).toMatchObject({ columns: 2, rows: 2, scale: 0.51 })
  })

  test('covers every pixel, each tile within Roblox’s limit', () => {
    for (const [width, height] of [
      [2040, 2040],
      [1921, 1081],
      [780, 1688]
    ]) {
      const tiles = tilesOf({ width, height }, { columns: 2, rows: 2, scale: 1 })
      expect(tiles.map(({ side }) => side)).toEqual([
        'top left',
        'top right',
        'bottom left',
        'bottom right'
      ])
      const last = tiles[3]
      expect([last.x + last.width, last.y + last.height]).toEqual([width, height])
      expect([tiles[0].x, tiles[0].y]).toEqual([0, 0])
      expect(tiles[0].width).toBeGreaterThan(last.x)
      expect(tiles[0].height).toBeGreaterThan(last.y)
      for (const tile of tiles)
        expect(Math.max(tile.width, tile.height)).toBeLessThanOrEqual(LONGEST_PICTURE_SIDE)
    }
  })

  test('is not cut where what is behind would show twice through the overlap', () => {
    const image = { width: 40, height: 10, data: new Uint8Array(1600).fill(255) }
    const tiles = tilesOf(image, { columns: 2, rows: 1, scale: 1 })
    expect(hidesOverlap(image, tiles)).toBe(true)
    image.data[3] = 100
    expect(hidesOverlap(image, tiles)).toBe(true)
    image.data[22 * 4 + 3] = 254
    expect(hidesOverlap(image, tiles)).toBe(false)
  })

  test('shows no edge between its tiles, whatever the size of the display', async () => {
    const { graph, screen } = wideMenu()
    const made = await convertScreen(graph, screen.id, { background: 'one', text: 'pictures' })
    expect(made.root.children.map(({ name }) => name)).toEqual([
      'Background top left',
      'Background top right',
      'Background bottom left',
      'Background bottom right',
      'Title'
    ])
    const whole = await untiled(made)
    for (const [width, height] of DISPLAYS) {
      const tiled = await drawnAt(made, width, height)
      const one = await drawnAt(whole, width, height)
      // Where the screen itself ends inside a pixel of the display, that pixel is no edge of a tile.
      const most = tiled.reduce(
        (max, value, at) =>
          one[at - (at % 4) + 3] === 255 ? Math.max(max, Math.abs(value - one[at])) : max,
        0
      )
      expect([width, height, most <= HARDLY_SEEN ? 'same' : most]).toEqual([width, height, 'same'])
    }
  })

  test('stays one picture where it is see-through', async () => {
    const { graph, screen } = wideMenu([])
    const made = await convertScreen(graph, screen.id, { background: 'one' })
    expect(made.pictures.map(({ name, width, height }) => [name, width, height])).toEqual([
      ['Background', 1024, 576]
    ])
    expect(made.root.picture?.name).toBe('Background')
  })
})
