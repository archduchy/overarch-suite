import { isPlainObject } from 'es-toolkit/predicate'

import { appendAll } from '@open-pencil/std/arrays'

/** How often a layer is written to find the values at fault; what is left unchecked is left out. */
const MAX_TRIES = 600

export type FieldValues = Readonly<Record<string, unknown>>
type Entry = readonly [key: string, value: unknown]
type Take = (entries: readonly Entry[]) => Promise<boolean>

const partsOf = (value: unknown): Entry[] =>
  Array.isArray(value) || isPlainObject(value) ? Object.entries(value as object) : []

/** Finds the most of a layer's values that can be written, by writing with some of them at a time. */
export class ValueSearch {
  private tries = 0
  /** The values left out, by their paths. */
  readonly leftOut: string[] = []

  constructor(private readonly writes: (fields: FieldValues) => boolean | Promise<boolean>) {}

  /** The most of `entries` that can be written, those that cannot cut down to what can. */
  async fields(entries: readonly Entry[]): Promise<FieldValues> {
    const kept: Record<string, unknown> = {}
    await this.grow(entries, '', async (more) => {
      if (this.tries >= MAX_TRIES) return false
      this.tries++
      if (!(await this.writes({ ...kept, ...Object.fromEntries(more) }))) return false
      for (const [key, value] of more) kept[key] = value
      return true
    })
    return kept
  }

  /** Hands `take` as many entries at once as it accepts, the first ones first. */
  private async grow(entries: readonly Entry[], path: string, take: Take): Promise<void> {
    if (entries.length === 0 || (await take(entries))) return
    if (entries.length > 1) {
      const middle = entries.length >> 1
      await this.grow(entries.slice(0, middle), path, take)
      await this.grow(entries.slice(middle), path, take)
      return
    }
    const [[key, value]] = entries
    const at = path ? `${path}.${key}` : key
    const parts = partsOf(value)
    if (parts.length === 0) this.leftOut.push(at)
    else await this.cutDown(value, parts, at, (part) => take([[key, part]]))
  }

  /** Writes a list or record with what it holds that can be written, or leaves it out. */
  private async cutDown(
    value: unknown,
    parts: readonly Entry[],
    path: string,
    take: (part: unknown) => Promise<boolean>
  ): Promise<void> {
    const isList = Array.isArray(value)
    const build = (kept: readonly Entry[]): unknown =>
      isList ? kept.map(([, part]) => part) : Object.fromEntries(kept)
    if (await take(build([]))) {
      const kept: Entry[] = []
      await this.grow(parts, path, async (more) => {
        if (!(await take(build([...kept, ...more])))) return false
        appendAll(kept, more)
        return true
      })
      return
    }
    // One that needs some of its parts is written without the part at fault.
    for (const [key, part] of isList ? [] : parts) {
      const others = parts.filter(([other]) => other !== key)
      if (!(await take(build(others)))) continue
      const inner = partsOf(part)
      const at = `${path}.${key}`
      if (inner.length === 0) this.leftOut.push(at)
      else await this.cutDown(part, inner, at, (less) => take(build([...others, [key, less]])))
      return
    }
    this.leftOut.push(path)
  }
}
