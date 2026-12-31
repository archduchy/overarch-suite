/** No way leads here. */
export const UNREACHED = 65535

const UNKNOWN = 0
const JOINS = 1
const STAYS_OUT = 2
/** So many pixels are visited before a pause is offered: well under a millisecond. */
const PIXELS_PER_STEP = 2048

/** Where a selection may run, and what stops it. */
export interface RunRules {
  /** Colours it may run over, as `visibleColors` gives them. */
  colors: readonly number[]
  /** How far from one of them a colour may be, and the most colour change on the whole way. */
  tolerance: number
  /** A change from pixel to pixel that costs nothing, such as grain. */
  usual: number
}

/** The largest difference of any of the four values of two pixels. Written out, as it runs most. */
function gapOf(a: number, b: number): number {
  if (a === b) return 0
  let most = (a & 255) - (b & 255)
  if (most < 0) most = -most
  let gap = ((a >>> 8) & 255) - ((b >>> 8) & 255)
  if (gap < 0) gap = -gap
  if (gap > most) most = gap
  gap = ((a >>> 16) & 255) - ((b >>> 16) & 255)
  if (gap < 0) gap = -gap
  if (gap > most) most = gap
  gap = (a >>> 24) - (b >>> 24)
  if (gap < 0) gap = -gap
  return gap > most ? gap : most
}

/**
 * Runs from pixel to pixel over a window and finds, for each one, the least colour change on any
 * way there (shortest paths after Dijkstra, with one list per cost after Dial, 1969). The answer
 * doesn't depend on the order in which pixels are visited.
 */
export class RunOver {
  /** The least change to each pixel of the window, `UNREACHED` where none is small enough. */
  least = new Uint16Array(0)
  /** What is known about each pixel, with a rim of one pixel that always stays out. */
  private state = new Uint8Array(0)
  private nodes = new Int32Array(4096)
  private next = new Int32Array(4096)
  private readonly heads = new Int32Array(256)
  private used = 0

  private prepare(
    cols: number,
    rows: number,
    { x, y, far }: { x: number; y: number; far: number }
  ): void {
    const wide = cols + 2
    if (this.least.length === cols * rows) this.least.fill(UNREACHED)
    else this.least = new Uint16Array(cols * rows).fill(UNREACHED)
    if (this.state.length !== wide * (rows + 2)) this.state = new Uint8Array(wide * (rows + 2))
    const { state } = this
    state.fill(STAYS_OUT)
    this.heads.fill(-1)
    this.used = 0
    const near = (col: number, dy: number) => (col + 0.5 - x) ** 2 + dy * dy <= far * far
    for (let row = 0; row < rows; row++) {
      const dy = row + 0.5 - y
      const half = Math.sqrt(Math.max(0, far * far - dy * dy))
      let from = Math.max(0, Math.floor(x - half - 0.5) - 1)
      let to = Math.min(cols - 1, Math.ceil(x + half - 0.5) + 1)
      while (from <= to && !near(from, dy)) from++
      while (from <= to && !near(to, dy)) to--
      const at = (row + 1) * wide + 1
      if (from <= to) state.fill(UNKNOWN, at + from, at + to + 1)
    }
  }

  /**
   * `pixels` is a window `cols` wide. Only pixels whose middle is at most `far` away from x, y,
   * counted in the window, are entered. `starts` are places in it. Between its steps the work may
   * rest; the answer is in `least` after the last one.
   */
  *run(
    pixels: Int32Array,
    cols: number,
    round: { x: number; y: number; far: number },
    starts: readonly number[],
    rules: RunRules
  ): Generator<void> {
    const rows = pixels.length / cols
    this.prepare(cols, rows, round)
    const { least, state, heads } = this
    const wide = cols + 2
    for (const place of starts) {
      const at = place + wide + 1 + 2 * Math.floor(place / cols)
      if (!this.joins(at, pixels[place], rules)) continue
      least[place] = 0
      this.push(place, 0)
    }
    yield
    const { tolerance, usual } = rules
    let visited = 0
    for (let cost = 0; cost <= tolerance; cost++) {
      while (heads[cost] >= 0) {
        const entry = heads[cost]
        const place = this.nodes[entry]
        heads[cost] = this.next[entry]
        if (least[place] !== cost) continue
        if (++visited % PIXELS_PER_STEP === 0) yield
        const color = pixels[place]
        const at = place + wide + 1 + 2 * Math.floor(place / cols)
        for (let side = 0; side < 4; side++) {
          const to = side < 2 ? place + 2 * side - 1 : place + (2 * side - 5) * cols
          const toState = side < 2 ? at + 2 * side - 1 : at + (2 * side - 5) * wide
          if (state[toState] === STAYS_OUT || least[to] <= cost) continue
          const change = gapOf(color, pixels[to]) - usual
          const whole = change > 0 ? cost + change : cost
          if (whole > tolerance || whole >= least[to]) continue
          if (state[toState] === UNKNOWN && !this.joins(toState, pixels[to], rules)) continue
          least[to] = whole
          this.push(to, whole)
        }
      }
    }
  }

  /** Whether the selection may take in a pixel. The answer is kept. */
  private joins(at: number, color: number, { colors, tolerance }: RunRules): boolean {
    if (this.state[at] !== UNKNOWN) return this.state[at] === JOINS
    for (const common of colors) {
      if (gapOf(color, common) > tolerance) continue
      this.state[at] = JOINS
      return true
    }
    this.state[at] = STAYS_OUT
    return false
  }

  private push(place: number, cost: number): void {
    const entry = this.used++
    if (entry === this.nodes.length) {
      const nodes = new Int32Array(entry * 2)
      nodes.set(this.nodes)
      this.nodes = nodes
      const next = new Int32Array(entry * 2)
      next.set(this.next)
      this.next = next
    }
    this.nodes[entry] = place
    this.next[entry] = this.heads[cost]
    this.heads[cost] = entry
  }
}
