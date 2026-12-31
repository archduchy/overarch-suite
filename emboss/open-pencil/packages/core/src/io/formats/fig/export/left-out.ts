import type { FigLeftOutValue } from '@open-pencil/fig'

import type { FigFileExtrasOptions } from './options'

/**
 * Tells what a file just written goes without, if it goes without any of the document's values.
 * Someone else's edit can leave a name that is no text, which names nothing then.
 */
export function tellLeftOut(
  leftOut: readonly FigLeftOutValue[],
  { onLeftOut }: FigFileExtrasOptions
): void {
  if (leftOut.length === 0) return
  const nameOf = (name: unknown) => (typeof name === 'string' ? name : '')
  onLeftOut?.(leftOut.map(({ name, field }) => ({ name: nameOf(name), field })))
}
