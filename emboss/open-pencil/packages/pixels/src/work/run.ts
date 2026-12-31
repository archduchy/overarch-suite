import type { Mask, MaskTile } from '../mask/mask'
import type { Tile, TileGrid } from '../tiles'
import { Pace, type WorkerPool } from '../worker/pool'
import type { InputInfo, JobKind, Jobs, Port } from '../worker/protocol'
import type { Near, Size, TileResult, WorkInputs, WorkKind, WorkOptions } from './kind'
import { ResultReader, packResult } from './results'
import { shelfOf, type Delivery, type WantedTile } from './shelf'

type Take = (key: number, result: TileResult) => void

interface Input extends InputInfo {
  tiles: ReadonlyMap<number, Tile | MaskTile>
}

/** Pieces of work are numbered over all pools, so a worker never mixes two up. */
let lastWork = 0

function nextWork(): number {
  lastWork += 1
  return lastWork
}

/** Each tile once, those of `first` before the others. */
function inOrder(keys: Iterable<number>, first: readonly number[]): number[] {
  const all = new Set(keys)
  const front = new Set(first.filter((key) => all.has(key)))
  return [...front, ...[...all].filter((key) => !front.has(key))]
}

/** The inputs as they are now; painting may go on meanwhile. */
function copyInputs({ pictures, masks }: WorkInputs): WorkInputs {
  const copy = Object.entries(pictures).map(([name, grid]): [string, TileGrid] => [
    name,
    grid.clone()
  ])
  return { pictures: Object.fromEntries(copy), masks: { ...masks } }
}

/** One call of `workTiles`: what is left to do, and what came back. */
class Work<S> {
  private readonly id = nextWork()
  private readonly inputs: Input[]
  private readonly reader = new ResultReader()
  private readonly pace = new Pace()
  private readonly queue: number[]
  private next = 0
  private done = 0
  private stopped = false

  constructor(
    private readonly kind: WorkKind<S>,
    private readonly settings: S,
    private readonly given: WorkInputs,
    keys: Iterable<number>,
    private readonly take: Take,
    private readonly options: WorkOptions
  ) {
    this.queue = inOrder(keys, options.first ?? [])
    const input = (name: string, is: InputInfo['is'], from: TileGrid | Mask): Input => {
      const { width, height, tiles } = from
      const near = this.queue.length > 0 ? kind.needs(settings, name, this.queue[0], from) : []
      return { name, is, width, height, tiles, whole: near === 'all' }
    }
    this.inputs = [
      ...Object.entries(given.pictures).map(([name, grid]) => input(name, 'picture', grid)),
      ...Object.entries(given.masks).map(([name, mask]) => input(name, 'mask', mask))
    ]
  }

  get size(): number {
    return this.queue.length
  }

  /** Whether an input has to be there with all its tiles, which is too much for many workers. */
  get whole(): boolean {
    return this.inputs.some((input) => input.whole || this.toOpen(input) === 'all')
  }

  /** Does everything right here, with a break whenever the page had to wait long enough. */
  async here(): Promise<void> {
    const tileOf = this.kind.open(this.settings, this.given)
    this.pace.begin()
    for (let key = this.pick(); key !== undefined; key = this.pick()) {
      this.finish(key, this.reader.read(packResult(tileOf(key))))
      await this.pace.rest()
    }
    this.options.signal?.throwIfAborted()
  }

  /** Lets some workers share out the tiles. Settles once all of them are quiet. */
  async share(pool: WorkerPool, ports: readonly Port[]): Promise<void> {
    const lanes = await Promise.allSettled(ports.map((port) => this.lane(pool, port)))
    this.options.signal?.throwIfAborted()
    for (const lane of lanes) if (lane.status === 'rejected') throw lane.reason
  }

  private toOpen({ name, width, height }: Input): Near {
    return this.kind.needsToOpen?.(this.settings, name, { width, height }) ?? []
  }

  private get over(): boolean {
    return this.stopped || this.options.signal?.aborted === true
  }

  private pick(): number | undefined {
    return this.over || this.next >= this.queue.length ? undefined : this.queue[this.next++]
  }

  private finish(key: number, result: TileResult): void {
    if (this.over) return
    this.take(key, result)
    this.done++
    this.options.onProgress?.(this.done, this.size)
  }

  /** The tiles there are of those an input is needed with. */
  private collect(nearOf: (input: Input) => Near): WantedTile[] {
    return this.inputs.flatMap((input, index) => {
      const near = nearOf(input)
      const out: WantedTile[] = []
      for (const key of near === 'all' ? input.tiles.keys() : new Set(near)) {
        const tile = input.tiles.get(key)
        if (tile) out.push([index, key, tile])
      }
      return out
    })
  }

  private async lane(pool: WorkerPool, port: Port): Promise<void> {
    const work = this.id
    try {
      const { type, settings } = { type: this.kind.type, settings: this.settings }
      const inputs = this.inputs.map(({ name, is, width, height, whole }) => {
        return { name, is, width, height, whole }
      })
      const ready = this.collect((input) => (input.whole ? 'all' : this.toOpen(input)))
      const opened = await this.job(pool, port, 'work-open', ready, (rest) => {
        return { work, type, settings, inputs, ...rest }
      })
      if (opened === undefined) return
      for (let key = this.pick(); key !== undefined; key = this.pick()) {
        const at = key
        const near = this.collect(({ name, width, height, whole }) =>
          whole ? [] : this.kind.needs(this.settings, name, at, { width, height })
        )
        const result = await this.job(pool, port, 'work-tile', near, (rest) => {
          return { work, key: at, ...rest }
        })
        if (result) this.finish(at, this.reader.read(result))
      }
    } catch (error) {
      this.stopped = true
      throw error
    } finally {
      if (!pool.ended) await pool.open('work-close', { work }, port).run()
    }
  }

  /** Sends a job with its tiles and waits for the answer; none when it was stopped before. */
  private async job<K extends JobKind>(
    pool: WorkerPool,
    port: Port,
    kind: K,
    wanted: readonly WantedTile[],
    open: (rest: Omit<Delivery, 'tiles'>) => Jobs[K]['open']
  ): Promise<Jobs[K]['result'] | undefined> {
    const shelf = shelfOf(port)
    const { near, forget, tiles } = shelf.deliver(wanted)
    const job = pool.open(kind, open({ near, forget }), port)
    try {
      for (const tile of tiles) {
        job.tile(tile)
        shelf.sent(tile)
        await this.pace.rest()
        if (!this.over) continue
        job.drop()
        return undefined
      }
      const result = await job.run()
      this.pace.begin()
      return result
    } catch (error) {
      shelf.distrust()
      throw error
    }
  }
}

/** Runs work in a worker of its own, which is ended to stop it at once. */
async function alone<S>(work: Work<S>, pool: WorkerPool, signal?: AbortSignal): Promise<boolean> {
  const own = pool.alone()
  if (!own) return false
  signal?.addEventListener('abort', own.end, { once: true })
  try {
    await work.share(own.pool, own.pool.ports)
  } finally {
    signal?.removeEventListener('abort', own.end)
    own.end()
  }
  return true
}

/**
 * Does a piece of work for some tiles, in the workers of a pool or, without one, on the page in
 * slices. The bytes are the same. `take` gets every tile's answer once, in any order, and none
 * after the signal; the promise then fails with the signal's reason as soon as every worker is
 * quiet. The inputs may be painted on meanwhile: they are used as they were at the start.
 */
export async function workTiles<S>(
  pool: WorkerPool | null,
  kind: WorkKind<S>,
  settings: S,
  inputs: WorkInputs,
  keys: Iterable<number>,
  take: Take,
  options: WorkOptions = {}
): Promise<void> {
  const { signal } = options
  signal?.throwIfAborted()
  const work = new Work(kind, kind.check(settings), copyInputs(inputs), keys, take, options)
  if (work.size === 0) return
  if (!pool) {
    await work.here()
    return
  }
  if (!work.whole) {
    await work.share(pool, pool.idlestPorts(work.size))
    return
  }
  if (!(await alone(work, pool, signal))) await work.share(pool, pool.idlestPorts(1))
}

/**
 * The tiles of an answer to make again when tiles of an input changed: `keys` are all the tiles
 * the answer can have, `size` is that of the input.
 */
export function tilesToRedo<S>(
  kind: WorkKind<S>,
  settings: S,
  input: string,
  changed: Iterable<number>,
  keys: Iterable<number>,
  size: Size
): number[] {
  const touched = new Set(changed)
  if (touched.size === 0) return []
  const hit = (near: Near | undefined) => {
    return near !== undefined && (near === 'all' || near.some((key) => touched.has(key)))
  }
  if (hit(kind.needsToOpen?.(settings, input, size))) return [...keys]
  return [...keys].filter((key) => hit(kind.needs(settings, input, key, size)))
}
