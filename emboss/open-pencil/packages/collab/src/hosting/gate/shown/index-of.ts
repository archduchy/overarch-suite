/** Several IDs under one, where an ID may be under many. */
export function createIndex() {
  const index = new Map<string, Set<string>>()
  return {
    of: (key: string): Iterable<string> => index.get(key) ?? [],
    add(key: string, id: string) {
      const found = index.get(key)
      if (found) found.add(id)
      else index.set(key, new Set([id]))
    },
    remove(key: string, id: string) {
      const found = index.get(key)
      found?.delete(id)
      if (found?.size === 0) index.delete(key)
    }
  }
}
