import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  settle,
  TEST_FILE,
  until,
  type Boards,
  type TestGuest,
  type TestHost
} from '#collab-tests/hosting/boards'
import { pngOf } from '#collab-tests/hosting/pictures'
import { createGuestEditLimits, type HeldBack } from '#collab/hosting/index'

import { colorToFill } from '@open-pencil/scene-graph/color'
import { createCommentReply, createCommentThread } from '@open-pencil/scene-graph/comments'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import {
  listedImages,
  recipeChanges,
  recipeOf,
  recipeState
} from '@open-pencil/scene-graph/pictures'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readAllPluginData,
  readPluginData,
  withAllPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'
import type { PrototypeInteraction } from '@open-pencil/scene-graph/prototype'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { expectDefined } from '@open-pencil/test-support/assert'
import { pngHeader } from '@open-pencil/test-support/png'

const NOW = '2026-01-01T00:00:00.000Z'
const { comments } = OPEN_PENCIL_PLUGIN_DATA

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const opens = (url: string, trigger: 'ON_CLICK' | 'AFTER_TIMEOUT' = 'ON_CLICK') =>
  [
    {
      id: 'i',
      trigger: trigger === 'ON_CLICK' ? { type: trigger } : { type: trigger, delay: 1 },
      actions: [{ type: 'URL', url }]
    }
  ] satisfies PrototypeInteraction[]

const PNG_START = pngHeader(20, 20)
const MASK = { on: true, density: 1, feather: 2, linked: true }

const urls = (seat: TestHost | TestGuest, name: string) =>
  layer(seat.editor, name)?.interactions.flatMap(({ actions }) =>
    actions.map((action) => (action.type === 'URL' ? action.url : action.type))
  )

const threadsOf = ({ editor: { graph } }: TestHost | TestGuest) =>
  readPluginData(graph.getNode(graph.rootId)?.pluginData ?? [], comments) ?? []

function writeThreads(
  { editor: { graph } }: TestHost | TestGuest,
  change: (threads: ReturnType<typeof threadsOf>) => ReturnType<typeof threadsOf>
) {
  const pluginData = graph.getNode(graph.rootId)?.pluginData ?? []
  graph.updateNode(graph.rootId, {
    pluginData: withPluginData(
      pluginData,
      comments,
      change(readPluginData(pluginData, comments) ?? [])
    )
  })
}

/** Ann's board with a link on it, and Sam on it with an app that keeps to a guest's limits. */
async function board() {
  boards = createBoards()
  const ann = await boards.host()
  ann.draw('Known', { interactions: opens('https://known.example/') })
  const held: HeldBack[] = []
  const sam = await boards.join(
    ann,
    'Sam',
    {},
    createGuestEditLimits({
      author: () => 'Sam',
      file: TEST_FILE,
      onHeldBack: (what) => what.forEach((kind) => held.push(kind))
    })
  )
  return { ann, sam, held }
}

/** Whether the host took everything Sam did, with no reload. */
async function expectTaken({ ann, sam }: { ann: TestHost; sam: TestGuest }) {
  sam.draw('Last')
  // It comes in behind the rest of the paste.
  await until(() => ann.has('Last'), 'what Sam drew last', 30_000)
  await settle()
  expect(sam.reloads).toEqual([])
  expect(ann.events.filter(({ kind }) => kind === 'edit-refused')).toEqual([])
}

describe('what a guest may not add leaves its own copy before it is sent', () => {
  test('a link to a new address goes, and the rest of the edit arrives', async () => {
    const { ann, sam, held } = await board()
    sam.draw('Pasted', { interactions: opens('https://new.example/') })
    sam.draw('Copied', { interactions: opens('https://known.example/') })
    sam.draw('Alone', { interactions: opens('https://known.example/', 'AFTER_TIMEOUT') })
    await until(() => ann.has('Alone'), 'the layers')
    for (const seat of [ann, sam]) {
      expect(urls(seat, 'Pasted')).toEqual(['NONE'])
      expect(urls(seat, 'Copied')).toEqual(['https://known.example/'])
      expect(urls(seat, 'Alone')).toEqual(['NONE'])
    }
    expect(held).toEqual(['links'])
    await expectTaken({ ann, sam })
  })

  test('a cut-out arrives without its original when that is too large', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const { pictureOriginal } = OPEN_PENCIL_PLUGIN_DATA
    const added = (name: string, size: number) => {
      const bytes = [PNG_START, PNG_START]
        .map((start, index) => {
          const picture = new Uint8Array(index === 0 ? start.length + name.length : size)
          picture.set(start)
          picture.set(new TextEncoder().encode(name), start.length)
          return picture
        })
        .map((picture) => ({ picture, hash: computeImageHash(picture) }))
      for (const { picture, hash } of bytes) graph.images.set(hash, picture)
      const [image, original] = bytes.map(({ hash }) => hash)
      sam.draw(name, {
        fills: [{ ...colorToFill('#000000'), type: 'IMAGE', imageHash: image }],
        pluginData: withAllPluginData([], pictureOriginal, [{ image, original }])
      })
      return { image, original }
    }
    const small = added('Small', 200)
    const large = added('Large', 101 * 1024 * 1024)
    await expectTaken({ ann, sam })
    for (const seat of [ann, sam]) {
      const found = (name: string) => {
        const { fills, pluginData } = expectDefined(layer(seat.editor, name), name)
        const entry = readAllPluginData(pluginData, pictureOriginal).at(0)
        return { image: fills.at(0)?.imageHash, original: entry?.original }
      }
      expect(found('Small')).toEqual(small)
      expect(found('Large')).toEqual({ image: large.image, original: undefined })
    }
    expect(held).toEqual(['pictures'])
  })

  test('a mask arrives whole, and one with a picture too many goes whole', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const add = (name: string, size = 200) => {
      const bytes = new Uint8Array(PNG_START.length + size)
      bytes.set(PNG_START)
      bytes.set(new TextEncoder().encode(name), PNG_START.length)
      const hash = computeImageHash(bytes)
      graph.images.set(hash, bytes)
      return hash
    }
    const draw = (name: string, maskSize?: number) => {
      const parts = {
        shown: add(`${name} shown`),
        source: add(`${name} source`),
        original: add(`${name} original`),
        mask: { image: add(`${name} mask`, maskSize), ...MASK }
      }
      const recipe = { version: 1 as const, ...parts, images: listedImages(parts) }
      const fill = { ...colorToFill('#000000'), type: 'IMAGE' as const, imageHash: parts.shown }
      const node = sam.draw(name, { fills: [fill] })
      graph.updateNode(node.id, recipeChanges(node, 0, fill, recipe))
      return parts
    }
    const small = draw('Small')
    const large = draw('Large', 101 * 1024 * 1024)
    await expectTaken({ ann, sam })
    for (const { editor } of [ann, sam]) {
      const whole = expectDefined(layer(editor, 'Small'), 'Small')
      expect(recipeState(whole, editor.graph.images)).toBe('fits')
      expect(recipeOf(whole)).toMatchObject(small)
      const cut = expectDefined(layer(editor, 'Large'), 'Large')
      expect(recipeState(cut, editor.graph.images)).toBe('none')
      expect(layerMediaHashes(cut)).toEqual([large.shown, large.original])
      expect(JSON.stringify(cut.pluginData)).not.toContain(large.source)
    }
    for (const name of layerMediaHashes(expectDefined(layer(ann.editor, 'Small'), 'Small')))
      expect(ann.editor.graph.images.get(name)).toEqual(graph.images.get(name))
    expect(held).toEqual(['pictures'])
  }, 60_000)

  test('a text link that would run something goes, a web link stays', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const page = graph.getPages()[0]
    const run = (start: number, value: string) => ({
      start,
      length: 1,
      style: { hyperlink: { type: 'URL' as const, value } }
    })
    graph.createNode('TEXT', page.id, {
      name: 'Text',
      text: 'ab',
      // eslint-disable-next-line no-script-url -- Rejection fixture; this URL is never executed.
      styleRuns: [run(0, 'https://any.example/'), run(1, 'javascript:alert(1)')]
    })
    await until(() => ann.has('Text'), 'the text')
    expect(layer(ann.editor, 'Text')?.styleRuns.map(({ style }) => style.hyperlink?.value)).toEqual(
      ['https://any.example/', undefined]
    )
    expect(held).toEqual(['links'])
    await expectTaken({ ann, sam })
  })

  test('what the app keeps of a file it does not know goes when it opens an address', async () => {
    const { ann, sam, held } = await board()
    const action = (connectionURL: string) => ({
      type: 'OTHER' as const,
      kind: 'X',
      data: { connectionType: 'URL', connectionURL }
    })
    const { source } = sam.draw('Plain')
    sam.draw('Pasted', {
      interactions: [
        {
          id: 'i',
          trigger: { type: 'ON_CLICK' },
          actions: [action('https://new.example/'), action('https://known.example/')]
        }
      ],
      source: {
        ...source,
        fig: {
          ...source.fig,
          rawNodeFields: {
            kept: 1,
            prototypeInteractions: [{ actions: [action('https://new.example/').data] }]
          },
          symbolOverrides: [{ name: 'Kept' }, { hyperlink: { url: 'file:///c:/x' } }]
        }
      }
    })
    await until(() => ann.has('Pasted'), 'the layer')
    for (const { editor } of [ann, sam]) {
      const pasted = layer(editor, 'Pasted')
      expect(pasted?.interactions[0].actions).toEqual([
        { type: 'NONE' },
        action('https://known.example/')
      ])
      expect(pasted?.source.fig.rawNodeFields).toEqual({ kept: 1 })
      expect(pasted?.source.fig.symbolOverrides).toEqual([{ name: 'Kept' }])
    }
    expect(held).toEqual(['links'])
    await expectTaken({ ann, sam })
  })

  test('undoing the deletion of a link brings it back on both sides', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const known = layer(sam.editor, 'Known')
    if (!known) throw new Error('No link')
    const copy = structuredClone(known)
    graph.deleteNode(known.id)
    await until(() => !ann.has('Known'), 'the deletion')
    graph.createNode('RECTANGLE', graph.getPages()[0].id, {
      name: 'Known',
      interactions: copy.interactions
    })
    await until(() => ann.has('Known'), 'the layer again')
    expect(urls(ann, 'Known')).toEqual(['https://known.example/'])
    expect(held).toEqual([])
    await expectTaken({ ann, sam })
  })

  test('a picture larger than a board takes is not painted', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const png = pngOf(20_000, 10)
    const small = pngOf(2, 1)
    const fill = (bytes: Uint8Array) => {
      const imageHash = computeImageHash(bytes)
      graph.images.set(imageHash, bytes)
      return {
        type: 'IMAGE' as const,
        imageHash,
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        blendMode: 'NORMAL' as const
      }
    }
    sam.draw('Picture', { fills: [fill(png), fill(small)] })
    await until(() => ann.has('Picture'), 'the picture')
    expect(layer(ann.editor, 'Picture')?.fills).toHaveLength(1)
    expect(ann.editor.graph.images.get(computeImageHash(small))).toEqual(small)
    expect(held).toEqual(['pictures'])
    await expectTaken({ ann, sam })
  })

  test('the last page stays', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const page = graph.getPages()[0]
    const { name, id } = page
    graph.deleteNode(id)
    await settle()
    expect(held).toEqual(['last-page'])
    expect(ann.editor.graph.getPages()).toHaveLength(1)
    // An agent's edit that fails is rolled back.
    graph.createNodeWithId(id, 'CANVAS', graph.rootId, { name })
    await expectTaken({ ann, sam })
  })

  test('other people’s words stay, and an agent answers in its person’s name', async () => {
    const { ann, sam, held } = await board()
    const { graph } = ann.editor
    const first = createCommentThread(graph, {
      pageId: graph.getPages()[0].id,
      at: { x: 1, y: 2 },
      author: { name: 'Ann' },
      text: 'Look',
      now: NOW
    })
    writeThreads(ann, () => [first])
    await until(() => threadsOf(sam).length === 1, 'the comment')

    const reply = createCommentReply({ name: 'Claude', agent: 'Claude' }, 'Done', NOW)
    writeThreads(sam, ([thread]) => [{ ...thread, resolved: true, replies: [reply] }])
    await until(() => threadsOf(ann)[0].resolved, 'the answer')
    expect(threadsOf(ann)[0].replies).toMatchObject([
      { author: 'Sam', agent: 'Claude', text: 'Done' }
    ])
    expect(held).toEqual([])

    writeThreads(sam, ([thread]) => [{ ...thread, text: 'Changed', deleted: true }])
    await settle()
    expect(held).toEqual(['comments'])
    for (const seat of [ann, sam]) {
      expect(threadsOf(seat)).toMatchObject([{ author: 'Ann', text: 'Look' }])
      expect(threadsOf(seat)[0].deleted).not.toBe(true)
    }
    await expectTaken({ ann, sam })
  })

  test('deletes its own comment', async () => {
    const { ann, sam, held } = await board()
    const { graph } = sam.editor
    const own = createCommentThread(graph, {
      pageId: graph.getPages()[0].id,
      at: { x: 1, y: 2 },
      author: { name: 'Sam' },
      text: 'Mine',
      now: NOW
    })
    writeThreads(sam, () => [own])
    await until(() => threadsOf(ann).length === 1, 'the comment')
    writeThreads(sam, ([thread]) => [{ ...thread, deleted: true }])
    await until(() => threadsOf(ann)[0].deleted === true, 'the deletion')
    expect(held).toEqual([])
    await expectTaken({ ann, sam })
  })
})

describe('a large edit that breaks no rule', () => {
  const PASTED = 3000
  const last = `Pasted ${PASTED - 1}`

  function paste(sam: TestGuest) {
    const page = sam.editor.graph.getPages()[0].id
    for (let index = 0; index < PASTED; index++) {
      sam.editor.graph.createNode('RECTANGLE', page, {
        name: `Pasted ${index}`,
        x: index,
        fills: Array.from({ length: 4 }, () => ({
          type: 'SOLID' as const,
          color: { r: 1, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true
        }))
      })
    }
  }

  test('arrives: thousands of layers and a picture of many megabytes', async () => {
    const { ann, sam, held } = await board()
    paste(sam)
    await until(() => ann.has(last), 'the last layer', 30_000)
    const bytes = pngOf(4000, 3000, 12_000_000, 7)
    const imageHash = computeImageHash(bytes)
    sam.editor.graph.images.set(imageHash, bytes)
    sam.draw('Picture', {
      fills: [
        {
          type: 'IMAGE',
          imageHash,
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    await until(() => ann.editor.graph.images.has(imageHash), 'the picture', 30_000)
    expect(held).toEqual([])
    await expectTaken({ ann, sam })
  })

  test('arrives after a lost connection too', async () => {
    const { ann, sam } = await board()
    boards?.network.cutAll()
    // At once, as Sam can be back on the board before anything here waits for it.
    paste(sam)
    await until(() => sam.phases.includes('reconnecting'), 'the line lost')
    await until(() => ann.has(last), 'what was drawn meanwhile', 60_000)
    await expectTaken({ ann, sam })
  })
})
