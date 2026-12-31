import { describe, expect, test } from 'bun:test'

import { solid } from '#core-tests/io/formats/roblox/awkward'
import { movingShop } from '#core-tests/io/formats/roblox/moving'
import { inflateSync } from 'fflate'
import { toUint8Array } from 'js-base64'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { getCanvasKit } from '#core/canvaskit'
import { FigmaAPI } from '#core/figma-api'
import { createCanvasKitRasterCodec } from '#core/io/formats/raster'
import { convertScreen } from '#core/io/formats/roblox/screen'
import { exportRobloxScript } from '#core/tools/roblox'

const GOLD = solid({ r: 1, g: 0.8, b: 0.1, a: 1 })

async function shopWithStars() {
  const { graph, screen } = movingShop()
  for (const [name, size] of [
    ['Medal', 200],
    ['Spark', 60]
  ] as const)
    graph.createNode('STAR', screen.id, {
      name,
      x: 500,
      y: 60,
      width: size,
      height: size,
      pointCount: 5,
      fills: [GOLD]
    })
  const figma = new FigmaAPI(graph)
  const codec = createCanvasKitRasterCodec(await getCanvasKit())
  figma.rasterCodec = codec
  const run = async (args: Parameters<typeof exportRobloxScript.execute>[1]) =>
    (await exportRobloxScript.execute(figma, args)) as Record<string, unknown> & { text: string }
  return { graph, screen, codec, run }
}

function idOf(graph: SceneGraph, name: string): string {
  const id = [...graph.getAllNodes()].find((node) => node.name === name)?.id
  if (id === undefined) throw new Error(`No layer "${name}"`)
  return id
}

/** The pixels a script holds for a picture, read the way its Luau reads them. */
function pixelsIn(script: string, name: string) {
  const entry = new RegExp(
    `name = "${name}", width = (\\d+), height = (\\d+), data = \\{([^}]*)\\}`
  ).exec(script)
  if (!entry) throw new Error(`"${name}" is not in the script`)
  const [, width, height, lines] = entry
  const pixels = inflateSync(toUint8Array(lines.replace(/[^A-Za-z0-9+/=]/g, '')))
  const stride = Number(width) * 4
  for (let at = stride; at < pixels.length; at++) pixels[at] += pixels[at - stride]
  return { width: Number(width), height: Number(height), pixels }
}

describe('export_roblox_script', () => {
  test('test_screen makes the objects and only takes out the test screen before it', async () => {
    const { graph, screen, run } = await shopWithStars()
    const {
      text,
      uploads,
      file_name: name
    } = await run({
      kind: 'test_screen',
      id: screen.id
    })
    expect(name).toBe('Shop test screen.luau')
    const why = 'Roblox has no object of its shape'
    expect(uploads).toEqual([
      { name: 'Medal', width: 200, height: 200, why, layers: [idOf(graph, 'Medal')] },
      { name: 'Spark', width: 60, height: 60, why, layers: [idOf(graph, 'Spark')] }
    ])
    expect(text).toContain('{ 0, "ScreenGui", { Name = "Emboss test Shop"')
    expect(text).toContain('["EmbossTest"] = "Shop"')
    expect(text).toContain('object:GetAttribute("EmbossTest") == design')
    expect(text).toContain('local motion = nil')
    expect(text).not.toMatch(/SavePlace|PublishAsync|CreateAssetAsync|:Destroy\(/)
  })

  test('test_screen takes the motion script in as text', async () => {
    const { screen, run } = await shopWithStars()
    const motion = await run({ kind: 'motion', id: screen.id })
    const made = await run({ kind: 'test_screen', id: screen.id, motion: true })
    expect(made.text).toContain(`[=[\n${motion.text}]=]`)
    expect(made.not_written).toEqual(['Banner: width'])
    expect(made.buttons).toEqual(motion.buttons)
  })

  test('pictures holds the exact pixels while they fit', async () => {
    const { graph, screen, codec, run } = await shopWithStars()
    const { text, pictures } = await run({ kind: 'pictures', id: screen.id })
    expect(pictures).toEqual([
      { name: 'Medal', width: 200, height: 200, full: null },
      { name: 'Spark', width: 60, height: 60, full: null }
    ])
    const made = await convertScreen(graph, screen.id, { scale: 1 })
    for (const { name, bytes } of made.pictures) {
      const image = codec.decode(bytes)
      const held = pixelsIn(text, name)
      expect({ width: held.width, height: held.height }).toEqual({
        width: image?.width ?? 0,
        height: image?.height ?? 0
      })
      expect(Buffer.from(held.pixels).equals(Buffer.from(image?.data ?? []))).toBe(true)
    }
  })

  test('pictures makes them smaller for a short script, and says so', async () => {
    const { screen, run } = await shopWithStars()
    const { text, pictures } = await run({
      kind: 'pictures',
      id: screen.id,
      max_characters: 12_000
    })
    expect(text.length).toBeLessThanOrEqual(12_000)
    const [medal] = pictures as { width: number; full: unknown }[]
    expect(medal.width).toBeLessThan(200)
    expect(medal.full).toEqual({ width: 200, height: 200 })
    expect(pixelsIn(text, 'Medal').width).toBe(medal.width)
  })

  test('pictures takes a choice of them and names one that is not there', async () => {
    const { screen, run } = await shopWithStars()
    const { pictures } = await run({ kind: 'pictures', id: screen.id, pictures: ['Spark'] })
    expect(pictures).toHaveLength(1)
    await expect(run({ kind: 'pictures', id: screen.id, pictures: ['Moon'] })).rejects.toThrow(
      'It has: Medal, Spark'
    )
  })

  test('read_screen needs no layer and only reads', async () => {
    const { run } = await shopWithStars()
    const { text } = await run({ kind: 'read_screen', screen: 'Shop "2"' })
    expect(text).toContain('local wanted = "Shop \\"2\\""')
    expect(text).not.toMatch(/\.Parent = |Instance\.new|:SetAttribute/)
  })

  test('refuses what a kind does not take, and a layer that is missing', async () => {
    const { graph, screen, run } = await shopWithStars()
    await expect(run({ kind: 'read_screen', id: screen.id })).rejects.toThrow('not a layer')
    await expect(run({ kind: 'motion', id: screen.id, motion: true })).rejects.toThrow(
      'takes no motion'
    )
    await expect(run({ kind: 'test_screen' })).rejects.toThrow('needs the id')
    const still = graph.createNode('FRAME', graph.getPages()[0].id, {
      name: 'Still',
      width: 100,
      height: 100
    })
    await expect(run({ kind: 'motion', id: still.id })).rejects.toThrow('Nothing in "Still" moves')
    await expect(run({ kind: 'pictures', id: still.id })).rejects.toThrow('needs no pictures')
  })
})
