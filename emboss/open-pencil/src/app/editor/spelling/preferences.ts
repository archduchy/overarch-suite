import { useLocalStorage } from '@vueuse/core'
import { uniq } from 'es-toolkit/array'
import * as v from 'valibot'

import { syncNativeSpellCheckMenu } from '@/app/settings/preferences/native-menu'

import { personalWordKey } from './words'

const spellingPreferencesSchema = v.object({
  enabled: v.optional(v.boolean(), true),
  /** The words the person added, as `personalWordKey` spells them. */
  words: v.optional(v.array(v.string()), [])
})

type SpellingPreferences = v.InferOutput<typeof spellingPreferencesSchema>

const storedPreferencesSchema = v.pipe(v.string(), v.parseJson(), spellingPreferencesSchema)

/** Text → Spell check, on until it is turned off, and the person's own dictionary. */
export const spellingPreferences = useLocalStorage<SpellingPreferences>(
  'open-pencil:spelling',
  { enabled: true, words: [] },
  {
    serializer: {
      read: (raw) => {
        const result = v.safeParse(storedPreferencesSchema, raw)
        return result.success ? result.output : { enabled: true, words: [] }
      },
      write: JSON.stringify
    }
  }
)

/** Text → Spell check, here and in the native menu. */
export function setSpellCheck(enabled: boolean): void {
  spellingPreferences.value = { ...spellingPreferences.value, enabled }
  void syncNativeSpellCheckMenu(enabled).catch((error: unknown) => {
    console.error('[Spelling] Failed to synchronize the native spell check menu:', error)
  })
}

/** Adds a word to the person's dictionary, which every document uses. */
export function addToDictionary(word: string): void {
  const { words } = spellingPreferences.value
  spellingPreferences.value = {
    ...spellingPreferences.value,
    words: uniq([...words, personalWordKey(word)])
  }
}
