import { expect, test } from 'bun:test'

import { removeLeftovers } from '@/app/shell/leftovers'

class MemoryStorage implements Storage {
  readonly #items = new Map<string, string>()
  get length() {
    return this.#items.size
  }
  key(index: number) {
    return [...this.#items.keys()][index] ?? null
  }
  getItem(key: string) {
    return this.#items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.#items.set(key, value)
  }
  removeItem(key: string) {
    this.#items.delete(key)
  }
  clear() {
    this.#items.clear()
  }
}

test('removes what accounts, sharing, and prompts left, and nothing else', () => {
  const storage = new MemoryStorage()
  const kept = ['open-pencil:shown-crashes', 'open-pencil:recent-files', 'other-app:cloud-servers']
  const leftovers = [
    'open-pencil:campaigns',
    'open-pencil:cloud-servers',
    'open-pencil:cloud-guest-id',
    'open-pencil:sharing:v1',
    'open-pencil:reports:offered-crashes',
    'open-pencil:agent-pairing'
  ]
  for (const key of [...leftovers, ...kept]) storage.setItem(key, 'x')
  removeLeftovers(storage)
  expect(Array.from({ length: storage.length }, (_, index) => storage.key(index))).toEqual(kept)
})
