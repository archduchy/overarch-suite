import { compact } from 'es-toolkit'

import { styleFolder, styleLeafName } from '@open-pencil/core'

export interface StylePickerItem {
  value: string
  /** The name without its folders, which the list shows as headings. */
  label: string
  group?: string
}

interface ListedStyle {
  id: string
  name: string
  libraryName?: string
}

/**
 * A style picker's rows, as Figma lists them: the file's styles in no folder first, then each
 * folder under its heading, then each library's under the library's name and folder.
 */
export function stylePickerItems(
  local: readonly ListedStyle[],
  library: readonly ListedStyle[]
): StylePickerItem[] {
  const item = (style: ListedStyle): StylePickerItem => {
    const folder = styleFolder(style.name)
    const group = compact([style.libraryName, folder]).join(' / ')
    return { value: style.id, label: styleLeafName(style.name), ...(group && { group }) }
  }
  const unfoldered = local.filter((style) => styleFolder(style.name) === '')
  const foldered = local.filter((style) => styleFolder(style.name) !== '')
  return [...unfoldered, ...foldered, ...library].map(item)
}
