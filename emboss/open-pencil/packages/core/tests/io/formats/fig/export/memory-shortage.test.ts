import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { fixtureBytes, layerNamed, shapeOf } from '#core-tests/helpers/fig/patch'
import { WAYS } from '#core-tests/helpers/fig/resave'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { ByteBuffer } from '@open-pencil/kiwi/schema-runtime'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isMemoryShortage } from '@open-pencil/std/errors'
import { asDouble } from '@open-pencil/test-support/doubles'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

setDefaultTimeout(60_000)

const NO_ROOM = 'Array buffer allocation failed'

interface Growing {
  length: number
  _data: Uint8Array
  _growBy: (this: Growing, amount: number) => void
}

const buffers = asDouble<Growing>(ByteBuffer.prototype)
const restores: (() => void)[] = []

afterEach(() => {
  for (const restore of restores.splice(0)) restore()
})

/** Refuses a write buffer its `nth` growth, as an engine out of memory does; tells whether it came. */
function refuseGrowth(nth: number): () => boolean {
  const real = buffers._growBy
  let growths = 0
  const spy = spyOn(buffers, '_growBy').mockImplementation(function (this: Growing, amount) {
    if (this.length + amount > this._data.length && ++growths === nth) throw new RangeError(NO_ROOM)
    real.call(this, amount)
  })
  restores.push(() => spy.mockRestore())
  return () => growths >= nth
}

const EDITS: [string, (graph: SceneGraph) => void][] = [
  ['sound', () => undefined],
  // Its record cannot be made, so the document is written once more from a repaired copy.
  ['damaged', (graph) => (layerNamed(graph, 'Dot').fills = 'red' as never)]
]

describe.each(WAYS)('a %s save that runs out of memory', (way) => {
  test.each(EDITS)('fails for a %s document, wherever it does', async (_what, damage) => {
    const bytes = await fixtureBytes()
    const edited = async () => {
      const graph = await open(bytes)
      graph.updateNode(layerNamed(graph, 'A').id, { name: 'A much longer name '.repeat(200) })
      graph.updateNode(layerNamed(graph, 'Dot').id, { opacity: 0.5 })
      damage(graph)
      if (way === 'whole') releaseFigArchive(graph)
      return graph
    }
    const whole = await shapeOf(await exportFigFile(await edited()))

    let refusals = 0
    for (let nth = 1; ; nth++) {
      const graph = await edited()
      const refused = refuseGrowth(nth)
      const saved = await exportFigFile(graph).catch((error: Error) => error)
      const wasRefused = refused()
      for (const restore of restores.splice(0)) restore()
      if (!wasRefused) break
      refusals++
      expect(saved).toMatchObject({ message: NO_ROOM })
      // The document is as it was, so a save with room again keeps all of it.
      expect(await shapeOf(await exportFigFile(graph))).toEqual(whole)
    }
    expect(refusals).toBeGreaterThan(1)
  })
})

/** What Firefox says of a buffer too large for it, and of an array given a length that is none. */
const FIREFOX_LENGTH = 'invalid array length'

const BUFFERS = ['ArrayBuffer', 'Uint8Array', 'Int32Array', 'Float32Array', 'Float64Array'] as const

/** `real`, throwing whenever a buffer is made by its size and `isRefused` says so. */
function refusing(real: object, isRefused: () => boolean): object {
  return new Proxy(real as typeof Uint8Array, {
    construct(target, [size, ...rest]: [unknown, ...unknown[]]) {
      if (typeof size === 'number' && size > 0 && isRefused()) throw new RangeError(FIREFOX_LENGTH)
      return Reflect.construct(target, [size, ...rest]) as Uint8Array
    }
  })
}

/** Refuses the `nth` buffer made by its size, as Firefox does; tells whether it came. */
function refuseBuffer(nth: number): () => boolean {
  let made = 0
  const isRefused = () => ++made === nth
  for (const name of BUFFERS) {
    const real: object = globalThis[name]
    Reflect.set(globalThis, name, refusing(real, isRefused))
    restores.push(() => Reflect.set(globalThis, name, real))
  }
  return () => made >= nth
}

/** Adds a path, which a save makes a buffer of its own for. */
function addPath(graph: SceneGraph): void {
  const page = graph.getPages()[0].id
  const end = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
  const vertices = [
    { x: 0, y: 0 },
    { x: 9, y: 9 }
  ]
  graph.createNode('VECTOR', page, {
    name: 'Path',
    vectorNetwork: { vertices, segments: [{ start: 0, end: 1, ...end }], regions: [] }
  })
}

describe.each(WAYS)('a %s save Firefox has no room for', (way) => {
  test.each(EDITS)('fails for a %s document, whichever buffer it is', async (_what, damage) => {
    const bytes = await fixtureBytes()
    let refusals = 0
    // Every one of the first, where the buffers differ, and then one in a while.
    for (let nth = 1; ; nth += nth < 30 ? 1 : 17) {
      const graph = await open(bytes)
      graph.updateNode(layerNamed(graph, 'Dot').id, { opacity: 0.5 })
      addPath(graph)
      damage(graph)
      if (way === 'whole') releaseFigArchive(graph)
      const refused = refuseBuffer(nth)
      const saved = await exportFigFile(graph).catch((error: Error) => error)
      const wasRefused = refused()
      for (const restore of restores.splice(0)) restore()
      if (!wasRefused) break
      refusals++
      expect(isMemoryShortage(saved)).toBe(true)
    }
    expect(refusals).toBeGreaterThan(5)
  })
})

/** What engines say when memory ran out, which a guest of a board can put anywhere in a document. */
const PHRASES = [
  'OOM',
  'Out of memory',
  NO_ROOM,
  'failed to allocate',
  'allocation size overflow',
  'Invalid typed array length: 5',
  'Invalid string length',
  'Cannot enlarge memory arrays',
  'Aborted(OOM)',
  'WebAssembly.Memory.grow(): Maximum memory size exceeded',
  'failed to grow memory',
  'Out of memory: cannot take 5 bytes',
  FIREFOX_LENGTH,
  'repeat count must be less than infinity and not overflow maximum string size'
]
/** What names a layer and its place, without which it is no layer at all. */
const PLACE = new Set(['id', 'type', 'parentId', 'childIds', 'source', 'componentId'])

const wrong = (value: unknown) => value as never
const click = { type: 'ON_CLICK' }

const INTERACTIONS: ((phrase: string) => unknown)[] = [
  (kind) => ({ trigger: { type: 'OTHER', kind }, actions: [{ type: 'BACK' }] }),
  (type) => ({ trigger: { type }, actions: [{ type: 'BACK' }] }),
  (type) => ({ trigger: click, actions: [{ type }] }),
  (navigation) => ({ trigger: click, actions: [{ type: 'NODE', targetId: null, navigation }] }),
  (type) => ({
    trigger: click,
    actions: [{ type: 'NODE', transition: { type, duration: 0.3, easing: { type } } }]
  })
]

const RAW_FIELDS: ((phrase: string) => Record<string, unknown>)[] = [
  (interactionType) => ({ prototypeInteractions: [{ event: { interactionType }, actions: [] }] }),
  (connectionType) => ({
    prototypeInteractions: [
      { event: { interactionType: 'ON_CLICK' }, actions: [{ connectionType }] }
    ]
  }),
  (blendMode) => ({ blendMode }),
  (type) => ({ variableConsumptionMap: { entries: [{ variableField: type }] } })
]

/** A layer for each place a value can be in, each with `phrase` in one of them. */
function fillWith(graph: SceneGraph, phrase: string): number {
  const page = graph.getPages()[0].id
  const damages: ((node: SceneNode) => void)[] = [
    ...INTERACTIONS.map((of) => (node: SceneNode) => {
      node.interactions = wrong([{ id: '1:5', ...(of(phrase) as object) }])
    }),
    ...RAW_FIELDS.map((of) => (node: SceneNode) => {
      node.source = { ...node.source, fig: { ...node.source.fig, rawNodeFields: of(phrase) } }
    })
  ]
  const sample = graph.createNode('TEXT', page, { name: 'Sample', text: 'Text' })
  for (const field of Object.keys(sample).filter((key) => !PLACE.has(key)))
    for (const value of [phrase, [phrase], { type: phrase }, [{ type: phrase, value: phrase }]])
      damages.push((node) => Reflect.set(node, field, value))
  for (const [at, damage] of damages.entries())
    damage(graph.createNode('TEXT', page, { name: `Damaged ${at}`, text: 'Text' }))
  return damages.length
}

describe('a document that holds the words of a shortage', () => {
  test.each(PHRASES)('saves with every layer: “%s”', async (phrase) => {
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
    restores.push(() => warned.mockRestore())
    const graph = await open(await fixtureBytes())
    const count = fillWith(graph, phrase)
    const saved = await open(await exportFigFile(graph))
    const texts = Array.from(saved.nodes.values()).filter(({ text }) => text === 'Text')
    // Two layers are given another text, as two of the values are text.
    expect(texts.length).toBeGreaterThan(count - 4)
    expect(layerNamed(saved, 'A')).toBeDefined()
  })

  test('saves without a value that gives an array no array can have', async () => {
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
    const from = Array.from.bind(Array)
    let provoked = 0
    const lengths = spyOn(Array, 'from').mockImplementation(((
      items: ArrayLike<unknown>,
      ...rest: []
    ) => {
      const { length } = items
      if (typeof length === 'number' && !(length >= 0 && length < 2 ** 32)) {
        provoked++
        throw new RangeError(FIREFOX_LENGTH)
      }
      return from(items, ...rest)
    }) as typeof Array.from)
    restores.push(
      () => warned.mockRestore(),
      () => lengths.mockRestore()
    )
    const graph = await open(await fixtureBytes())
    const page = graph.getPages()[0].id
    const damages: Partial<SceneNode>[] = []
    for (const length of [-1, 2 ** 40, Number.NaN]) {
      const list = wrong({ length })
      damages.push(
        { text: list },
        { fills: list },
        { vectorNetwork: { vertices: list, segments: [], regions: [] } },
        { vectorNetwork: { vertices: [], segments: list, regions: [] } },
        {
          vectorNetwork: {
            vertices: [],
            segments: [],
            regions: [{ windingRule: 'NONZERO', loops: [list] }]
          }
        }
      )
    }
    for (const [at, damage] of damages.entries())
      for (const type of ['TEXT', 'VECTOR'] as const)
        Object.assign(graph.createNode(type, page, { name: `Damaged ${at}` }), damage)
    const saved = await open(await exportFigFile(graph))
    const kept = Array.from(saved.nodes.values()).filter(({ name }) => name.startsWith('Damaged'))
    expect(kept).toHaveLength(damages.length * 2)
    expect(provoked).toBeGreaterThan(0)
  })
})
