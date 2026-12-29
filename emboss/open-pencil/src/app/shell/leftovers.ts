/**
 * What the published app kept in this browser for accounts, sharing, and prompts, none of which
 * exist here. Nothing reads these; they are removed so no old account address stays behind.
 */
const LEFTOVER_KEY = /^open-pencil:(?:agent-pairing$|campaigns$|cloud-|reports:|sharing:)/

/** Removes the published app's leftover keys from `storage`. */
export function removeLeftovers(storage: Storage = localStorage): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
  for (const key of keys) if (key !== null && LEFTOVER_KEY.test(key)) storage.removeItem(key)
}
