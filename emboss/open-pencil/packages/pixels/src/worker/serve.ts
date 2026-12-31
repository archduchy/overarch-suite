import { errorMessage } from '@open-pencil/std/errors'

import { tileId } from '../journal/format'
import type { JournalLog } from '../journal/log'
import { FULL_MASK_TILE, type MaskTile } from '../mask/mask'
import { decodePNG } from '../png/decode'
import { encodeBand } from '../png/encode'
import { StrokePart } from '../stroke/part'
import { TILE, type Tile } from '../tiles'
import { WorkDesk } from '../work/desk'
import {
  sendPicture,
  type ChangedTile,
  type JobKind,
  type Jobs,
  type Port,
  type Reply,
  type Request,
  type SentTile
} from './protocol'

/** A job that is being fed. */
interface Task {
  tiles?(tiles: SentTile[]): void
  data?(data: Float64Array): void
  run(): Jobs[JobKind]['result'] | Promise<Jobs[JobKind]['result']>
}

export interface ServeOptions {
  /** Opens the journal's file the first time a journal job arrives. Only one worker has it. */
  openJournal?: () => Promise<JournalLog>
}

const asTile = (bytes: SentTile['bytes']): Tile | undefined =>
  bytes instanceof Uint8ClampedArray ? bytes : undefined
const asMaskTile = (bytes: SentTile['bytes']): MaskTile | null =>
  bytes instanceof Uint8ClampedArray || bytes === null ? FULL_MASK_TILE : bytes

function bandTask({ width, rows }: Jobs['band']['open']): Task {
  const tiles = Array.from<Tile | undefined>({ length: Math.ceil(width / TILE) })
  return {
    tiles: (sent) => {
      for (const { key, bytes } of sent) tiles[key] = asTile(bytes)
    },
    run: () => encodeBand(tiles, width, rows)
  }
}

function strokeTask(open: Jobs['stroke']['open']): Task {
  const part = new StrokePart(open.width, open.height, open.brush, open.share)
  const pixels = new Map<number, Tile | undefined>()
  const selection = new Map<number, MaskTile | null>()
  return {
    tiles: (sent) => {
      for (const { set, key, bytes } of sent) {
        if (set === 'pixels') pixels.set(key, asTile(bytes))
        else selection.set(key, asMaskTile(bytes))
      }
    },
    data: (dabs) => part.stamp(dabs),
    run: () => {
      const out: ChangedTile[] = []
      for (const key of part.keys()) {
        const picked = selection.get(key) ?? null
        if (open.selected && !picked) continue
        const tile = part.paint(key, pixels.get(key), picked)
        if (tile !== null) out.push([key, tile])
      }
      return out
    }
  }
}

/** The jobs of the one worker that has the journal. They are done strictly in turn. */
class JournalDesk {
  private log: Promise<JournalLog> | null = null
  private last: Promise<unknown> = Promise.resolve()
  /** The names of the tiles the page has sent, by the page's own numbers. */
  private readonly ids = new Map<number, string>()

  constructor(private readonly open: (() => Promise<JournalLog>) | undefined) {}

  state({ name, width, height, tiles }: Jobs['journal-state']['open']): Task {
    const sent = new Map<number, Tile>()
    return {
      tiles: (list) => {
        for (const { key, bytes } of list) {
          const tile = asTile(bytes)
          if (tile) sent.set(key, tile)
        }
      },
      run: () =>
        this.inTurn(async (log) => {
          for (const [number, tile] of sent) this.ids.set(number, await tileId(tile))
          const named = tiles.map(([key, number]): [number, string] => {
            const id = this.ids.get(number)
            if (id === undefined) throw new RangeError('The page did not send a tile')
            return [key, id]
          })
          await log.addState({ name, width, height, tiles: new Map(named) }, sent.values())
          return null
        })
    }
  }

  note({ note }: Jobs['journal-note']['open']): Task {
    return {
      run: () =>
        this.inTurn((log) => {
          log.addNote(note)
          return null
        })
    }
  }

  entries(): Task {
    return {
      run: () => this.inTurn(({ found }) => ({ entries: found.entries, damaged: found.damaged }))
    }
  }

  read({ name }: Jobs['journal-read']['open']): Task {
    return {
      run: () =>
        this.inTurn((log) => {
          const grid = log.readState(name)
          return grid && sendPicture(grid)
        })
    }
  }

  private inTurn<T>(work: (log: JournalLog) => T | Promise<T>): Promise<T> {
    const next = this.last.then(async () => {
      if (!this.open) throw new Error('This worker has no journal')
      this.log ??= this.open()
      return work(await this.log)
    })
    this.last = next.catch(() => undefined)
    return next
  }
}

function openTask(request: Request & { do: 'open' }, desk: JournalDesk, works: WorkDesk): Task {
  switch (request.kind) {
    case 'journal-read':
      return desk.read(request.open)
    case 'band':
      return bandTask(request.open)
    case 'stroke':
      return strokeTask(request.open)
    case 'decode': {
      const { file, limits } = request.open
      return { run: async () => sendPicture(await decodePNG(file, limits)) }
    }
    case 'journal-state':
      return desk.state(request.open)
    case 'journal-note':
      return desk.note(request.open)
    case 'work-open':
      return works.open(request.open)
    case 'work-tile':
      return works.tile(request.open)
    case 'work-close':
      return works.close(request.open)
    default:
      return desk.entries()
  }
}

/** The buffers of an answer, which are handed over instead of copied. */
function buffersOf(result: Jobs[JobKind]['result']): Transferable[] {
  const buffers = new Set<ArrayBuffer>()
  const add = (tiles: ChangedTile[]) => {
    for (const [, tile] of tiles) if (tile) buffers.add(tile.buffer)
  }
  if (result === null) return []
  if (Array.isArray(result)) add(result)
  else if ('tile' in result || 'mask' in result) {
    if (result.tile instanceof Uint8ClampedArray) buffers.add(result.tile.buffer)
    if (result.mask instanceof Uint8Array) buffers.add(result.mask.buffer)
  } else if ('tiles' in result) add(result.tiles)
  else if ('chunk' in result) buffers.add(result.chunk.buffer)
  return [...buffers]
}

/** Answers jobs that come in on a port. This is all a worker's own file has to call. */
export function serve(port: Port, options: ServeOptions = {}): void {
  const tasks = new Map<number, Task>()
  const failed = new Map<number, string>()
  const desk = new JournalDesk(options.openJournal)
  const works = new WorkDesk()
  const reply = (message: Reply, buffers: Transferable[] = []) => port.postMessage(message, buffers)

  const run = async (id: number) => {
    const task = tasks.get(id)
    tasks.delete(id)
    const early = failed.get(id)
    failed.delete(id)
    try {
      if (early !== undefined || !task) throw new Error(early ?? 'No such job')
      const result = await task.run()
      reply({ id, result }, buffersOf(result))
    } catch (error) {
      reply({ id, error: errorMessage(error) })
    }
  }

  port.addEventListener('message', (event: MessageEvent<Request>) => {
    const request = event.data
    const { id } = request
    if (request.do === 'run') {
      void run(id)
      return
    }
    try {
      if (request.do === 'open') tasks.set(id, openTask(request, desk, works))
      else if (request.do === 'tiles') tasks.get(id)?.tiles?.(request.tiles)
      else if (request.do === 'data') tasks.get(id)?.data?.(request.data)
      else {
        tasks.delete(id)
        failed.delete(id)
      }
    } catch (error) {
      // The page learns of it when it asks for the result.
      tasks.delete(id)
      failed.set(id, errorMessage(error))
    }
  })
}
