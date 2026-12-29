/** The keys that are held with others, which a Key trigger lists before the key itself. */
const MODIFIERS = [
  { code: 17, held: 'ctrlKey' },
  { code: 18, held: 'altKey' },
  { code: 16, held: 'shiftKey' },
  { code: 91, held: 'metaKey' }
] as const

const MODIFIER_CODES: ReadonlySet<number> = new Set(MODIFIERS.map(({ code }) => code))

export interface PressedKey {
  /** The key as browsers number it, which is how files name a Key trigger's keys. */
  keyCode: number
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/** The keys a press holds down, as a Key trigger lists them; null for a modifier on its own. */
export function pressedKeyCodes(event: PressedKey): number[] | null {
  if (event.keyCode === 0 || MODIFIER_CODES.has(event.keyCode)) return null
  return [...MODIFIERS.flatMap(({ code, held }) => (event[held] ? code : [])), event.keyCode]
}

/** Whether two lists name the same keys, in any order. */
export function sameKeys(a: readonly number[], b: readonly number[]): boolean {
  return a.length > 0 && a.length === b.length && a.every((code) => b.includes(code))
}

const NAMED_KEYS: Readonly<Record<number, string>> = {
  8: 'Backspace',
  9: 'Tab',
  13: 'Enter',
  16: 'Shift',
  17: 'Ctrl',
  18: 'Alt',
  27: 'Esc',
  32: 'Space',
  33: 'Page Up',
  34: 'Page Down',
  35: 'End',
  36: 'Home',
  37: '←',
  38: '↑',
  39: '→',
  40: '↓',
  45: 'Insert',
  46: 'Delete',
  91: 'Meta',
  186: ';',
  187: '=',
  188: ',',
  189: '-',
  190: '.',
  191: '/',
  192: '`',
  219: '[',
  220: '\\',
  221: ']',
  222: "'"
}

const FIRST_FUNCTION_KEY = 112
const LAST_FUNCTION_KEY = 135
const NUMPAD_ZERO = 96

/** A key's name as its cap shows it, or its number for one with no name here. */
function keyName(code: number): string {
  if (code in NAMED_KEYS) return NAMED_KEYS[code]
  if (code >= FIRST_FUNCTION_KEY && code <= LAST_FUNCTION_KEY)
    return `F${code - FIRST_FUNCTION_KEY + 1}`
  if (code >= NUMPAD_ZERO && code < NUMPAD_ZERO + 10) return `Num ${code - NUMPAD_ZERO}`
  if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return String.fromCharCode(code)
  return String(code)
}

/** The keys of a Key trigger as their caps read: `['Ctrl', 'K']`. */
export function keyNames(codes: readonly number[]): string[] {
  return codes.map(keyName)
}

/** Names a key also goes by: its `KeyboardEvent.key`, and the other common spellings. */
const KEY_ALIASES: Readonly<Record<string, number>> = {
  control: 17,
  option: 18,
  escape: 27,
  pageup: 33,
  pagedown: 34,
  arrowleft: 37,
  left: 37,
  arrowup: 38,
  up: 38,
  arrowright: 39,
  right: 39,
  arrowdown: 40,
  down: 40,
  cmd: 91,
  command: 91
}

/** The highest `KeyboardEvent.keyCode` there is. */
const LAST_KEY_CODE = 255

/** The key a cap's name, or another common name for it, stands for; undefined for no key. */
function keyCode(name: string): number | undefined {
  const wanted = name.toLowerCase()
  if (wanted in KEY_ALIASES) return KEY_ALIASES[wanted]
  for (let code = 1; code <= LAST_KEY_CODE; code++) {
    const cap = keyName(code)
    if (cap !== String(code) && cap.toLowerCase() === wanted) return code
  }
  return undefined
}

/** The codes of keys pressed together, named as `keyNames` does; null when one is no key's name. */
export function keyCodesOf(names: readonly string[]): number[] | null {
  const codes = names.flatMap((name) => keyCode(name.trim()) ?? [])
  return codes.length === names.length && codes.length > 0 ? codes : null
}
