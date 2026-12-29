import { tryOnScopeDispose } from '@vueuse/core'
import { shallowReactive, shallowRef, triggerRef, watch } from 'vue'

import { specBlockOf } from '@open-pencil/core/specs'
import type { SceneNode } from '@open-pencil/scene-graph'
import { readSpecBlock } from '@open-pencil/scene-graph/specs'
import type { useTextEdit } from '@open-pencil/vue/canvas/text-edit'

import type { EditorStore } from '@/app/editor/active-store'

import { createEditedTextSpelling, createSpellChecker } from './checker'
import { openSpellingDictionary } from './dictionary/client'
import { addToDictionary, spellingPreferences } from './preferences'
import { personalWordKey } from './words'

/** Words ignored until the app closes. */
const ignoredWords = shallowReactive(new Set<string>())

/** Changes when more words are judged, so texts being edited are drawn again. */
const checkedVersion = shallowRef(0)

/** One dictionary for every document, opened by the first word checked. */
const checker = createSpellChecker({
  openDictionary: openSpellingDictionary,
  accepts: (word) => {
    const key = personalWordKey(word)
    return ignoredWords.has(key) || spellingPreferences.value.words.includes(key)
  },
  onChecked: () => triggerRef(checkedVersion)
})

watch(
  () => spellingPreferences.value.enabled,
  (enabled) => {
    if (!enabled) checker.close()
  }
)

/** A misspelled word right-clicked while its text is edited. */
export interface MisspelledWord {
  word: string
  /** What the dictionary suggests instead, best first; null until it answers. */
  suggestions: string[] | null
  replace: (replacement: string) => void
  addToDictionary: () => void
  ignore: () => void
}

/** Whether a text is a spec's code block, whose words are not prose. */
function isCode(store: EditorStore, node: SceneNode): boolean {
  const block = specBlockOf(store.graph, node)
  return block !== null && readSpecBlock(block.layer)?.kind === 'code'
}

/**
 * Underlines misspelled words in the text edited on a canvas while Text → Spell check is on, and
 * gives the word a right-click lands on with what its menu does to it.
 */
export function useSpelling(
  store: EditorStore,
  textEdit: ReturnType<typeof useTextEdit>,
  isActive: () => boolean
) {
  const target = shallowRef<MisspelledWord | null>(null)

  watch(
    [() => store.state.editingTextId, () => spellingPreferences.value.enabled, isActive],
    ([editedId, enabled, active]) => {
      const editor = store.textEditor
      if (!editor || !active) return
      const node = editedId ? store.graph.getNode(editedId) : undefined
      const checked = enabled && node !== undefined && !isCode(store, node)
      editor.misspelledRanges = checked ? createEditedTextSpelling(checker) : null
      store.requestRepaint()
    },
    { immediate: true }
  )

  watch([checkedVersion, ignoredWords, () => spellingPreferences.value.words], () => {
    if (store.state.editingTextId) store.requestRepaint()
  })

  tryOnScopeDispose(() => {
    if (isActive() && store.textEditor) store.textEditor.misspelledRanges = null
  })

  /** Takes the misspelled word under the pointer, if any, as the one the menu is about. */
  function selectMisspelledAt(event: MouseEvent) {
    target.value = null
    const range = textEdit.misspelledAt(event)
    const text = store.textEditor?.state?.text
    if (!range || text === undefined) return
    const [start, end] = range
    const word = text.slice(start, end)
    const found: MisspelledWord = {
      word,
      suggestions: null,
      replace: (replacement) => {
        // Text changed while the menu was open, as by someone else, has another word there.
        if (store.textEditor?.state?.text.slice(start, end) === word)
          textEdit.replaceText(start, end, replacement)
      },
      addToDictionary: () => addToDictionary(word),
      ignore: () => ignoredWords.add(personalWordKey(word))
    }
    target.value = found
    void suggest(found)
  }

  /** Fills in what the dictionary suggests, unless the menu is about another word by then. */
  async function suggest(found: MisspelledWord) {
    let suggestions: string[] = []
    try {
      suggestions = await checker.suggestions(found.word)
    } catch (error) {
      console.error('[Spelling] Failed to find suggestions:', error)
    }
    if (target.value === found) target.value = { ...found, suggestions }
  }

  return { misspelledWord: target, selectMisspelledAt }
}
