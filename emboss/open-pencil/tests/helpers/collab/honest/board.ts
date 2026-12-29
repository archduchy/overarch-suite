/** A host and a guest on one board, and what must be true after the guest has edited it. */
import { expect } from 'bun:test'

import {
  createBoardGuest,
  createGuestEditLimits,
  parseInviteLink,
  type BoardGuest
} from '@open-pencil/collab/hosting'
import {
  exportFigFile,
  figFileValues,
  parseFigFile,
  populateAllFigPages
} from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

import { answerEndHosting } from '@/app/collab/hosting/end-prompt'
import { hostBoard } from '@/app/collab/hosting/host'
import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { closeTab, createTab, getTabsSnapshot } from '@/app/tabs'

import { endWaits, until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

const service = createMemoryIntroducer()
const network = createMemoryPeerLinks()
const services = () => ({ introducer: service.connect(), links: network.device() })

const guests: BoardGuest[] = []
const rooms: RoomSession[] = []

/** Takes down what a test put up; belongs in `afterEach`. */
export async function endBoards(): Promise<void> {
  endWaits()
  answerEndHosting(false)
  for (const guest of guests.splice(0)) guest.leave()
  for (const room of rooms.splice(0)) room.dispose()
  for (const tab of getTabsSnapshot()) {
    const closing = closeTab(tab.id, 'discard')
    answerEndHosting(true)
    await closing
  }
  // Who came and left is told in toasts, which the next test file would find.
  clearToasts()
}

const round = (value: unknown): unknown => {
  if (typeof value === 'number') return Math.round(value * 100) / 100
  if (Array.isArray(value)) return value.map(round)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, round(item)]))
  }
  return value
}

/** What both people should hold alike: every layer, and the document's variables. */
export function held(graph: SceneGraph) {
  // Only what hangs from the document: an editor keeps layers of the one it had before joining.
  const under = (node: SceneNode): SceneNode[] => [
    node,
    ...graph.getChildren(node.id).flatMap(under)
  ]
  const layers = Object.fromEntries(
    under(expectDefined(graph.getNode(graph.rootId), 'document')).map((node) => [
      node.id,
      round({
        name: node.name,
        type: node.type,
        parentId: node.parentId,
        childIds: node.childIds,
        box: [node.x, node.y, node.width, node.height],
        visible: node.visible,
        text: node.text,
        styleRuns: node.styleRuns,
        fills: node.fills,
        componentId: node.componentId,
        boundVariables: node.boundVariables,
        annotations: node.annotations,
        measurements: node.measurements
      })
    ])
  )
  const variables = Object.fromEntries(
    [...graph.variables.values()]
      .filter((variable) => !variable.deleted)
      .map((variable) => [variable.id, round([variable.name, variable.valuesByMode])])
  )
  return { layers, variables }
}

/** The layers a file should keep, without the ids it gives anew. */
function outline(graph: SceneGraph) {
  const walk = (node: SceneNode): unknown => ({
    name: node.name,
    type: node.type,
    text: node.type === 'TEXT' ? node.text : undefined,
    fills: node.type === 'CANVAS' ? undefined : round(node.fills.map((fill) => fill.color)),
    children: graph.getChildren(node.id).map(walk)
  })
  return {
    pages: graph.getPages().map(walk),
    variables: [...graph.variables.values()]
      .filter((variable) => !variable.deleted)
      .map((variable) => variable.name)
      .sort()
  }
}

async function reopened(graph: SceneGraph) {
  const bytes = await exportFigFile(graph)
  const opened = await parseFigFile(bytes.slice().buffer)
  populateAllFigPages(opened)
  return opened
}

let marks = 0

/** Hosts what `fill` puts in a document, and lets one guest with an editor of its own in. */
export async function shared<T>(fill: (store: EditorStore) => T | Promise<T>) {
  const { store: host } = createTab()
  const made = await fill(host)
  const page = host.state.currentPageId
  const hostMark = host.graph.createNode('RECTANGLE', page, { name: 'Host mark', y: 900 }).id
  const guestMark = host.graph.createNode('RECTANGLE', page, { name: 'Guest mark', y: 950 }).id

  const board = expectDefined(await hostBoard(host, services), 'board')
  board.host.setDefaultRole('edit')
  board.host.setDoor(false)
  const refused: string[] = []
  board.host.onEvent((event) => {
    if (event.kind === 'edit-refused' || event.kind === 'dropped')
      refused.push(`host ${event.kind}`)
  })

  const found = parseInviteLink(board.host.state().link)
  if (found.kind !== 'invite') throw new Error('The host gave no usable link')
  const { invite } = found

  /** Lets someone in, whose `store` shows the board. */
  async function letIn(name: string, store: EditorStore) {
    const visitor = createBoardGuest({ ...services(), invite, name })
    guests.push(visitor)
    await until(() => visitor.state().phase === 'on-board')
    const open = () => {
      const room = openRoomSession({
        roomId: visitor.roomId,
        store,
        origin: 'joined',
        joinRoom: visitor.joinRoom,
        holdsDocument: true,
        limits: createGuestEditLimits({
          author: () => name,
          file: figFileValues(() => store.graph),
          room: visitor.roomLeft,
          onHeldBack: (what) => refused.push(`${name} held back: ${[...what].join(', ')}`)
        })
      })
      rooms.push(room)
      return room
    }
    return { visitor, open }
  }

  const guest = createEditorStore()
  const { visitor, open } = await letIn('Ana', guest)
  let room = open()
  visitor.onReload((reason) => {
    refused.push(`guest reload: ${reason}`)
    room.dispose()
    room = open()
  })
  await until(() => guest.graph.getNode(guestMark) !== undefined)
  // Only which page is looked at; switching as the canvas does would also fetch the file's fonts.
  guest.state.currentPageId = page

  /** Lets what each side did reach the other: a word sent after it arrives after it. */
  async function settle() {
    for (const [from, to, id] of [
      [guest, host, guestMark],
      [host, guest, hostMark],
      [guest, host, guestMark]
    ] as const) {
      const word = `mark ${++marks}`
      if (refused.length > 0) break
      from.updateNode(id, { name: word })
      await until(() => to.graph.getNode(id)?.name === word || refused.length > 0)
    }
    await Bun.sleep(30)
  }
  await settle()

  /** The guest was not turned away, both hold the same, and the host's file opens with it. */
  async function sound() {
    await settle()
    expect(refused).toEqual([])
    expect(held(guest.graph)).toEqual(held(host.graph))
    expect(outline(await reopened(host.graph))).toEqual(outline(host.graph))
  }

  /** What someone who comes now is shown, with nothing left to arrive. */
  async function newcomer() {
    await settle()
    const store = createEditorStore()
    const { open: openBoard } = await letIn('Ben', store)
    openBoard()
    await until(() => store.graph.getNode(guestMark)?.name === host.graph.getNode(guestMark)?.name)
    await settle()
    return store
  }

  return { host, guest, made, page, refused, settle, sound, newcomer }
}
