import { isPlainObject } from 'es-toolkit/predicate'

/** What browsers leave out when they read an address. */
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for.
const IGNORED_IN_ADDRESSES = /[\u0000-\u0020\u007f-\u009f]/g
/** What names a place to load something from: `https://…`, `//host`, `data:…`. */
const ADDRESS = /^[a-z][a-z0-9+.-]*:|^[\\/]{2}/i

/** An address as a browser reads it: `java\nscript:` is `javascript:` to one. */
export const bareAddress = (text: string) => text.replaceAll(IGNORED_IN_ADDRESSES, '')

/** The addresses a shader preset, or any value in one, has pictures loaded from. */
export function shaderAddresses(value: unknown): string[] {
  if (typeof value === 'string') return ADDRESS.test(bareAddress(value)) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(shaderAddresses)
  if (isPlainObject(value)) return Object.values(value).flatMap(shaderAddresses)
  return []
}
