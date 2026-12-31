import {
  createBoardGuest,
  createBoardHost,
  parseInviteLink,
  type BoardConnection,
  type BoardGuest,
  type BoardGuestOptions,
  type BoardHost,
  type BoardHostEvent,
  type BoardHostOptions,
  type FileValues,
  type GuestState,
  type HostingTiming,
  type ReloadReason
} from '#collab/hosting/index'
import type { EditLimits } from '#collab/limits'
import { openCollabRoom, type CollabRoom, type RoomEditor } from '#collab/room/session'
import { omitBy } from 'es-toolkit'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

/** The waits of a hosted room, shortened for tests. */
export const QUICK: HostingTiming = {
  knockMs: 10,
  knockMaxMs: 40,
  unreachableMs: 60,
  hostSilentMs: 60,
  connectMs: 2000,
  silentMs: 2000,
  offlineMs: 60,
  doorMs: 5000,
  awayMs: 5000
}

/** A value of a kept field that `TEST_FILE` cannot hold. */
export const UNKNOWN_VALUE = 'NOT_IN_FILES'
/** Stands in for the app's `.fig` files, which this package knows nothing of. */
export const TEST_FILE: FileValues = {
  storableSource(source) {
    const { fig } = source
    const rawNodeFields = omitBy(fig.rawNodeFields, (value) => value === UNKNOWN_VALUE)
    const fine = Object.keys(rawNodeFields).length === Object.keys(fig.rawNodeFields).length
    return fine ? source : { ...source, fig: { ...fig, rawNodeFields } }
  },
  isStorableExpression: ({ dataType }) => dataType === 'EXPRESSION'
}

export const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Waits until `check` holds, and says what it waited for when it never does. */
export async function until(check: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`Never came: ${what}`)
    await pause(2)
  }
}
/** Time for whatever might still arrive to do so. */
export const settle = () => pause(40)

type TestEditor = RoomEditor & {
  name: string
  readOnly: boolean
  /** Ends a step, as one of the app's own edits does; variables reach the room with it. */
  endStep: () => void
}

/** An editor of its own graph whose edits reach the room, with nothing on screen. */
export function testEditor(graph = new SceneGraph(), name = 'Untitled'): TestEditor {
  // The graph's emitter carries the events of its layers; the editor's others never come here.
  const listen = graph.emitter.on.bind(graph.emitter) as RoomEditor['onEditorEvent']
  const emit = graph.emitter.emit.bind(graph.emitter) as (event: 'history:changed') => void
  const editor: TestEditor = {
    graph,
    name,
    readOnly: false,
    isReadOnly: () => editor.readOnly,
    endStep: () => emit('history:changed'),
    onEditorEvent: listen,
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    layOutPeerChanges: () => undefined,
    syncPeerComponents: () => undefined,
    refreshDocumentSettings: () => undefined,
    adoptChanges: (apply) => apply(),
    get currentPageId() {
      return graph.getPages()[0]?.id ?? graph.rootId
    },
    switchPage: async () => undefined,
    get documentName() {
      return editor.name
    },
    setDocumentName(next) {
      editor.name = next
    },
    onDocumentRenamed: () => () => undefined
  }
  return editor
}

export function firstPage(graph: SceneGraph): string {
  const page = graph.getPages().at(0)
  if (!page) throw new Error('Expected a page')
  return page.id
}

export const layer = (editor: RoomEditor, name: string): SceneNode | undefined =>
  Array.from(editor.graph.getAllNodes()).find((node) => node.name === name)

/** Someone with the board open. */
export interface Seated {
  readonly editor: TestEditor
  readonly room: () => CollabRoom
  readonly has: (name: string) => boolean
  readonly draw: (name: string, changes?: Partial<SceneNode>) => SceneNode
  /** Opens the board anew on the same editor. */
  readonly reopen: (holdsDocument?: boolean) => void
}

export interface TestHost extends Seated {
  readonly host: BoardHost
  readonly events: BoardHostEvent[]
  readonly link: () => string
  /** The person called `name`, on the board or away. */
  readonly person: (name: string) => ReturnType<BoardHost['state']>['people'][number]
}

export interface TestGuest extends Seated {
  readonly guest: BoardGuest
  readonly phases: string[]
  readonly reloads: ReloadReason[]
  readonly state: () => GuestState
}

const phaseName = (state: GuestState) => {
  if (state.phase === 'on-board') return state.connection satisfies BoardConnection
  return state.phase === 'over' ? state.reason : state.phase
}

/** A service and a network in memory, with a board hosted over them and people joining it. */
export function createBoards(shortened: Partial<HostingTiming> = {}) {
  const timing = { ...QUICK, ...shortened }
  const service = createMemoryIntroducer()
  const network = createMemoryPeerLinks()
  const undo: (() => unknown)[] = []

  function seated(
    editor: TestEditor,
    side: BoardHost | BoardGuest,
    limits?: EditLimits
  ): Seated & { open: () => void } {
    let room: CollabRoom | null = null
    const current = () => {
      if (!room) throw new Error('The board is not open')
      return room
    }
    function reopen(holdsDocument = false) {
      room?.dispose()
      room = openCollabRoom({
        roomId: side.roomId,
        editor,
        joinRoom: side.joinRoom,
        holdsDocument,
        limits
      })
    }
    undo.push(() => room?.dispose())
    return {
      editor,
      room: current,
      has: (name) => layer(editor, name) !== undefined,
      draw: (name, changes) =>
        editor.graph.createNode('RECTANGLE', firstPage(editor.graph), { name, ...changes }),
      open: () => reopen(),
      reopen
    }
  }

  const made = {
    service,
    network,
    timing,
    host: async (
      options: Partial<BoardHostOptions> = {},
      graph?: SceneGraph
    ): Promise<TestHost> => {
      const events: BoardHostEvent[] = []
      const host = await createBoardHost({
        introducer: service.connect(),
        links: network.device(),
        name: 'Ann',
        file: TEST_FILE,
        timing,
        report: () => undefined,
        ...options
      })
      undo.push(() => host.stop())
      host.onEvent((event) => events.push(event))
      const { open, ...seat } = seated(testEditor(graph, 'Launch'), host)
      open()
      seat.room().shareDocument()
      return {
        ...seat,
        host,
        events,
        link: () => host.state().link,
        person(name) {
          const person = host.state().people.find((one) => one.name === name)
          if (!person) throw new Error(`${name} is not on the board`)
          return person
        }
      }
    },
    /** Someone asking to join; `open` opens the board once they are on it. */
    ask: (
      link: string,
      name: string,
      options: Partial<BoardGuestOptions> = {},
      limits?: EditLimits
    ): TestGuest => {
      const found = parseInviteLink(link)
      if (found.kind !== 'invite') throw new Error('Not a link')
      const guest = createBoardGuest({
        invite: found.invite,
        introducer: service.connect(),
        links: network.device(),
        name,
        timing,
        ...options
      })
      undo.push(() => guest.leave())
      const phases: string[] = []
      const reloads: ReloadReason[] = []
      guest.onChange(() => {
        const phase = phaseName(guest.state())
        if (phases.at(-1) !== phase) phases.push(phase)
      })
      const { open: _open, ...seat } = seated(testEditor(), guest, limits)
      guest.onReload((reason) => reloads.push(reason))
      return { ...seat, guest, phases, reloads, state: () => guest.state() }
    },
    /** Someone let in with the board open and its document arrived. */
    join: async (
      board: TestHost,
      name: string,
      options: Partial<BoardGuestOptions> = {},
      limits?: EditLimits
    ) => {
      const guest = made.ask(board.link(), name, options, limits)
      if (board.host.state().door) {
        await until(
          () => board.host.state().waiting.some((one) => one.name === name),
          `${name} at the door`
        )
        const waiting = board.host.state().waiting.find((one) => one.name === name)
        if (waiting) board.host.admit(waiting.id)
      }
      await until(() => guest.state().phase === 'on-board', `${name} on the board`)
      guest.reopen()
      await until(() => guest.room().hasDocument(), `the document at ${name}`)
      return guest
    },
    close: async () => {
      for (const step of undo.splice(0).reverse()) await step()
    }
  }
  return made
}
export type Boards = ReturnType<typeof createBoards>
