import { beforeEach, describe, expect, test } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { importSVG } from '@open-pencil/core/tools'
import { SceneGraph } from '@open-pencil/scene-graph'
import { getNodeOrThrow } from '@open-pencil/test-support/assert'

let graph: SceneGraph
let figma: FigmaAPI

beforeEach(() => {
  graph = new SceneGraph()
  figma = new FigmaAPI(graph)
})

interface Imported {
  id: string
  dropped?: string[]
}

const run = async (svg: string, more = {}) =>
  (await importSVG.execute(figma, { svg, ...more })) as Imported
const blurOf = (id: string) =>
  getNodeOrThrow(graph, id).effects.map(({ type, radius, visible }) => ({ type, radius, visible }))

const GAUSS = '<defs><filter id="b"><feGaussianBlur stdDeviation="8"/></filter></defs>'

describe('import_svg keeps blur', () => {
  test('a filter that only blurs becomes a layer blur of the same spread', async () => {
    const { id, dropped } = await run(
      `<svg viewBox="0 0 100 100" width="100" height="100">${GAUSS}<rect x="30" y="30" width="40" height="40" fill="#ff0000" filter="url(#b)"/></svg>`
    )
    const [rect] = graph.getChildren(id)
    expect(blurOf(rect.id)).toEqual([{ type: 'LAYER_BLUR', radius: 16, visible: true }])
    expect(dropped).toBeUndefined()
  })

  test('on groups, text, <use>, and as CSS, scaled with the drawing', async () => {
    const { id, dropped } = await run(
      `<svg viewBox="0 0 100 100" width="200" height="200">${GAUSS}
        <g id="glow" filter="url(#b)"><path d="M0 0h10v10z"/><path d="M20 0h10v10z"/></g>
        <text id="word" x="5" y="50" font-size="10" style="filter: blur(1px)">Hi</text>
        <path id="big" d="M0 0h10v10z" transform="scale(2)" filter="url(#b)"/>
        <use id="copy" href="#glow" style="filter:url(#b)"/>
      </svg>`
    )
    const byName = (name: string) => {
      const found = graph.getChildren(id).find((node) => node.name === name)
      if (!found) throw new Error(`No ${name}`)
      return blurOf(found.id)
    }
    expect(byName('glow')).toEqual([{ type: 'LAYER_BLUR', radius: 32, visible: true }])
    expect(byName('word')).toEqual([{ type: 'LAYER_BLUR', radius: 4, visible: true }])
    expect(byName('big')).toEqual([{ type: 'LAYER_BLUR', radius: 64, visible: true }])
    expect(byName('copy')).toEqual([{ type: 'LAYER_BLUR', radius: 32, visible: true }])
    expect(dropped).toBeUndefined()
  })
})

describe('import_svg names what it leaves out', () => {
  test('other filters, masks, pictures, dashes, patterns, blend modes', async () => {
    const { dropped } = await run(
      `<svg viewBox="0 0 100 100"><defs>
        <filter id="shadow"><feDropShadow dx="1" dy="1" stdDeviation="2"/></filter>
        <filter id="wide"><feGaussianBlur stdDeviation="8 0"/></filter>
        <mask id="m"><rect width="5" height="5" fill="#fff"/></mask>
        <pattern id="p" width="4" height="4"><path d="M0 0h2v2z"/></pattern>
        <path id="unused" d="M0 0h1v1z" mask="url(#m)"/>
      </defs>
      <rect id="a" width="10" height="10" filter="url(#shadow)"/>
      <rect id="b" width="10" height="10" filter="url(#wide)"/>
      <rect id="c" width="10" height="10" mask="url(#m)" fill="url(#p) red"/>
      <path d="M0 0h9" stroke="red" stroke-dasharray="2 2"/><path d="M0 5h9" stroke="red" stroke-dasharray="2 2"/>
      <g style="mix-blend-mode: multiply"><image href="x.png" width="5" height="5"/></g>
      </svg>`
    )
    expect(dropped).toEqual([
      '<rect id="a">: filter (feDropShadow); only a plain blur is kept, as a layer blur',
      '<rect id="b">: filter (feGaussianBlur); only a plain blur is kept, as a layer blur',
      '<rect id="c">: mask',
      '<rect id="c">: fill pattern "p"',
      '<path>: stroke-dasharray, so the line is solid (2 times)',
      '<g>: mix-blend-mode multiply',
      '<image>: a picture is not imported; fill a rectangle with set_image_fill'
    ])
  })
})

describe('import_svg transparent', () => {
  const svg = '<svg viewBox="0 0 10 10"><path d="M0 0h5v5z"/></svg>'

  test('leaves the frame without a fill; without it the frame stays white, as in Figma', async () => {
    expect(getNodeOrThrow(graph, (await run(svg, { transparent: true })).id).fills).toEqual([])
    expect(getNodeOrThrow(graph, (await run(svg)).id).fills).toHaveLength(1)
  })
})
