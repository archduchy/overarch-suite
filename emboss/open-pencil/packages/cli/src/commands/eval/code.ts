import { readFile } from 'node:fs/promises'

/**
 * UTF-8 letters a shell read as Windows-1252 before piping them on, such as "\u00E2\u2020\u2019"
 * for an arrow and "\u00C3\u00A9" for \u00E9, as PowerShell's `Get-Content` does without
 * `-Encoding utf8`.
 */
const MISREAD_UTF8 =
  /[\u00C2\u00C3][\u0080-\u00BF]|\u00E2[\u0080-\u00BF\u0152-\u0192\u02C6\u02DC\u2013-\u203A\u20AC\u2122]{2}/

export const DAMAGED_CODE =
  'The shell seems to have damaged letters outside plain ASCII before they got here. ' +
  'Save the code as a UTF-8 file and pass it with --script <file>, which no shell touches.'

function decoded(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

/** Code piped in, and a hint when the shell that piped it broke its letters. */
export function pipedCode(bytes: Uint8Array): { code: string; hint?: string } {
  const code = decoded(bytes)
  const damaged = code.includes('\uFFFD') || MISREAD_UTF8.test(code)
  return damaged ? { code, hint: DAMAGED_CODE } : { code }
}

/** Code read from a file, a byte order mark some editors put first left out. */
export async function codeFile(path: string): Promise<string> {
  return decoded(await readFile(path))
}
