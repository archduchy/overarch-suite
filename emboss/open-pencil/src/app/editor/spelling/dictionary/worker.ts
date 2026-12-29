/// <reference lib="webworker" />
/**
 * The spelling dictionary, off the main thread: reading it takes several hundred milliseconds, and
 * some suggestions take a hundred.
 */
import { noop } from 'es-toolkit/function'
import nspell from 'nspell'

import { errorMessage } from '@open-pencil/std/errors'

import type { DictionaryRequest, DictionaryResponse } from './protocol'

declare let self: DedicatedWorkerGlobalScope

let dictionary: Promise<ReturnType<typeof nspell>> | undefined

async function readFile(url: string): Promise<string> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Cannot read the dictionary: ${response.status}`)
  return response.text()
}

async function load(affURL: string, dicURL: string) {
  const [aff, dic] = await Promise.all([readFile(affURL), readFile(dicURL)])
  return nspell(aff, dic)
}

/** `café` as the dictionary, which has no accents, spells it. */
function withoutAccents(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '')
}

type Question = Exclude<DictionaryRequest, { type: 'load' }>

async function answer(request: Question): Promise<string[]> {
  if (!dictionary) throw new Error('The dictionary is not loaded')
  const spelling = await dictionary
  if (request.type === 'suggest') return spelling.suggest(request.word)
  return request.words.filter(
    (word) => !spelling.correct(word) && !spelling.correct(withoutAccents(word))
  )
}

function respond(response: DictionaryResponse) {
  self.postMessage(response)
}

async function reply(request: Question) {
  const { id } = request
  try {
    respond({ type: 'words', id, words: await answer(request) })
  } catch (error) {
    respond({ type: 'failed', id, error: errorMessage(error) })
  }
}

self.addEventListener('message', ({ data }: MessageEvent<DictionaryRequest>) => {
  if (data.type === 'load') {
    dictionary = load(data.affURL, data.dicURL)
    // Whoever asks it for something learns why it cannot be read.
    dictionary.catch(noop)
    return
  }
  void reply(data)
})
