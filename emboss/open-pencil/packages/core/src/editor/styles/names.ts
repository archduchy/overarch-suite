/** A style name as Figma keeps one: its folders and name without the blanks around `/`. */
export function cleanStyleName(name: string): string {
  return name
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join('/')
}

/** The folders a style is in, joined by `/`; empty for one in none. */
export function styleFolder(name: string): string {
  const slash = name.lastIndexOf('/')
  return slash === -1 ? '' : cleanStyleName(name.slice(0, slash))
}

/** A style's name without its folders. */
export function styleLeafName(name: string): string {
  return name.slice(name.lastIndexOf('/') + 1).trim()
}

/**
 * The full name of a style renamed where only its last part shows, as in the styles list: the
 * typed name stays in the style's folder, while one with `/` in it is a full name of its own.
 */
export function renamedLeaf(name: string, typed: string): string {
  const next = cleanStyleName(typed)
  if (next.includes('/') || !next) return next
  const folder = styleFolder(name)
  return folder ? `${folder}/${next}` : next
}

/** `name` once the folder it is in, or one around it, is renamed; null when it is in neither. */
export function renamedInFolder(name: string, folder: string, next: string): string | null {
  const inside = `${styleFolder(name)}/`
  if (!inside.startsWith(`${folder}/`)) return null
  return cleanStyleName(`${next}/${inside.slice(folder.length)}/${styleLeafName(name)}`)
}
