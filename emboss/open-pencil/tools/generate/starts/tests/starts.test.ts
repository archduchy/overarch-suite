import { describe, expect, test } from 'bun:test'

import {
  buildStart,
  drawScreen,
  PARTS_PAGE,
  screenOf,
  STARTS,
  withRenderer,
  writeStart
} from '#starts/build'
import { checkStart, cutOffTexts, readStart, shownLayers } from '#starts/check'

import { createEditor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'

const SHIPPED = `${import.meta.dir}/../../../../public/starts`
const MAX_FILE_BYTES = 160_000
const MAX_PREVIEW_BYTES = 24_000
const DEFAULT_NAME =
  /^(?:Frame|Text|Rectangle|Ellipse|Vector|Group|Component|Instance|Line|Polygon|Star|Section)(?: \d+)?$/

function shippedStart(id: string): Promise<Uint8Array> {
  return Bun.file(`${SHIPPED}/${id}.fig`).bytes()
}

/** Everything a person would see or edit, without the ids, which differ in every file. */
function outline(graph: SceneGraph) {
  const layers = graph.getPages().flatMap((page) =>
    shownLayers(graph, page.id).map((node) => {
      const { type, name, x, y, width, height, text, fontSize, fontWeight, layoutMode } = node
      const bound = Object.values(node.boundVariables).map((id) => graph.variables.get(id)?.name)
      const box = [x, y, width, height].map(Math.round)
      const paints = [node.fills, node.strokes].map((list) =>
        list.map(({ color, opacity }) => ({
          color: [color.r, color.g, color.b].map((part) => Math.round(part * 255)),
          opacity: Math.round(opacity * 100)
        }))
      )
      return { type, name, box, text, fontSize, fontWeight, layoutMode, bound, paints }
    })
  )
  return { pages: graph.getPages().map(({ name }) => name), layers }
}

describe.each(STARTS.map((start) => [start.id, start] as const))('the %s start', (id, start) => {
  test('ships small, and the checks find nothing in it', async () => {
    const bytes = await shippedStart(id)
    expect(bytes.length).toBeLessThan(MAX_FILE_BYTES)
    expect(Bun.file(`${SHIPPED}/${id}.webp`).size).toBeLessThan(MAX_PREVIEW_BYTES)
    await withRenderer(async (renderer) => {
      expect(await checkStart(await readStart(bytes), renderer)).toEqual({
        missingFonts: [],
        lint: [],
        overlaps: [],
        withoutAutoLayout: [],
        loosePaints: [],
        cutOffTexts: [],
        lowContrast: []
      })
    })
  })

  test('is one screen of its size on a page named after it, with its parts on the next', async () => {
    const graph = await readStart(await shippedStart(id))
    const [page, ...others] = graph.getPages()
    const [width, height] = start.size
    expect(page.name).toBe(start.name)
    expect(graph.getChildren(page.id)).toHaveLength(1)
    expect(screenOf(graph)).toMatchObject({ name: start.name, width, height })
    expect(others.map(({ name }) => name)).toEqual([PARTS_PAGE])
  })

  test('names every layer', async () => {
    const graph = await readStart(await shippedStart(id))
    const layers = graph.getPages().flatMap((page) => shownLayers(graph, page.id))
    expect(layers.filter(({ type, name }) => type !== 'TEXT' && DEFAULT_NAME.test(name))).toEqual(
      []
    )
  })

  test('is what the generator draws today', async () => {
    const shipped = outline(await readStart(await shippedStart(id)))
    await withRenderer(async (renderer) => {
      const graph = await buildStart(start)
      const drawn = outline(await readStart(await writeStart(graph, renderer)))
      expect(shipped).toEqual(drawn)
      const preview = await drawScreen(graph, renderer, 'preview')
      expect(preview).toEqual(await Bun.file(`${SHIPPED}/${id}.webp`).bytes())
    })
  })

  test('saves and opens again the same', async () => {
    const graph = await readStart(await shippedStart(id))
    await withRenderer(async (renderer) => {
      const again = await readStart(await writeStart(graph, renderer))
      expect(outline(again)).toEqual(outline(graph))
    })
  })

  test('keeps a longer word inside whatever holds it, and undo brings the old one back', async () => {
    const graph = await readStart(await shippedStart(id))
    const page = graph.getPages()[0]
    const editor = createEditor({ graph })
    await withRenderer(async (renderer) => {
      const before = outline(graph)
      const texts = shownLayers(graph, page.id).filter(({ type }) => type === 'TEXT')
      const broken: string[] = []
      for (const { id: textId, text } of texts) {
        const longer = `${text}${'n'.repeat(Math.ceil(text.length * 0.3))}`
        editor.updateNodeWithUndo(textId, { text: longer }, 'Edit text')
        expect(graph.getNode(textId)?.text).toBe(longer)
        for (const found of cutOffTexts(graph, page.id, renderer)) {
          broken.push(`“${text}”: ${found}`)
        }
        editor.undoAction()
      }
      expect(broken).toEqual([])
      expect(outline(graph)).toEqual(before)
    })
  }, 60_000)
})
