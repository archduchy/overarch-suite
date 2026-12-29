import { afterEach, describe, expect, test } from 'bun:test'

import {
  createSpecNode,
  readSpecMarkdown,
  redrawSpecTokens,
  renderSpecMarkdown
} from '@open-pencil/core/specs'
import { drawingAllowance, limitFollowedDrawing, SceneGraph } from '@open-pencil/scene-graph'
import { MAX_SPEC_SOURCE_LENGTH, withDesignSystem } from '@open-pencil/scene-graph/specs'

import { designFrontmatterImport } from '#core/io/formats/design-md/live'

const KB = 1024
let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  stop = undefined
})

function board() {
  const graph = new SceneGraph()
  const texts = graph.createCollection('Texts')
  const long = graph.createVariable('long', 'STRING', texts.id, 'short')
  const spec = createSpecNode(graph, graph.getPages()[0].id)
  return { graph, spec, texts, long }
}
type Board = ReturnType<typeof board>
const OTHERS = new Set(['someone'])
const limitTo = (graph: SceneGraph, bytes: number) =>
  limitFollowedDrawing(graph, drawingAllowance(graph, bytes))
/** Changes the variable as someone else on a board does, and has the app draw the specs again. */
function change({ graph, spec, texts, long }: Board, value: string) {
  graph.willChangeVariable(long.id)
  long.valuesByMode[texts.defaultModeId] = value
  return graph.causedBy(OTHERS, () => redrawSpecTokens(graph, [spec]))
}
const drawn = ({ graph, spec }: Board) => {
  const inside = (id: string): string =>
    graph
      .getChildren(id)
      .map((layer) => layer.text + inside(layer.id))
      .join('')
  return inside(spec.id)
}

describe('what a spec draws by itself while others can change the document', () => {
  const BLOCKS = {
    'a paragraph that names one variable many times': `It says${' :token{name="long"}'.repeat(10)}.`,
    'a table of the variables': '::tokens{collection="Texts"}\n::'
  }
  test.each(Object.entries(BLOCKS))('%s stops growing at the limit', async (_name, markdown) => {
    const made = board()
    await renderSpecMarkdown(made.graph, made.spec.id, `${markdown}\n`)
    stop = limitTo(made.graph, 200 * KB)
    expect(await change(made, 'fits')).toEqual([made.spec])
    expect(drawn(made)).toContain('fits')

    expect(await change(made, 'x'.repeat(100_000))).toEqual([])
    expect(drawn(made)).toContain('fits')
    expect(drawn(made).length).toBeLessThan(1000)
    // The Markdown is as written, and draws again once it fits.
    expect(await readSpecMarkdown(made.graph, made.spec)).toBe(`${markdown}\n`)
    expect(await change(made, 'back')).toEqual([made.spec])

    stop()
    expect(await change(made, 'x'.repeat(100_000))).toEqual([made.spec])
    expect(drawn(made).length).toBeGreaterThanOrEqual(100_000)
  })

  test('what the person here changes is drawn whatever the limit', async () => {
    const made = board()
    await renderSpecMarkdown(made.graph, made.spec.id, 'It says :token{name="long"}.\n')
    stop = limitTo(made.graph, 0)
    expect(await change(made, 'theirs')).toEqual([])
    made.long.valuesByMode[made.texts.defaultModeId] = 'mine'
    expect(await redrawSpecTokens(made.graph, [made.spec])).toEqual([made.spec])
    expect(drawn(made)).toContain('mine')
  })

  test('growing and shrinking in turn has an end too', async () => {
    const made = board()
    await renderSpecMarkdown(made.graph, made.spec.id, 'It says :token{name="long"}.\n')
    stop = limitTo(made.graph, 1000 * KB)
    let grown = 0
    for (let turn = 0; turn < 20; turn++) {
      if ((await change(made, 'x'.repeat(50_000))).length > 0) grown++
      await change(made, 'short')
    }
    expect(grown).toBeGreaterThan(2)
    expect(grown).toBeLessThan(6)
  })

  test('a paragraph whose tokens come to too much is left alone also without a limit', async () => {
    const made = board()
    await renderSpecMarkdown(made.graph, made.spec.id, `${':token{name="long"} '.repeat(5000)}\n`)
    expect(await change(made, 'x'.repeat(500_000))).toEqual([])
    expect(drawn(made).length).toBeLessThan(100_000)
  })
})

describe('the front matter of a DESIGN.md', () => {
  const FRONT = '---\nname: Heritage\n---\n'
  async function design() {
    const made = board()
    const { graph, spec } = made
    graph.updateNode(spec.id, { pluginData: withDesignSystem(spec, true) })
    await renderSpecMarkdown(graph, spec.id, FRONT)
    const colors = graph.createCollection('Colors')
    const add = (count: number, name: string) => {
      for (let index = 0; index < count; index++)
        graph.createVariable(`${name}${index}`, 'COLOR', colors.id, {
          r: index / count,
          g: 0,
          b: 0,
          a: 1
        })
    }
    return {
      ...made,
      add,
      redraw: () => graph.causedBy(OTHERS, () => redrawSpecTokens(graph, [spec]))
    }
  }

  test('is given no more tokens than fit, and then stays as it is', async () => {
    const made = await design()
    stop = limitTo(made.graph, 20 * KB)
    made.add(10, 'few')
    expect(await made.redraw()).toEqual([made.spec])
    const held = drawn(made)
    expect(held).toContain('few9')
    made.add(2000, 'many')
    expect(await made.redraw()).toEqual([])
    expect(drawn(made)).toBe(held)
  })

  test('never grows past what a spec keeps', async () => {
    const made = await design()
    made.add(Math.ceil(MAX_SPEC_SOURCE_LENGTH / 200), 'n'.repeat(200))
    expect(await made.redraw()).toEqual([])
    expect(await readSpecMarkdown(made.graph, made.spec)).toBe(FRONT)
  })

  test('is not read where a few lines of it stand for more than any device can go through', async () => {
    const { graph } = board()
    const lines = ['l0: &a0 [x,x,x,x,x,x,x,x,x,x]']
    for (let level = 1; level < 12; level++)
      lines.push(
        `l${level}: &a${level} [${Array.from({ length: 10 }, () => `*a${level - 1}`).join(',')}]`
      )
    const source = (extra: readonly string[]) =>
      ['---', 'name: x', 'colors:', '  primary: "#112233"', ...extra, '---', ''].join('\n')
    expect(await designFrontmatterImport(graph, source([]))).not.toBeNull()
    expect(await designFrontmatterImport(graph, source(lines))).toBeNull()
  })
})
