import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  firstPage,
  layer,
  pause,
  settle,
  TEST_FILE,
  until,
  type Boards,
  type TestGuest,
  type TestHost
} from '#collab-tests/hosting/boards'
import { closeRooms, hostByHand } from '#collab-tests/hosting/by-hand'
import { fields } from '#collab-tests/hosting/edits'
import { intruders, type Intruder } from '#collab-tests/hosting/hostile'
import { addLayer, documentOf, setField } from '#collab-tests/hosting/layers'
import { pngOf } from '#collab-tests/hosting/pictures'
import { KB, SMALL } from '#collab-tests/hosting/sizes'
import {
  createGuestEditLimits,
  type BoardHostEvent,
  type HeldBack,
  type SizeLimits
} from '#collab/hosting/index'
import { COLLAB_ACTIONS } from '#collab/room/protocol'
import * as Y from 'yjs'

import { SceneGraph } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { createInstance, syncInstances } from '@open-pencil/scene-graph/instances'
import { appendAll } from '@open-pencil/std/arrays'

let boards: Boards
const undo: (() => void)[] = []
beforeEach(() => {
  boards = createBoards()
})
afterEach(async () => {
  for (const step of undo.splice(0)) step()
  await boards.close()
})
const { insider, intruder, another } = intruders(() => boards, undo)

/** What takes this much of the host's memory, about, in a layer's name. */
const named = (bytes: number) => 'x'.repeat(bytes / 2)
const hostOf = (limits: Partial<SizeLimits> = {}, graph?: SceneGraph) =>
  boards.host({ door: false, sizeLimits: { ...SMALL, ...limits } }, graph)
const kinds = (ann: TestHost, kind: BoardHostEvent['kind']) =>
  ann.events.filter((event) => event.kind === kind)
const share = (ann: TestHost, name: string) => ann.person(name).share

/** A guest whose app leaves out what the board has no room for, as those of this version do. */
async function thrifty(ann: TestHost, name: string) {
  const heldBack: HeldBack[] = []
  const guest: { current?: TestGuest } = {}
  const limits = createGuestEditLimits({
    author: () => name,
    file: TEST_FILE,
    room: {
      left: () => guest.current?.guest.roomLeft.left() ?? null,
      spend: (bytes) => guest.current?.guest.roomLeft.spend(bytes)
    },
    onHeldBack: (what) => appendAll(heldBack, what)
  })
  const sam = await boards.join(ann, name, {}, limits)
  guest.current = sam
  await until(() => sam.guest.room() !== null, 'how much room there is')
  return { ...sam, heldBack }
}

/** Sends an edit from an app that knows no limits. */
function push(mallory: Intruder, change: (doc: Y.Doc) => void) {
  const since = Y.encodeStateVector(mallory.doc)
  mallory.doc.transact(() => change(mallory.doc))
  mallory.send(COLLAB_ACTIONS.yjsUpdate, Y.encodeStateAsUpdateV2(mallory.doc, since))
}
const large =
  (ann: TestHost, id: string, bytes = 2000 * KB) =>
  (doc: Y.Doc) =>
    addLayer(doc, id, ['RECTANGLE', firstPage(ann.editor.graph), { name: named(bytes) }])

describe('an edit too large for a board', () => {
  test('is turned down in words older apps know, and its sender stays', async () => {
    const ann = await hostOf()
    const mallory = await insider(ann)
    push(mallory, large(ann, 'big'))
    await until(() => mallory.last('reload') !== undefined, 'the reload')
    expect(mallory.last('reload')?.reason).toBe('edit-refused')
    expect(mallory.last('full')?.reason).toBe('you')
    expect(ann.room().ydoc.getMap('nodes').has('big')).toBe(false)
    expect(kinds(ann, 'too-large')).toMatchObject([{ person: { name: 'Mallory' }, reason: 'you' }])
    expect(ann.person('Mallory').presence).toBe('here')
    expect(kinds(ann, 'edit-refused')).toEqual([])
  })

  test('has an app of this version load the board again and say what is full', async () => {
    const ann = await hostOf()
    // Without limits of its own, it sends what does not fit.
    const sam = await boards.join(ann, 'Sam')
    const told: unknown[] = []
    sam.guest.onReload((reason, limit) => told.push([reason, limit]))
    sam.draw('Big', { cssClass: named(2000 * KB) } as never)
    sam.draw(named(2000 * KB))
    await until(() => told.length > 0, 'the reload')
    expect(told).toEqual([['too-large', 'you']])
    sam.reopen(true)
    await until(() => sam.room().hasDocument(), 'the board again')
    sam.draw('Small')
    await until(() => ann.has('Small'), 'what is drawn after it')
  })

  test('sent over and over ends in the sender going, much later than one refused', async () => {
    const ann = await hostOf()
    const mallory = await insider(ann)
    for (let count = 0; count < 13 && !mallory.status.ended; count++) {
      const reloads = mallory.controls.filter(({ type }) => type === 'reload').length
      push(mallory, large(ann, `big${count}`))
      await until(
        () =>
          mallory.status.ended ||
          mallory.controls.filter(({ type }) => type === 'reload').length > reloads,
        'an answer'
      )
      const fresh = new Y.Doc()
      Y.applyUpdateV2(fresh, Y.encodeStateAsUpdateV2(ann.room().ydoc))
      mallory.doc.destroy()
      Object.assign(mallory, { doc: fresh })
      await mallory.openBoard(fresh.clientID)
    }
    await until(() => mallory.last('over') !== undefined, 'the end')
    expect(mallory.last('over')?.reason).toBe('limits')
    expect(kinds(ann, 'too-large').length).toBeGreaterThan(10)
  })
})

describe('the room a guest has', () => {
  test('is told, and new layers that do not fit are left out before they are sent', async () => {
    const ann = await hostOf()
    const sam = await thrifty(ann, 'Sam')
    expect(sam.guest.room()?.left).toBe(768 * KB)
    sam.draw(named(2000 * KB))
    sam.draw('Fits')
    await until(() => ann.has('Fits'), 'what fits')
    expect(sam.heldBack).toEqual(['too-large'])
    expect(sam.has('Fits')).toBe(true)
    expect(sam.editor.graph.getPages()[0].childIds).toHaveLength(1)
    await settle()
    expect([sam.reloads, kinds(ann, 'too-large')]).toEqual([[], []])
  })

  test('holds over many edits in a row and while the host is away', async () => {
    const ann = await hostOf()
    const sam = await thrifty(ann, 'Sam')
    boards.network.cutAll()
    for (let count = 0; count < 40; count++) {
      sam.draw(`${count}`.padEnd(40 * KB, 'x'))
      await Promise.resolve()
    }
    const drawn = ({ editor }: { editor: TestHost['editor'] }) =>
      editor.graph.getPages()[0].childIds.length
    await until(() => drawn(ann) > 5 && drawn(ann) === drawn(sam), 'all that was kept')
    expect(sam.heldBack.length).toBeGreaterThan(0)
    expect(drawn(sam)).toBeLessThan(35)
    expect(sam.reloads).toEqual([])
    await until(() => (sam.guest.room()?.share ?? 0) > 0.8, 'the news of how full it is')
  })

  test('leaves a picture out, and the layer it was for stays', async () => {
    const ann = await hostOf()
    const sam = await thrifty(ann, 'Sam')
    const box = sam.draw('Box')
    await until(() => ann.has('Box'), 'the layer')
    const bytes = pngOf(400, 300, 1000 * KB)
    const imageHash = computeImageHash(bytes)
    sam.editor.graph.images.set(imageHash, bytes)
    sam.editor.graph.updateNode(box.id, {
      x: 77,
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
    await until(() => layer(ann.editor, 'Box')?.x === 77, 'the rest of the edit')
    expect(sam.heldBack).toEqual(['too-large'])
    expect(layer(sam.editor, 'Box')?.fills).toEqual([])
    expect(ann.room().ydoc.getMap('images').size).toBe(0)
  })

  test('takes an instance out with the component that does not fit', async () => {
    const ann = await hostOf()
    const sam = await thrifty(ann, 'Sam')
    const { graph } = sam.editor
    const main = graph.createNode('COMPONENT', firstPage(graph), { name: named(2000 * KB) })
    createInstance(graph, main.id, firstPage(graph))
    sam.draw('Fits')
    await until(() => ann.has('Fits'), 'what fits')
    expect(graph.getPages()[0].childIds).toHaveLength(1)
    expect(sam.reloads).toEqual([])
  })

  /** What becomes of layers on the board of someone who was told that this much is left. */
  async function draws(left: number | null, name: string) {
    const ann = await hostOf()
    const { editor, room } = await boards.join(ann, 'Sam')
    const { graph } = editor
    const old = graph.createNode('RECTANGLE', firstPage(graph), { name: 'Old' })
    await until(() => ann.has('Old'), 'the layer')
    const ydoc = room().ydoc
    room().dispose()
    const heldBack: HeldBack[] = []
    let spent = 0
    const limits = createGuestEditLimits({
      author: () => 'Sam',
      file: TEST_FILE,
      room: { left: () => left, spend: (bytes) => void (spent += bytes) },
      onHeldBack: (what) => appendAll(heldBack, what)
    })
    const node = graph.createNode('FRAME', firstPage(graph), { name })
    graph.reparentNode(old.id, node.id)
    const alone = graph.createNode('RECTANGLE', firstPage(graph), { name })
    const placed = new Set([node.id, old.id, alone.id])
    limits.tidyEdit(
      {
        changed: new Set(placed),
        placed,
        reordered: new Set(),
        previousParents: new Set(),
        deleted: new Set()
      },
      { graph, ydoc }
    )
    const stays = (id: string) => graph.getNode(id) !== undefined
    return { group: stays(node.id), old: stays(old.id), alone: stays(alone.id), heldBack, spent }
  }

  test('leaves a new group around layers from before, which would go with it', async () => {
    const after = await draws(0, named(100 * KB))
    expect(after).toMatchObject({ group: true, old: true, alone: false, heldBack: ['too-large'] })
    expect(after.spent).toBeGreaterThan(0)
  })

  test('takes small additions a while longer than large ones', async () => {
    expect(await draws(0, 'Small')).toMatchObject({ alone: true, heldBack: [] })
    expect(await draws(-20_000 * KB, 'Small')).toMatchObject({
      alone: false,
      heldBack: ['too-large']
    })
  })

  test('is not known on the board of an older host, which judges by itself', async () => {
    const after = await draws(null, named(2000 * KB))
    expect(after).toEqual({ group: true, old: true, alone: true, heldBack: [], spent: 0 })
  })
})

describe('what the host is told', () => {
  test('who has used how much, and once that they are near the end', async () => {
    const ann = await hostOf()
    const mallory = await insider(ann)
    expect(share(ann, 'Mallory')).toBe(0)
    expect(ann.host.state().size.level).toBe('ok')
    let changes = 0
    ann.host.onChange(() => changes++)
    for (let count = 0; count < 11; count++) push(mallory, large(ann, `n${count}`, 50 * KB))
    await until(() => kinds(ann, 'near-full').length > 0, 'the news')
    expect(kinds(ann, 'near-full')).toMatchObject([{ person: { name: 'Mallory' } }])
    expect(share(ann, 'Mallory')).toBeGreaterThan(0.8)
    expect(changes).toBeGreaterThan(0)
    // Less, but not little enough to be told anew.
    push(mallory, (doc) => doc.getMap('nodes').delete('n0'))
    push(mallory, large(ann, 'more', 50 * KB))
    await until(() => ann.room().ydoc.getMap('nodes').has('more'), 'the edits')
    await pause(600)
    expect(kinds(ann, 'near-full')).toHaveLength(1)
  })

  test('that guests together have little room left', async () => {
    const ann = await hostOf({ guest: 5000 * KB })
    const mallory = await insider(ann)
    for (let count = 0; count < 27; count++) push(mallory, large(ann, `n${count}`, 50 * KB))
    await until(
      () => kinds(ann, 'near-full').some((event) => event.person === null),
      'the news',
      5000
    )
    expect(ann.host.state().size.level).toBe('near')
  })

  test('and all of it starts anew when the board is opened without its history', async () => {
    const ann = await hostOf()
    const sam = await boards.join(ann, 'Sam')
    for (let count = 0; count < 10; count++) sam.draw(`${count}`.padEnd(25 * KB, 'x'))
    await until(() => ann.has('9'.padEnd(25 * KB, 'x')), 'the layers')
    await until(() => share(ann, 'Sam') > 0.6, 'the share')
    const before = ann.host.state().size.fullness
    ann.reopen()
    ann.room().shareDocument()
    await until(() => sam.reloads.length > 0, 'the news of the other document')
    expect(sam.reloads).toEqual(['board-replaced'])
    sam.reopen(true)
    await until(() => sam.guest.room()?.share === 0, 'the new share')
    expect(share(ann, 'Sam')).toBe(0)
    expect(ann.host.state().size.fullness).toBeLessThan(before)
    sam.draw('After')
    await until(() => ann.has('After'), 'what is drawn after it')
  })
})

describe('what someone added', () => {
  const added = (ann: TestHost, id: string) =>
    ann.host
      .layersAddedBy(id)
      .map((layerId) => ann.editor.graph.getNode(layerId)?.name)
      .sort()

  test('is found by its outermost layers, also once they have left', async () => {
    const ann = await hostOf()
    const sam = await boards.join(ann, 'Sam')
    const { id } = ann.person('Sam')
    const { graph } = sam.editor
    const frame = graph.createNode('FRAME', firstPage(graph), { name: 'Frame' })
    graph.createNode('RECTANGLE', frame.id, { name: 'Inside' })
    sam.draw('Alone')
    ann.draw('Ann’s')
    await until(() => ann.has('Inside') && sam.has('Ann’s'), 'all layers')
    graph.updateNode(layer(sam.editor, 'Ann’s')?.id ?? '', { x: 5 })
    await until(() => layer(ann.editor, 'Ann’s')?.x === 5, 'the change')
    expect(added(ann, id)).toEqual(['Alone', 'Frame'])
    sam.guest.leave()
    await until(() => kinds(ann, 'left').length > 0, 'leaving')
    expect(added(ann, id)).toEqual(['Alone', 'Frame'])
  })

  test('leaves out what others have put in it or show', async () => {
    const ann = await hostOf()
    const sam = await boards.join(ann, 'Sam')
    const { id } = ann.person('Sam')
    const { graph } = sam.editor
    const page = firstPage(graph)
    const frame = graph.createNode('FRAME', page, { name: 'Shared' })
    graph.createNode('RECTANGLE', frame.id, { name: 'Sam’s in it' })
    graph.createNode('COMPONENT', page, { name: 'Button' })
    const unused = graph.createNode('COMPONENT', page, { name: 'Unused' })
    createInstance(graph, unused.id, page, { name: 'Shows unused' })
    await until(() => ann.has('Shows unused'), 'all layers')
    ann.editor.graph.createNode('RECTANGLE', frame.id, { name: 'Ann’s in it' })
    createInstance(ann.editor.graph, layer(ann.editor, 'Button')?.id ?? '', page)
    await settle()
    expect(added(ann, id)).toEqual(['Sam’s in it', 'Shows unused', 'Unused'])
  })
})

describe('a board larger than an app can open', () => {
  const opened = (before: number, now: number) => ({
    opened: { before: { bytes: 1e9, values: before }, now: { bytes: 1e9, values: now } }
  })

  test('ends the visit of an older app with a reason it knows, and says so', async () => {
    const ann = await hostOf(opened(10, 1e6))
    const old = await intruder(ann.link())
    old.hello('Otto')
    await old.openBoard()
    await until(() => old.last('over') !== undefined, 'the end')
    expect(old.last('over')?.reason).toBe('version')
    expect(kinds(ann, 'cannot-open')).toMatchObject([
      { person: { name: 'Otto' }, why: 'old-version' }
    ])
    const sam = await boards.join(ann, 'Sam')
    expect(sam.room().hasDocument()).toBe(true)
  })

  test('says of a newer app that the board is too large', async () => {
    const ann = await hostOf(opened(10, 10))
    const sam = boards.ask(ann.link(), 'Sam')
    await until(() => sam.state().phase === 'on-board', 'the board')
    sam.reopen()
    await until(() => sam.state().phase === 'over', 'the end')
    expect(sam.phases.at(-1)).toBe('too-large')
    expect(kinds(ann, 'cannot-open')).toMatchObject([{ why: 'too-large' }])
  })

  test('is told to the guest when its copy cannot be read', async () => {
    const ann = await hostOf()
    const sam = boards.ask(ann.link(), 'Sam')
    await until(() => sam.state().phase === 'on-board', 'the board')
    const join = sam.guest.joinRoom
    let unreadable = 0
    const doc = new Y.Doc()
    const joined = join('room', { ydoc: doc, awareness: { clientID: doc.clientID } as never })
    undo.push(() => void joined.leave())
    joined.onUnreadable?.('host')
    unreadable++
    await until(() => sam.state().phase === 'over', 'the end')
    expect([unreadable, sam.phases.at(-1)]).toEqual([1, 'too-large'])
  })
})

describe('guests who keep the host busy', () => {
  test('get one copy of the board at a time, and their last question is answered', () => {
    const ydoc = documentOf({ box: ['RECTANGLE', 'page'] })
    const { guest } = hostByHand(ydoc)
    undo.push(closeRooms)
    const sam = guest('sam')
    sam.slowDown()
    sam.connect()
    // Asking again, or opening the board anew, brings no other copy while one is on its way.
    for (let count = 0; count < 5; count++) sam.say('sync-step-1', Y.encodeStateVector(sam.doc))
    expect(sam.copies()).toBe(1)
    sam.connect()
    expect(sam.copies()).toBe(0)
    setField(ydoc, 'box', 'x', 5)
    sam.catchUp()
    expect(sam.copies()).toBe(1)
    sam.take()
    expect(fields(sam.doc, 'nodes', 'box').get('x')).toBe(5)
  })

  test('stay remembered while away only up to a number', async () => {
    boards = createBoards({ awayMs: 20 })
    const ann = await hostOf()
    const tickets: Intruder[] = []
    for (let count = 0; count < 52; count++) {
      const one = await intruder(ann.link())
      one.hello(`G${count}`)
      await until(() => one.last('welcome') !== undefined, 'the welcome')
      tickets.push(one)
      one.session.close()
      await until(() => kinds(ann, 'left').length === count + 1, 'being away')
    }
    await expect(another(ann, tickets[0])).rejects.toThrow('refused')
    const back = await another(ann, tickets[51])
    back.hello('G51')
    await until(() => back.last('welcome') !== undefined, 'the welcome')
  }, 30_000)
})

describe('honest work', () => {
  test('with a component of many instances is no multiplying', async () => {
    const graph = new SceneGraph()
    const page = firstPage(graph)
    const main = graph.createNode('COMPONENT', page, { name: 'Row' })
    graph.createNode('RECTANGLE', main.id, { name: 'One' })
    for (let count = 0; count < 300; count++) createInstance(graph, main.id, page)
    const ann = await boards.host({ sizeLimits: { unbuilt: 400 } }, graph)
    const sam = await boards.join(ann, 'Sam')
    const copy = sam.editor.graph
    // The editor sends the change to the component first, and what it makes of its instances after.
    copy.createNode('RECTANGLE', main.id, { name: 'Two' })
    await until(() => ann.has('Two') || sam.reloads.length > 0, 'the change')
    syncInstances(copy, main.id)
    const all = () => Array.from(ann.editor.graph.getAllNodes()).filter((n) => n.name === 'Two')
    await until(() => all().length === 301 || sam.reloads.length > 0, 'all copies', 10_000)
    expect(sam.reloads).toEqual([])
    expect(share(ann, 'Sam')).toBeLessThan(0.02)
  }, 20_000)

  test('counts again when the host opens the same document once more', async () => {
    const ann = await hostOf()
    ann.draw('x'.repeat(400 * KB))
    let told = 0
    ann.host.onChange(() => (told = ann.host.state().size.fullness))
    await until(() => told > 0.2, 'the size')
    ann.reopen()
    ann.room().shareDocument()
    await until(() => told > 0.2, 'the size of the board opened again')
  })

  test('goes on for the host whatever guests have filled', async () => {
    const ann = await hostOf()
    const mallory = await insider(ann)
    for (let count = 0; count < 11; count++) push(mallory, large(ann, `n${count}`, 50 * KB))
    for (let count = 0; count < 80; count++) ann.draw(`${count}`.padEnd(30 * KB, 'x'))
    await until(() => ann.host.state().size.level === 'full', 'a full board', 5000)
    push(mallory, (doc) => setField(doc, 'n1', 'x', 9))
    await until(() => ann.editor.graph.getNode('n1')?.x === 9, 'a small edit on a full board')
    push(mallory, (doc) => doc.getMap('nodes').delete('n1'))
    await until(() => ann.editor.graph.getNode('n1') === undefined, 'a deletion')
  })
})
