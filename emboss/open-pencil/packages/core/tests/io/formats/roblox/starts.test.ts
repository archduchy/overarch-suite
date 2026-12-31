import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

import { uniq } from 'es-toolkit'
import { unzipSync } from 'fflate'

import { expectDefined } from '@open-pencil/test-support/assert'

import { populateAllFigPages, readFigFile } from '#core/io/formats/fig'
import {
  convertScreen,
  robloxArchive,
  robloxModel,
  type RobloxObject,
  type RobloxScreen
} from '#core/io/formats/roblox'
import { fillerScript } from '#core/io/formats/roblox/file/filler'
import { LONGEST_PICTURE_SIDE } from '#core/io/formats/roblox/pictures/tiles'

import { edgeDifference, expectPlaces, expectTextFits, lookDifference } from './compare'
import { drawnChildren, readModel, type StudioObject } from './studio'

const STARTS = `${import.meta.dir}/../../../../../../public/starts`
/** Thin edges fall a little apart where a picture of twice the size is drawn small. */
const SAME_LOOK = 0.002
/** The most a row or column at the screen's edge may be off on average, of 255. */
const SAME_EDGE = 1

/** How many pictures a design makes in parts, and with one picture, or its tiles, behind the rest. */
const PICTURES: Readonly<Record<string, [parts: number, one: number]>> = {
  'game-menu.fig': [38, 6],
  'inventory.fig': [19, 17],
  'phone.fig': [7, 8],
  'poster.fig': [13, 5],
  'shop.fig': [13, 15],
  'thumbnail.fig': [16, 6]
}

const textLayers = ({ root }: RobloxScreen) => {
  const inside = (object: RobloxObject): RobloxObject[] => [
    object,
    ...object.children.flatMap(inside)
  ]
  return inside(root).flatMap(({ text, nodeId }) => (text ? [nodeId] : []))
}

/** The names of the pictures the script for Studio finds in a model file and can fill in. */
function picturesFilled(screen: RobloxScreen): string[] {
  const inside = (object: StudioObject): StudioObject[] => [
    object,
    ...drawnChildren(object).flatMap(inside)
  ]
  const images = inside(readModel(robloxModel(screen)).gui).filter(({ className }) =>
    ['ImageLabel', 'ImageButton'].includes(className)
  )
  return uniq(images.flatMap(({ picture }) => (picture ? [picture] : []))).sort()
}

const names = readdirSync(STARTS).filter((name) => name.endsWith('.fig'))

async function openStart(name: string) {
  const graph = await readFigFile(new File([readFileSync(`${STARTS}/${name}`)], name))
  await populateAllFigPages(graph)
  const screen = expectDefined(graph.getChildren(graph.getPages()[0].id)[0], 'the screen')
  return { graph, screen }
}

test('all six ready-made designs are here', () => {
  expect(names).toHaveLength(6)
})

describe.each(names)('%s for Roblox', (name) => {
  test('stands where the design has it on two screens, and its text fits', async () => {
    const { graph, screen } = await openStart(name)
    const before = JSON.stringify([...graph.nodes.values()])
    const converted = await convertScreen(graph, screen.id)
    expectPlaces(graph, screen.id, converted)
    expectTextFits(converted)
    expect(JSON.stringify([...graph.nodes.values()])).toBe(before)
  })

  test('looks as the canvas draws it', async () => {
    const { graph, screen } = await openStart(name)
    expect(await lookDifference(graph, screen.id)).toBeLessThan(SAME_LOOK)
  })

  test.each(['parts', 'one'] as const)('looks so out to its very edges (%s)', async (kind) => {
    const { graph, screen } = await openStart(name)
    expect(await edgeDifference(graph, screen.id, kind)).toBeLessThan(SAME_EDGE)
  })

  test('looks as the canvas draws it with one picture behind it', async () => {
    const { graph, screen } = await openStart(name)
    const before = JSON.stringify([...graph.nodes.values()])
    expect(await lookDifference(graph, screen.id, 'one')).toBeLessThan(SAME_LOOK)
    expect(JSON.stringify([...graph.nodes.values()])).toBe(before)
  })

  test('keeps its place and its texts with one picture behind it', async () => {
    const { graph, screen } = await openStart(name)
    const before = JSON.stringify([...graph.nodes.values()])
    const parts = await convertScreen(graph, screen.id)
    const one = await convertScreen(graph, screen.id, { background: 'one' })
    expectPlaces(graph, screen.id, one)
    expectTextFits(one)
    expect([parts.pictures.length, one.pictures.length]).toEqual(PICTURES[name])
    // Every text and every layer with a word on it is still an object of its own.
    expect(textLayers(one)).toEqual(textLayers(parts))
    expect(JSON.stringify([...graph.nodes.values()])).toBe(before)
  })

  test('has the script for Studio fill in every picture, tiles included', async () => {
    const { graph, screen } = await openStart(name)
    for (const background of ['parts', 'one'] as const) {
      const converted = await convertScreen(graph, screen.id, { background })
      const pictures = converted.pictures.map((picture) => picture.name)
      expect(picturesFilled(converted)).toEqual([...pictures].sort())
      const script = fillerScript(converted.name, converted.pictures)
      for (const picture of pictures) expect(script).toContain(`\t["${picture}"] = "",`)
    }
  })

  test('comes as one folder with every picture small enough for Roblox', async () => {
    const { graph, screen } = await openStart(name)
    const converted = await convertScreen(graph, screen.id)
    const files = Object.keys(unzipSync(robloxArchive(converted)))
    expect(files.filter((path) => !path.startsWith('pictures/')).sort()).toEqual(
      [`${screen.name}.rbxmx`, 'Fill in the pictures.txt', 'Read me.txt', 'screen.json'].sort()
    )
    expect(files.filter((path) => path.startsWith('pictures/'))).toHaveLength(
      converted.pictures.length
    )
    for (const { width, height } of converted.pictures)
      expect(Math.max(width, height)).toBeLessThanOrEqual(LONGEST_PICTURE_SIDE)
  })
})
