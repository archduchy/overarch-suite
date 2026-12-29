/** What went wrong, as text: an `Error`'s message, or anything else thrown as a string. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** `error` itself when it is an `Error`, otherwise an `Error` whose message is what was thrown. */
export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Whether `error` reports a cancellation: an aborted signal, or a person dismissing a picker or
 * share sheet, which browsers report as a `DOMException` named `AbortError`.
 */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * What engines, WebAssembly and OpenPencil's own buffers say, word for word, when memory ran out.
 * Each is the whole message: the text of other errors can quote what a document holds, which can be
 * any of these words. Firefox's "invalid array length" is missing on purpose. It says so of a buffer
 * there is no room for, but also of an array given a length that is none, as a damaged value can
 * have it do; `allocateBytes` tells the two apart where the buffer is made.
 */
const MEMORY_SHORTAGES = [
  // Chrome and Edge
  /^Array buffer allocation failed$/,
  /^Invalid (typed array|array buffer) length(: \d+)?$/,
  /^Invalid string length$/,
  /^(Failed to \w+ '\w+'( on '\w+')?: )?(Out of memory( at ImageData creation)?|Data cannot be cloned, out of memory)\.?$/,
  // Safari and Bun
  /^Out of memory$/i,
  // Firefox
  /^allocation size overflow$/,
  // Node
  /^Cannot create a string longer than (0x)?[\da-f]+ characters$/,
  // WebAssembly, and what Emscripten makes of it
  /^WebAssembly\.\w+(\.\w+)?\(\): (Out of memory: Cannot allocate Wasm memory for new instance|Maximum memory size exceeded|Unable to grow instance memory|could not allocate memory)$/,
  /^WebAssembly\.Memory\.grow would exceed the memory's declared maximum size$/,
  /^failed to grow memory$/,
  /^Aborted\((OOM|Cannot enlarge memory arrays)\)(\. Build with -s ?ASSERTIONS(=1)? for more info\.?)?$/,
  /^Cannot enlarge memory arrays( to size \d+ bytes \(OOM\))?\.?$/,
  // `allocateBytes`, and the writer of messages in `@open-pencil/kiwi`
  /^Out of memory: (a message )?cannot take \d+ bytes$/
]

/** What the browser puts before the message of an error nothing in a worker caught. */
const UNCAUGHT = /^Uncaught (\w*Error: )?/

/** The names of errors that report a shortage; one from a worker is a plain `Error` or its text. */
const SHORTAGE_NAMES: ReadonlySet<string> = new Set([
  'Error',
  'RangeError',
  'InternalError',
  'RuntimeError',
  'DataCloneError'
])

/**
 * Whether `error` reports a shortage of memory, or data larger than one buffer can be. Nothing is
 * wrong with what was being read or written then, so no catch for a bad value may take it for one;
 * and no value of a document may pass for a shortage, as it would then keep every save from ending.
 */
export function isMemoryShortage(error: unknown): boolean {
  if (error instanceof Error && !SHORTAGE_NAMES.has(error.name)) return false
  if (!(error instanceof Error) && typeof error !== 'string') return false
  const message = errorMessage(error).replace(UNCAUGHT, '')
  return MEMORY_SHORTAGES.some((said) => said.test(message))
}
