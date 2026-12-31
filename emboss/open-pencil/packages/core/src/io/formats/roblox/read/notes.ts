import type { ReadObject } from './objects'

/** How many objects a line about them names before it only counts the rest. */
const MOST_NAMED = 8

/** What a Roblox screen has and the design does not show, each with the objects it is about. */
export class LeftOut {
  readonly #byReason = new Map<string, string[]>()

  add(reason: string, { name }: Pick<ReadObject, 'name'>): void {
    const names = this.#byReason.get(reason)
    if (names) names.push(name)
    else this.#byReason.set(reason, [name])
  }

  get lines(): string[] {
    return [...this.#byReason].map(([reason, names]) => {
      const rest = names.length - MOST_NAMED
      const more = rest > 0 ? ` and ${rest} more` : ''
      return `${reason}: ${names.slice(0, MOST_NAMED).join(', ')}${more}`
    })
  }
}
