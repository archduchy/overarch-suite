/** What the page asks the dictionary's worker; the first message loads it from the app's files. */
export type DictionaryRequest =
  | { type: 'load'; affURL: string; dicURL: string }
  | { type: 'check'; id: number; words: string[] }
  | { type: 'suggest'; id: number; word: string }

/** The misspelled words among those checked, the suggestions for one, or why there are none. */
export type DictionaryResponse =
  | { type: 'words'; id: number; words: string[] }
  | { type: 'failed'; id: number; error: string }
