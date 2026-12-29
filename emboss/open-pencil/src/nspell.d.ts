declare module 'nspell' {
  /** The parts of nspell the spelling worker uses; the package ships no types. */
  interface Speller {
    correct(word: string): boolean
    suggest(word: string): string[]
  }
  export default function nspell(aff: string, dic: string): Speller
}
