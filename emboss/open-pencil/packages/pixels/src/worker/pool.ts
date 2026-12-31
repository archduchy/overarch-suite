import type { JobKind, Jobs, Port, Reply, Request, SentTile } from './protocol'

/** The longest the page may be busy with handing tiles over before it gets to breathe. */
export const SLICE_MS = 4

const nextTask = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })

/** Watches how long the page has been busy and lets it breathe in time. */
export class Pace {
  private start = performance.now()

  /** To call when the page has just had time for other things. */
  begin(): void {
    this.start = performance.now()
  }

  /** A break, if the page has been busy for `SLICE_MS`. */
  async rest(): Promise<void> {
    if (performance.now() - this.start < SLICE_MS) return
    await nextTask()
    this.begin()
  }
}

interface Waiting {
  port: Port
  resolve(result: Jobs[JobKind]['result']): void
  reject(error: Error): void
}

/** A job that has been opened in a worker and is still being fed. */
export class OpenJob<K extends JobKind> {
  constructor(
    private readonly pool: WorkerPool,
    readonly port: Port,
    readonly id: number,
    private readonly result: Promise<Jobs[K]['result']>
  ) {}

  /** Tiles are copied here, never taken away: the page and undo still need them. */
  tile(tile: SentTile): void {
    this.pool.post(this.port, { id: this.id, do: 'tiles', tiles: [tile] })
  }

  data(data: Float64Array<ArrayBuffer>): void {
    this.pool.post(this.port, { id: this.id, do: 'data', data })
  }

  run(): Promise<Jobs[K]['result']> {
    this.pool.post(this.port, { id: this.id, do: 'run' })
    return this.result
  }

  drop(): void {
    this.pool.drop(this.port, this.id)
  }
}

/** Sends tiles in slices, so the page never stands still for longer than `SLICE_MS` at a time. */
export async function sendInSlices(tiles: Iterable<() => void>): Promise<void> {
  let start = performance.now()
  for (const send of tiles) {
    send()
    if (performance.now() - start < SLICE_MS) continue
    await nextTask()
    start = performance.now()
  }
}

/** A worker that is started for one piece of work and ended with it. */
export interface OwnWorker {
  port: Port
  end(): void
}

export interface PoolOptions {
  /** Starts one more worker. `failed` is to be called when it crashes. */
  own?: (failed: (reason: Error) => void) => OwnWorker
  /** Called whenever the last open job is done. */
  onIdle?: () => void
}

/** Several workers that share out jobs. Making and ending the workers is up to the caller. */
export class WorkerPool {
  private readonly waiting = new Map<number, Waiting>()
  private readonly load: Map<Port, number>
  private next = 1
  private closed: Error | null = null

  constructor(
    readonly ports: readonly Port[],
    private readonly options: PoolOptions = {}
  ) {
    this.load = new Map(ports.map((port) => [port, 0]))
    for (const port of ports) {
      port.addEventListener('message', (event: MessageEvent<Reply>) => this.answer(event.data))
    }
  }

  /** Opens a job in one worker, or in the one with the least to do. */
  open<K extends JobKind>(kind: K, open: Jobs[K]['open'], port = this.idlest()): OpenJob<K> {
    if (this.closed) throw this.closed
    const id = this.next++
    const result = new Promise<Jobs[JobKind]['result']>((resolve, reject) => {
      this.waiting.set(id, { port, resolve, reject })
    })
    // Whoever runs the job hears of a failure; before that nobody has to listen.
    result.catch(() => undefined)
    this.load.set(port, (this.load.get(port) ?? 0) + 1)
    port.postMessage({ id, do: 'open', kind, open }, [])
    return new OpenJob<K>(this, port, id, result)
  }

  post(port: Port, request: Request): void {
    if (!this.closed) port.postMessage(request, [])
  }

  drop(port: Port, id: number): void {
    this.post(port, { id, do: 'drop' })
    this.settle(id)?.reject(new DOMException('The job was dropped', 'AbortError'))
  }

  /** How many jobs have been opened and not answered yet. */
  get openJobs(): number {
    return this.waiting.size
  }

  get ended(): boolean {
    return this.closed !== null
  }

  /** The ports with the least to do, at most `count` of them. */
  idlestPorts(count: number): Port[] {
    const load = (port: Port) => this.load.get(port) ?? 0
    return [...this.ports].sort((a, b) => load(a) - load(b)).slice(0, count)
  }

  /** A pool with a fresh worker of its own, for work that must be stopped at once; or null. */
  alone(): { pool: WorkerPool; end: () => void } | null {
    if (this.closed) throw this.closed
    let fail = (_reason: Error): void => undefined
    const worker = this.options.own?.((reason) => fail(reason))
    if (!worker) return null
    const pool = new WorkerPool([worker.port])
    fail = (reason) => pool.close(reason)
    let running = true
    const end = () => {
      if (!running) return
      running = false
      worker.end()
      pool.close(new DOMException('The worker was ended', 'AbortError'))
    }
    return { pool, end }
  }

  /** To call when a worker has crashed or is ended: every open job fails with this reason. */
  close(reason: Error): void {
    this.closed = reason
    for (const id of this.waiting.keys()) this.settle(id)?.reject(reason)
  }

  private idlest(): Port {
    let best: Port | undefined
    for (const port of this.ports) {
      if (!best || (this.load.get(port) ?? 0) < (this.load.get(best) ?? 0)) best = port
    }
    if (!best) throw new Error('There is no worker')
    return best
  }

  private settle(id: number): Waiting | undefined {
    const waiting = this.waiting.get(id)
    if (!waiting) return undefined
    this.waiting.delete(id)
    this.load.set(waiting.port, (this.load.get(waiting.port) ?? 1) - 1)
    if (this.waiting.size === 0) this.options.onIdle?.()
    return waiting
  }

  private answer(reply: Reply): void {
    const waiting = this.settle(reply.id)
    if (!waiting) return
    if ('error' in reply) waiting.reject(new Error(reply.error))
    else waiting.resolve(reply.result)
  }
}
