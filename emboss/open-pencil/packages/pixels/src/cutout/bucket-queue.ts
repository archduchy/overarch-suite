/**
 * A queue for shortest paths with small whole costs: one bucket per cost, in a ring (Dial, 1969).
 * Entries taken out never cost less than the one before. The same pushes always give the same
 * order.
 */
export class BucketQueue {
  /** What the entry taken out last costs. */
  cost = 0
  private readonly heads: Int32Array
  private nodes = new Int32Array(1024)
  private next = new Int32Array(1024)
  private used = 0
  private free = -1
  private size = 0

  /** `longest` is the most one entry may cost beyond the one taken out last. */
  constructor(private readonly longest: number) {
    this.heads = new Int32Array(longest + 1).fill(-1)
  }

  push(node: number, cost: number): void {
    let at = this.free
    if (at >= 0) this.free = this.next[at]
    else {
      at = this.used++
      if (at === this.nodes.length) this.grow()
    }
    const bucket = cost % (this.longest + 1)
    this.nodes[at] = node
    this.next[at] = this.heads[bucket]
    this.heads[bucket] = at
    this.size++
  }

  /** The cheapest entry, or -1 when there is none. */
  pop(): number {
    if (this.size === 0) return -1
    let bucket = this.cost % (this.longest + 1)
    while (this.heads[bucket] < 0) {
      this.cost++
      bucket = bucket === this.longest ? 0 : bucket + 1
    }
    const at = this.heads[bucket]
    this.heads[bucket] = this.next[at]
    this.next[at] = this.free
    this.free = at
    this.size--
    return this.nodes[at]
  }

  private grow(): void {
    const nodes = new Int32Array(this.nodes.length * 2)
    nodes.set(this.nodes)
    this.nodes = nodes
    const next = new Int32Array(this.next.length * 2)
    next.set(this.next)
    this.next = next
  }
}
