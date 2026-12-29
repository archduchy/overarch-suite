export function quote(text: string): string {
  return JSON.stringify(text)
}

/**
 * A value does not fit the schema: a save may leave it out. What stops a write for any other
 * reason, a shortage of memory above all, is never one of these.
 */
export class UnwritableValueError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'UnwritableValueError'
  }
}

export function error(text: string, line: number, column: number): never {
  var error = new Error(text)
  ;(error as any).line = line
  ;(error as any).column = column
  throw error
}
