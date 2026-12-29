/** Where a page keeps the key the local app's server named it by, for when it reloads. */
const PAGE_KEY = 'emboss_page'

/** None where the browser keeps nothing for the page. */
export function keptPageKey(): string | undefined {
  try {
    return sessionStorage.getItem(PAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function keepPageKey(key: string): void {
  try {
    sessionStorage.setItem(PAGE_KEY, key)
  } catch (error) {
    console.warn("[MCP] Could not keep the page's key:", error)
  }
}
