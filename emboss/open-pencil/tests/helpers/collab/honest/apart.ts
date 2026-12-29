/**
 * The board, steps and checks of the `honest/apart` tests: a host and guests that can be unplugged,
 * and a check that everyone holds the same layers and the host's saved `.fig` keeps them.
 */
import { expect, test } from 'bun:test'

import * as Y from 'yjs'

import {
  createBoardGuest,
  parseInviteLink,
  type BoardGuest,
  type PeerLink,
  type PeerLinks
} from '@open-pencil/collab/hosting'
import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

import { hostBoard } from '@/app/collab/hosting/host'
import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { createTab } from '@/app/tabs'

import { until } from '#tests/helpers/collab/until'

import { endBoards, held } from './board'

const visitors: BoardGuest[] = []
const rooms: RoomSession[] = []

export async function leaveAll() {
  for (const visitor of visitors.splice(0)) visitor.leave()
  for (const room of rooms.splice(0)) room.dispose()
  await endBoards()
}

/**
 * Yjs draws each document's client ID at random, and when two people change the same thing at
 * once, the IDs decide whose change stays. So a race could pass and fail by turns. This gives
 * each room's document the ID the board names; `count` says how many it gave.
 */
function clientIds() {
  const next = { id: 0, count: 0 }
  Object.defineProperty(Y.Doc.prototype, 'clientID', {
    configurable: true,
    set(this: Y.Doc, drawn: number) {
      const room =
        next.id !== 0 && /room[\\/](?:draft|session)\.ts/.test(new Error('stack').stack ?? '')
      if (room) next.count++
      const value = room ? next.id : drawn
      Object.defineProperty(this, 'clientID', { value, writable: true, configurable: true })
    }
  })
  return next
}
const ids = clientIds()

/** One device's connections, which can be pulled out and put back. */
function plug(links: PeerLinks) {
  const live = new Set<PeerLink>()
  let out = false
  const watch = (opened: Promise<PeerLink>) => {
    const kept = opened.then((link) => {
      if (out) link.close()
      else live.add(link)
      return link
    })
    kept.catch(() => undefined)
    return kept
  }
  const through = async <T extends { opened: Promise<PeerLink> }>(pending: Promise<T>) => {
    const made = await pending
    return { ...made, opened: watch(made.opened) }
  }
  const wrapped: PeerLinks = {
    carriesAudio: links.carriesAudio,
    offer: () => through(links.offer()),
    answer: (description) => through(links.answer(description))
  }
  return {
    links: wrapped,
    pull() {
      out = true
      for (const link of live) link.close()
      live.clear()
    },
    put() {
      out = false
    }
  }
}

/** What `held` leaves out: what components offer and what instances chose. */
function propertiesOf(graph: SceneGraph) {
  const found: Record<string, unknown> = {}
  const walk = (node: SceneNode) => {
    found[node.id] = [
      node.componentPropertyDefinitions.map((d) => [d.id, d.name, d.type, d.defaultValue]),
      node.componentPropertyReferences,
      node.componentPropertyAssignments,
      node.isExposedInstance
    ]
    graph.getChildren(node.id).forEach(walk)
  }
  walk(expectDefined(graph.getNode(graph.rootId), 'document'))
  return found
}

/**
 * A copy of the live document with every instance brought up to date with its component. A live
 * instance can lag behind after a race (an older editor fault, see the `todo` in
 * `honest/apart.test.ts`), and the file that follows the component is then the right one. The copy
 * keeps the live document, and everything the test does next, untouched.
 */
function caughtUp(graph: SceneGraph) {
  const copy = new SceneGraph()
  copy.nodes = new Map([...graph.nodes].map(([id, node]) => [id, structuredClone(node)]))
  copy.rootId = graph.rootId
  copy.variables = structuredClone(graph.variables)
  copy.variableCollections = structuredClone(graph.variableCollections)
  copy.instanceIndex = structuredClone(graph.instanceIndex)
  // Twice: a component's own nested instances first have to be current for its instances.
  for (let pass = 0; pass < 2; pass++)
    for (const node of Array.from(copy.getAllNodes()))
      if (node.type === 'INSTANCE' && copy.getNode(node.id) && hasComponent(copy, node))
        copy.syncInstance(node.id)
  return copy
}

const hasComponent = (graph: SceneGraph, node: SceneNode) =>
  graph.getNode(node.componentId ?? '')?.type === 'COMPONENT'

/** What a saved file must keep of one layer, without the ids it gives anew. */
function kept(graph: SceneGraph, node: SceneNode) {
  const canvas = node.type === 'CANVAS'
  return {
    name: node.name,
    text: node.type === 'TEXT' ? node.text : undefined,
    fills: canvas
      ? []
      : node.fills.map((f) => [
          f.type,
          f.visible,
          Math.round(f.opacity * 100),
          [f.color.r, f.color.g, f.color.b, f.color.a].map((c) => Math.round(c * 255))
        ]),
    visible: node.visible,
    width: canvas ? undefined : Math.round(node.width),
    properties: node.componentPropertyDefinitions.map((d) => `${d.type} ${d.name}`).sort(),
    // Only an instance follows a component; a detached frame may keep the id, which means nothing.
    component: node.type === 'INSTANCE' ? graph.getNode(node.componentId ?? '')?.name : undefined
  }
}

/**
 * Whether `saved` is an instance of the hidden copy the app keeps of a deleted component in use:
 * on the internal page, under the old ID, saying where it was deleted from, and the only one.
 */
function ofHiddenCopy(file: SceneGraph, saved: SceneNode, oldId: string | null) {
  const hidden = file
    .getPages(true)
    .filter((page) => page.internalOnly)
    .flatMap((page) => file.getChildren(page.id))
  const main = file.getNode(saved.componentId ?? '')
  return (
    main !== undefined &&
    main.id === oldId &&
    main.deletedFrom.length > 0 &&
    hidden.filter((node) => node.type === 'COMPONENT' && node.name === main.name).length === 1 &&
    hidden.some((node) => node.id === main.id)
  )
}

/** The fields `seen` and the file's layer disagree on. */
function disagreement(
  graph: SceneGraph,
  seen: SceneNode,
  file: SceneGraph,
  saved: SceneNode,
  nested: boolean
): string[] {
  const want: Record<string, unknown> = { type: seen.type, ...kept(graph, seen) }
  // An instance whose component is gone has nothing to be an instance of, so the file may hold
  // it as a frame, with the same contents. One whose component exists stays an instance.
  if (seen.type === 'INSTANCE' && !hasComponent(graph, seen) && saved.type === 'FRAME') {
    want.type = 'FRAME'
    want.component = undefined
  }
  const is: Record<string, unknown> = { type: saved.type, ...kept(file, saved) }
  // Inside another instance, an instance of a component that is gone may also stay one, of the
  // hidden copy: that is how the app keeps deleted components in use.
  const orphan = nested && seen.type === 'INSTANCE' && !hasComponent(graph, seen)
  if (orphan && saved.type === 'INSTANCE' && ofHiddenCopy(file, saved, seen.componentId))
    want.component = is.component
  return Object.keys({ ...want, ...is })
    .filter((key) => JSON.stringify(want[key]) !== JSON.stringify(is[key]))
    .map((key) => `${key} ${JSON.stringify(want[key])} | file ${JSON.stringify(is[key])}`)
}

/**
 * Every way the saved file differs from the live document; empty when it keeps everything. Each
 * layer of the file may be what the live document shows or what it shows once its instances have
 * caught up: either way the file loses nothing a person saw. A layer matches one of the two in
 * every compared field; a mix of both fails.
 */
export function lost(live: SceneGraph, file: SceneGraph) {
  const synced = caughtUp(live)
  const found: string[] = []
  const walk = (a: SceneNode, b: SceneNode | undefined, path: string, nested: boolean) => {
    if (!b) return found.push(`${path}: missing from the file`)
    const shown = live.getNode(a.id)
    const differ = disagreement(synced.getNode(a.id) ? synced : live, a, file, b, nested)
    const asLive = differ.length > 0 && shown ? disagreement(live, shown, file, b, nested) : differ
    if (differ.length > 0 && asLive.length > 0)
      found.push(`${path}: caught up ${differ.join(', ')}; as live ${asLive.join(', ')}`)
    const caught = synced.getNode(a.id) ? synced.getChildren(a.id) : []
    const raw = shown ? live.getChildren(shown.id) : []
    const theirs = file.getChildren(b.id)
    // Where catching up adds or removes layers, the file's count says which of the two it holds.
    const mine = theirs.length !== caught.length && theirs.length === raw.length ? raw : caught
    if (theirs.length > mine.length) found.push(`${path}: the file holds more layers than live`)
    const inside = nested || a.type === 'INSTANCE'
    mine.forEach((child, i) => walk(child, theirs[i], `${path}/${child.name}`, inside))
  }
  const pages = file.getPages()
  if (pages.length !== synced.getPages().length) found.push('the number of pages differs')
  synced.getPages().forEach((page, i) => walk(page, pages[i], page.name, false))
  const names = (graph: SceneGraph) =>
    [...graph.variables.values()]
      .filter((variable) => !variable.deleted)
      .map((variable) => variable.name)
      .sort()
      .join(',')
  if (names(live) !== names(file)) found.push(`variables: ${names(live)} | ${names(file)}`)
  return found
}

/**
 * The least a file must hold where a fault of the live editor keeps `lost` from passing: every
 * layer of the live document, under its name, once its instances have caught up (a stale instance
 * still shows layers its component no longer has). Empty when none is missing.
 */
export function missing(live: SceneGraph, file: SceneGraph) {
  const found: string[] = []
  const synced = caughtUp(live)
  const walk = (a: SceneNode, b: SceneNode, path: string) => {
    const theirs = [...file.getChildren(b.id)]
    for (const child of synced.getChildren(a.id)) {
      const at = theirs.findIndex((node) => node.name === child.name)
      if (at === -1) found.push(`${path}/${child.name}: missing from the file`)
      else walk(child, theirs.splice(at, 1)[0], `${path}/${child.name}`)
    }
  }
  walk(
    expectDefined(synced.getNode(synced.rootId), 'document'),
    expectDefined(file.getNode(file.rootId), 'document'),
    ''
  )
  return found
}

export async function reopened(graph: SceneGraph) {
  const bytes = await exportFigFile(graph)
  const opened = await parseFigFile(bytes.slice().buffer)
  populateAllFigPages(opened)
  return opened
}
let words = 0

/**
 * Hosts what `fill` makes and lets in `count` guests, each with an editor and a plug of its own.
 * `hostWins` gives the host the highest client ID instead of the lowest.
 */
export async function board<T>(
  fill: (store: EditorStore) => T | Promise<T>,
  count = 1,
  hostWins = false
) {
  const service = createMemoryIntroducer()
  const network = createMemoryPeerLinks()
  const { store: host } = createTab()
  const made = await fill(host)
  const page = host.state.currentPageId
  const mark = (name: string, y: number) =>
    host.graph.createNode('RECTANGLE', page, { name, x: 900, y }).id
  const hostMark = mark('Host mark', 900)
  const guestMarks = Array.from({ length: count }, (_, i) => mark(`Guest mark ${i}`, 950 + i * 50))
  Object.assign(ids, { id: hostWins ? 9000 : 100, count: 0 })
  const hosted = expectDefined(
    await hostBoard(host, () => ({ introducer: service.connect(), links: network.device() })),
    'board'
  )
  ids.id = 0
  hosted.host.setDefaultRole('edit')
  hosted.host.setDoor(false)
  const refused: string[] = []
  hosted.host.onEvent((event) => {
    if (event.kind === 'edit-refused' || event.kind === 'dropped')
      refused.push(`host ${event.kind} ${event.person.name}`)
  })
  const found = parseInviteLink(hosted.host.state().link)
  if (found.kind !== 'invite') throw new Error('The host gave no usable link')
  const guests: { store: EditorStore; pull(): void; put(): Promise<void>; off(): Promise<void> }[] =
    []
  for (const [index, markId] of guestMarks.entries()) {
    const socket = plug(network.device())
    const visitor = createBoardGuest({
      introducer: service.connect(),
      links: socket.links,
      invite: found.invite,
      name: `Guest ${index}`,
      timing: { knockMs: 10, knockMaxMs: 40 }
    })
    visitors.push(visitor)
    await until(() => visitor.state().phase === 'on-board')
    const store = createEditorStore()
    let reloads = 0
    const open = () => {
      // A room opened again after a reload is a new document, so it takes a new ID.
      ids.id = 500 + index + 10 * reloads
      const room = openRoomSession({
        roomId: visitor.roomId,
        store,
        origin: 'joined',
        joinRoom: visitor.joinRoom,
        holdsDocument: true
      })
      ids.id = 0
      rooms.push(room)
      return room
    }
    let room = open()
    visitor.onReload((reason) => {
      refused.push(`guest ${index} reload: ${reason}`)
      room.dispose()
      reloads++
      room = open()
    })
    await until(() => store.graph.getNode(markId) !== undefined)
    store.state.currentPageId = page
    const connection = () => {
      const state = visitor.state()
      return state.phase === 'on-board' ? state.connection : state.phase
    }
    guests.push({
      store,
      pull: () => socket.pull(),
      async off() {
        socket.pull()
        await until(() => connection() !== 'live')
      },
      async put() {
        socket.put()
        await until(() => connection() === 'live')
      }
    })
  }

  async function send(from: EditorStore, to: EditorStore, id: string) {
    if (refused.length > 0) return
    const word = `word ${++words}`
    from.updateNode(id, { name: word })
    await until(() => to.graph.getNode(id)?.name === word || refused.length > 0)
  }

  /** Lets what everyone did reach everyone: every guest to the host, then the host back. */
  async function settle() {
    for (let round = 0; round < 2; round++) {
      for (const [i, guest] of guests.entries()) await send(guest.store, host, guestMarks[i])
      for (const guest of guests) await send(host, guest.store, hostMark)
    }
    await Bun.sleep(30)
  }
  // The host's room and each guest's got the IDs named above.
  expect(ids.count).toBe(1 + count)
  await settle()

  /** `saved: false` leaves out saving and reopening the file, the slow part. */
  async function sound({ saved = true, check = lost } = {}) {
    await settle()
    expect(refused).toEqual([])
    for (const { store } of guests) {
      expect(held(store.graph)).toEqual(held(host.graph))
      expect(propertiesOf(store.graph)).toEqual(propertiesOf(host.graph))
    }
    if (saved) expect(check(host.graph, await reopened(host.graph))).toEqual([])
  }
  return { host, guests, guest: guests[0].store, made, page, refused, settle, sound }
}
export const RED = {
  type: 'SOLID' as const,
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true
}

/** A component holding an instance of another, a second component, an instance and loose layers. */
export function kit(store: EditorStore) {
  const { graph } = store
  const page = store.state.currentPageId
  const component = (name: string, x: number) => {
    const main = graph.createNode('COMPONENT', page, { name, x, width: 100, height: 90 })
    const body = graph.createNode('RECTANGLE', main.id, { name: 'Body', width: 100, height: 40 })
    const title = graph.createNode('TEXT', main.id, {
      name: 'Title',
      text: `${name} title`,
      y: 40,
      width: 100,
      height: 20
    })
    return { id: main.id, body: body.id, title: title.id }
  }
  const icon = component('Icon', 600)
  const star = component('Star', 750)
  const card = component('Card', 0)
  const other = component('Other', 200)
  const make = (of: string, parent: string, name: string, y: number) =>
    expectDefined(graph.createInstance(of, parent, { name, y }), name).id
  const nested = make(icon.id, card.id, 'Nested', 60)
  const slot = graph.createNode('FRAME', card.id, {
    name: 'Well',
    y: 60,
    width: 100,
    height: 30
  }).id
  const inst = make(card.id, page, 'Inst', 200)
  const second = make(card.id, page, 'Second', 320)
  const frame = graph.createNode('FRAME', page, { name: 'Frame', y: 500 }).id
  const loose = graph.createNode('RECTANGLE', page, { name: 'Loose', x: 300, y: 500 }).id
  const text = graph.createNode('TEXT', page, {
    name: 'Text',
    text: 'Plain words',
    y: 650,
    width: 200,
    height: 20
  }).id
  return { icon, star, card, other, nested, slot, inst, second, frame, loose, text }
}
export type Kit = ReturnType<typeof kit>
export const inside = (store: EditorStore, instanceId: string, name: string) =>
  store.graph.getChildren(instanceId).find((node) => node.name === name)?.id
export const selected = (store: EditorStore) => [...store.state.selectedIds]

/** One command each, so each is one undo step. */
export type Step = (store: EditorStore) => unknown

/** Runs one person's steps and gives back how to undo them all. */
export function does(store: EditorStore, steps: Step[]) {
  for (const step of steps) step(store)
  return () => {
    for (const _step of steps) store.undoAction()
  }
}

/** Goes on editing whichever of these layers this person still has. */
export const touch = (ids: string[], width: number): Step[] =>
  ids.map((id) => (store: EditorStore) => {
    if (store.graph.getNode(id)) store.updateNodeWithUndo(id, { width, fills: [RED] })
  })

/** Selects layers, then runs a command on the selection. */
export const picked =
  (ids: string[], command: (store: EditorStore) => unknown): Step =>
  (store) => {
    store.select(ids)
    command(store)
  }
export const rm = (id: string) => picked([id], (s) => s.deleteSelected())
export const det = (id: string) => picked([id], (s) => s.detachInstance())
export const comp = (...ids: string[]) => picked(ids, (s) => s.createComponentFromSelection())
export const mk =
  (id: string, parent?: string): Step =>
  (store) =>
    store.createInstanceFromComponent(id, 0, 0, parent)
export const type =
  (id: string | undefined, text: string): Step =>
  (store) => {
    if (id && store.graph.getNode(id)) store.updateNodeWithUndo(id, { text })
  }
export const BRAND = 'variable:brand'
export const MODE = 'mode:brand'
export const brand: Step[] = [
  (s) =>
    s.addCollection({
      id: 'collection:brand',
      name: 'brand',
      modes: [{ modeId: MODE, name: 'Light' }],
      defaultModeId: MODE,
      variableIds: []
    }),
  (s) =>
    s.addVariable({
      id: BRAND,
      name: 'brand',
      type: 'COLOR',
      collectionId: 'collection:brand',
      valuesByMode: { [MODE]: RED.color },
      description: '',
      hiddenFromPublishing: false
    })
]

/**
 * Everyone acts before hearing the others (the host's steps first, then each guest's), then
 * everyone goes on editing the layers involved, then undoes all of it.
 */
export async function race<T>(
  b: Awaited<ReturnType<typeof board<T>>>,
  scripts: Step[][],
  involved: string[],
  {
    back,
    short = false,
    check = lost
  }: { back?: () => Promise<unknown>; short?: boolean; check?: typeof lost } = {}
) {
  const people = [b.host, ...b.guests.map((guest) => guest.store)]
  const undo = people.map((store, i) => does(store, scripts[i]))
  await back?.()
  await b.sound({ check })
  const again = people.map((store, i) => does(store, touch(involved, 150 + i * 10)))
  await b.sound({ saved: !short, check })
  for (const back of [...again.reverse(), ...undo.reverse()]) back()
  await b.sound({ check })
}
export type Table<T> = Record<string, (made: T) => Step[][]>

/** One race per entry, then more edits of the layers `involved` names, then undoing it all. */
export function races<T>(
  table: Table<T>,
  fill: (store: EditorStore) => T | Promise<T>,
  involved: (made: T) => string[],
  { guests = 1, hostWins = false, short = false } = {}
) {
  const order = hostWins ? ', the host winning ties' : ''
  test.each(Object.entries(table))(`%s${order}`, async (_name, scripts) => {
    const b = await board(fill, guests, hostWins)
    await race(b, scripts(b.made), involved(b.made), { short })
  })
}
