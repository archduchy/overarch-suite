import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import {
  drawAgain,
  limitFollowedDrawing,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'
import { withDesignSystem, withSpecBlock } from '@open-pencil/scene-graph/specs'
import { sleep } from '@open-pencil/std/timing'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createTypedFrontmatter } from '#core/editor/specs/frontmatter'

const ANA = new Set(['Ana'])
const BEN = new Set(['Ben'])
const TABLE = '::tokens{collection="Texts"}\n::\n'
const MB = 1024 * 1024
/** Longer than others' changes wait before they are drawn, and shorter than the longest wait. */
const FOLLOWED_MS = 1300

const ends: (() => void)[] = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
})

/** A document others share, where each of them has so much room for what is drawn for them. */
function board(room: Record<string, number> = {}, rows = 3) {
  const editor = createEditor()
  const { graph } = editor
  const texts = graph.createCollection('Texts')
  const variables = Array.from({ length: rows }, (_, row) =>
    graph.createVariable(`text ${row}`, 'STRING', texts.id, `value ${row}`)
  )
  const spec = graph.createNode('SPEC', graph.getPages()[0].id, { name: 'Spec' })
  const asked: string[] = []
  const share = () =>
    limitFollowedDrawing(graph, {
      mayDraw(bytes, cause) {
        const people = Array.from(cause)
        asked.push(people.join(','))
        if (people.length === 0 || people.some((id) => bytes > (room[id] ?? 0))) return false
        for (const id of people) room[id] -= bytes
        return true
      },
      mayKeep: () => true
    })
  const stop = share()
  ends.push(stop, () => editor.dispose())
  /** What someone else on the board does. */
  const by = <T>(who: WriteCause, change: () => T) =>
    graph.applyPeerChangesDuring(() => graph.causedBy(who, change))
  const addBlock = (kind: 'tokens' | 'raw', source: string) => {
    const layer = graph.createNode('TEXT', spec.id, { text: source })
    graph.updateNode(layer.id, { pluginData: withSpecBlock(layer, { kind, source }) })
    return layer.id
  }
  const setValue = (row: number, value: string) => {
    graph.willChangeVariable(variables[row].id)
    variables[row].valuesByMode[texts.defaultModeId] = value
  }
  const shownBy = (id: string): string => {
    const layer = graph.getNode(id)
    return `${layer?.text ?? ''} ${graph
      .getChildren(id)
      .map((child) => shownBy(child.id))
      .join(' ')}`
  }
  const shown = () => shownBy(spec.id)
  const tables = () => graph.getChildren(spec.id).filter(({ type }) => type === 'FRAME').length
  return { editor, graph, spec, room, asked, stop, by, addBlock, setValue, shown, tables }
}
type Board = ReturnType<typeof board>

/** What the person here does that has their specs drawn again. */
const OWN_ACTS = {
  'ends a text edit'({ editor, graph }: Board) {
    const text = graph.createNode('TEXT', graph.getPages()[0].id, { text: 'Title' })
    editor.startTextEditing(text.id)
    editor.commitTextEdit()
  },
  'changes a variable': ({ setValue }: Board) => setValue(1, 'mine')
}

describe('a table of variables that someone else put on a board and that did not fit', () => {
  test.each(Object.entries(OWN_ACTS))(
    'is not drawn when the person here %s',
    async (_name, act) => {
      const made = board({ Ana: 0 })
      made.by(ANA, () => made.addBlock('tokens', TABLE))
      await sleep(FOLLOWED_MS)
      expect(made.tables()).toBe(0)
      act(made)
      await sleep(FOLLOWED_MS)
      expect(made.tables()).toBe(0)
      expect(made.asked.every((who) => who === 'Ana')).toBe(true)
    }
  )

  test('is drawn for them once there is room', async () => {
    const made = board({ Ana: 0 })
    made.by(ANA, () => made.addBlock('tokens', TABLE))
    await sleep(FOLLOWED_MS)
    made.room.Ana = 10 * MB
    drawAgain(made.graph)
    await sleep(FOLLOWED_MS)
    expect(made.tables()).toBe(1)
    expect(made.room.Ana).toBeLessThan(10 * MB)
  })

  test('is drawn once nobody else is here, up to a limit', async () => {
    const made = board({ Ana: 0 }, 300)
    made.by(ANA, () => {
      for (let count = 0; count < 5; count++) made.addBlock('tokens', TABLE)
    })
    await sleep(FOLLOWED_MS)
    made.stop()
    await sleep(2 * FOLLOWED_MS)
    expect(made.tables()).toBeGreaterThan(0)
    expect(made.tables()).toBeLessThan(5)
  })

  test('is asked for once, however many there are, and leaves others theirs', async () => {
    const made = board({ Ana: 0, Ben: 10 * MB })
    made.by(ANA, () => {
      for (let count = 0; count < 20; count++) made.addBlock('tokens', TABLE)
    })
    made.by(BEN, () => made.addBlock('tokens', TABLE))
    await sleep(FOLLOWED_MS)
    expect(made.tables()).toBe(1)
    expect(made.asked.toSorted()).toEqual(['Ana', 'Ben'])
  })
})

describe('what the person here changes of a table', () => {
  async function withTable() {
    const made = board({ Ana: 0 })
    made.addBlock('tokens', TABLE)
    await sleep(100)
    expect(made.tables()).toBe(1)
    return made
  }

  test('is drawn at once, without what others changed and does not fit', async () => {
    const made = await withTable()
    made.by(ANA, () => made.setValue(0, 'x'.repeat(100_000)))
    await sleep(FOLLOWED_MS)
    made.setValue(1, 'mine')
    await sleep(100)
    expect(made.shown()).toContain('mine')
    expect(made.shown()).toContain('value 0')
    expect(made.shown()).not.toContain('xxx')

    // Setting the same variable makes it theirs.
    made.setValue(0, `my own ${'y'.repeat(100_000)}`)
    await sleep(100)
    expect(made.shown()).toContain('my own yyy')
    expect(made.asked.every((who) => who === 'Ana')).toBe(true)
  })

  test('comes to the rows of others too once there is room', async () => {
    const made = await withTable()
    made.by(ANA, () => made.setValue(0, 'x'.repeat(100_000)))
    await sleep(FOLLOWED_MS)
    made.room.Ana = 10 * MB
    drawAgain(made.graph)
    await sleep(FOLLOWED_MS)
    expect(made.shown()).toContain('xxx')
  })
})

describe('many large tables', () => {
  const ROWS = 200
  const COUNT = 8

  test('are drawn one by one while there is room, with a moment between them', async () => {
    const made = board({ Ana: 100 * MB }, ROWS)
    made.by(ANA, () => {
      for (let count = 0; count < COUNT; count++) made.addBlock('tokens', TABLE)
    })
    const seen = new Set<number>()
    const watch = setInterval(() => seen.add(made.tables()), 0)
    for (let drawn = -1; drawn < made.tables() || drawn === 0; await sleep(FOLLOWED_MS))
      drawn = made.tables()
    clearInterval(watch)
    const drawn = made.tables()
    const each = (100 * MB - made.room.Ana) / drawn
    expect(drawn).toBe(Math.floor((100 * MB) / each))
    expect(drawn).toBeLessThan(COUNT)
    expect([...seen].filter((count) => count > 0 && count < drawn).length).toBeGreaterThan(1)
  })

  test('all are drawn where there is room for them, with a moment between them', async () => {
    const made = board({ Ana: 200 * MB }, ROWS)
    made.by(ANA, () => {
      for (let count = 0; count < COUNT; count++) made.addBlock('tokens', TABLE)
    })
    const seen = new Set<number>()
    const watch = setInterval(() => seen.add(made.tables()), 0)
    for (let tries = 0; tries < 500 && made.tables() < COUNT; tries++) await sleep(20)
    clearInterval(watch)
    expect(made.tables()).toBe(COUNT)
    expect([...seen].filter((count) => count > 0 && count < COUNT).length).toBeGreaterThan(1)
  })

  test.each([0, 100])(
    'are worked out once for each time they are drawn (%i MB)',
    async (room) => {
      const made = board({ Ana: room * MB }, ROWS)
      const [first] = made.graph.variables.values()
      let { valuesByMode } = first
      let reads = 0
      Object.defineProperty(first, 'valuesByMode', {
        get() {
          reads++
          return valuesByMode
        },
        set(values: typeof valuesByMode) {
          valuesByMode = values
        }
      })
      const readsFor = async (count: number) => {
        made.by(ANA, () => {
          for (let at = 0; at < count; at++) made.addBlock('tokens', TABLE)
        })
        reads = 0
        await sleep(3 * FOLLOWED_MS)
        return reads
      }
      const one = await readsFor(1)
      expect(await readsFor(COUNT)).toBeLessThanOrEqual(2 * one)
      // It takes 8 seconds.
    },
    24_000
  )

  test('stay laid out when a row changes, whether it grows or not', async () => {
    const made = board({ Ana: 100 * MB }, 10)
    made.addBlock('tokens', TABLE)
    made.addBlock('tokens', TABLE)
    await sleep(100)
    const { graph, spec } = made
    const places = () => {
      const layers = [spec.id]
      for (const id of layers)
        for (const childId of graph.getNode(id)?.childIds ?? []) layers.push(childId)
      return layers.map((id) => {
        const node = graph.getNode(id)
        return [node?.x, node?.y, node?.width, node?.height]
      })
    }
    const before = places()
    for (const value of ['another and longer value', 'two\nlines']) {
      made.setValue(4, value)
      await sleep(100)
      const after = places()
      expect(after).not.toEqual(before)
      made.editor.runLayoutForNode(spec.id)
      expect(places()).toEqual(after)
    }
  })
})

describe('the front matter of a DESIGN.md that someone else types into', () => {
  const FRONT = '---\nversion: alpha\nname: Kit\nspacing:\n  Gap: 4px\n---'

  async function design() {
    const made = board({ Ana: 10 * MB }, 0)
    const { graph, spec, by } = made
    graph.updateNode(spec.id, { pluginData: withDesignSystem(spec, true) })
    const kit = graph.createCollection('Kit')
    const gap = graph.createVariable('spacing/Gap', 'FLOAT', kit.id, 4)
    gap.scopes = ['GAP']
    const id = made.addBlock('raw', FRONT)
    await sleep(FOLLOWED_MS)
    const source = () => graph.getNode(id)?.text ?? ''
    const write = (text: string) => {
      const layer = graph.getNode(id) as SceneNode
      graph.updateNode(id, {
        text,
        pluginData: withSpecBlock(layer, { kind: 'raw', source: text })
      })
    }
    const setGap = (value: number) => {
      graph.willChangeVariable(gap.id)
      gap.valuesByMode[kit.defaultModeId] = value
    }
    return { ...made, source, setGap, type: (text: string) => by(ANA, () => write(text)) }
  }

  test.each(['  Wide: 24px', '  Wide: 24', '  Wide:'])(
    'is left alone while they think after %p, also when the person here changes a variable',
    async (line) => {
      const { source, type, setGap } = await design()
      const text = `${source().slice(0, -4)}\n${line}\n---`
      type(text)
      await sleep(3 * FOLLOWED_MS)
      expect(source()).toBe(text)
      setGap(8)
      await sleep(100)
      expect(source()).toBe(text)
    },
    // It takes 5.3 seconds.
    16_000
  )

  test('is in step again as soon as the document has what they typed', async () => {
    const { graph, source, type, setGap, by } = await design()
    type(`${source().slice(0, -4)}\n  Wide: 24px\n---`)
    await sleep(FOLLOWED_MS)
    const kit = expectDefined(
      graph.getLiveCollections().find(({ name }) => name === 'Kit'),
      'collection'
    )
    by(ANA, () => graph.createVariable('spacing/Wide', 'FLOAT', kit.id, 24))
    setGap(8)
    await sleep(100)
    expect(source()).toContain('Gap: 8px')
    expect(source()).toContain('Wide: 24px')
  })
})

test('front matter is left alone for so long as someone may only be thinking', async () => {
  let released = 0
  const typed = createTypedFrontmatter(() => released++, 50)
  ends.push(() => typed.clear())
  typed.note('front', 'before')
  typed.note('front', 'before and more')
  expect(typed.baselineOf('front')).toBe('before')
  expect(typed.isAwaited('front', true)).toBe(true)
  expect(typed.isAwaited('other', true)).toBe(false)
  await sleep(100)
  expect(released).toBe(1)
  expect(typed.isAwaited('front', true)).toBe(false)
  // They come back.
  typed.note('front', 'before and more and more')
  expect(typed.isAwaited('front', true)).toBe(true)
  // Everything is in the document.
  expect(typed.isAwaited('front', false)).toBe(false)
  expect(typed.layers().size).toBe(0)
})
