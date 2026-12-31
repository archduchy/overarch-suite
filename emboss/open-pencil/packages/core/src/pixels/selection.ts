import type { Mask } from '@open-pencil/pixels'
import { randomHex } from '@open-pencil/std/random'

/** The selections of one session, by the names undo steps keep. */
export class PictureSelection {
  private readonly masks = new Map<string, Mask>()
  private id: string | null = null

  constructor(
    private readonly nodeId: string,
    private readonly onChanged: () => void
  ) {}

  get mask(): Mask | null {
    return (this.id && this.masks.get(this.id)) || null
  }

  /** Selects `mask` and gives the change that undo keeps. */
  change(mask: Mask | null) {
    const before = this.id
    const after = mask && randomHex(8)
    if (mask && after) this.masks.set(after, mask)
    this.select(after)
    return { kind: 'picture-selection' as const, nodeId: this.nodeId, before, after }
  }

  select(id: string | null): void {
    if (id === this.id) return
    this.id = id
    this.onChanged()
  }

  /** Selects `mask` without a step of its own, as for a session that goes on with it. */
  start(mask: Mask): void {
    this.id = randomHex(8)
    this.masks.set(this.id, mask)
  }

  clear(): void {
    this.id = null
    this.masks.clear()
  }
}
