// Never inlined: a page's own security policy may not let a worker read `data:` addresses.
import affURL from 'dictionary-en/index.aff?url&no-inline'
import dicURL from 'dictionary-en/index.dic?url&no-inline'

import { createDeferred, type Deferred } from '@open-pencil/std/async'

import type { DictionaryRequest, DictionaryResponse } from './protocol'

/** The words a dictionary knows and what it suggests for others. */
export interface SpellingDictionary {
  /** The words among `words` it does not know. */
  misspelled(words: string[]): Promise<string[]>
  suggestions(word: string): Promise<string[]>
  close(): void
}

/** An address in the app's own files as the worker, which has another base, can fetch it. */
function absolute(url: string): string {
  return new URL(url, document.baseURI).href
}

/** Starts the worker that holds the English dictionary, read from the app's own files. */
export function openSpellingDictionary(): SpellingDictionary {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, Deferred<string[]>>()
  let lastId = 0

  function fail(error: Error) {
    for (const { reject } of waiting.values()) reject(error)
    waiting.clear()
  }

  worker.addEventListener('message', ({ data }: MessageEvent<DictionaryResponse>) => {
    const request = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.type === 'failed') request?.reject(new Error(data.error))
    else request?.resolve(data.words)
  })
  worker.addEventListener('error', (event) => fail(new Error(event.message)))

  const post = (request: DictionaryRequest) => worker.postMessage(request)
  post({ type: 'load', affURL: absolute(affURL), dicURL: absolute(dicURL) })

  function ask(request: (id: number) => DictionaryRequest): Promise<string[]> {
    const id = ++lastId
    const deferred = createDeferred<string[]>()
    waiting.set(id, deferred)
    post(request(id))
    return deferred.promise
  }

  return {
    misspelled: (words) => ask((id) => ({ type: 'check', id, words })),
    suggestions: (word) => ask((id) => ({ type: 'suggest', id, word })),
    close() {
      worker.terminate()
      fail(new Error('The dictionary was closed'))
    }
  }
}
