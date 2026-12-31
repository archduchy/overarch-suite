import { quotedName } from '@/app/ai/quoted-name'
import { refreshRecoverableSnapshots } from '@/app/tabs/recovery'

/** The names worth listing; a copy more is only counted. */
const MAX_NAMES = 10

/**
 * What an agent hears of the unsaved work Home lists, which no tool reaches: a person may ask for
 * a document that is in none of the open ones. Undefined when there is none.
 */
export async function unsavedWorkNote(): Promise<string | undefined> {
  let copies: Awaited<ReturnType<typeof refreshRecoverableSnapshots>>
  try {
    copies = await refreshRecoverableSnapshots()
  } catch (error) {
    console.warn('[Recovery] The unsaved work could not be read:', error)
    return 'Whether unsaved work from earlier is kept could not be read; the person can look on Home.'
  }
  if (copies.length === 0) return undefined
  const names = copies.slice(0, MAX_NAMES).map(({ documentName }) => quotedName(documentName))
  if (copies.length > MAX_NAMES) names.push(`${copies.length - MAX_NAMES} more`)
  return (
    `Unsaved work from earlier is kept, but not open: ${names.join(', ')}. ` +
    'No tool opens it; the person can, on Home in the Emboss window.'
  )
}
