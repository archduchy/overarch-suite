import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { codeFile, DAMAGED_CODE, pipedCode } from '#cli/commands/eval/code'

const utf8 = (text: string) => new TextEncoder().encode(text)

describe('code for eval', () => {
  test('keeps arrows, stars, and accents piped as UTF-8, as Git Bash does', () => {
    const code = 'figma.currentPage.name = "→ ★ é ő £ 日本 😀 Â Ã â"'
    expect(pipedCode(utf8(code))).toEqual({ code })
  })

  test('says when the shell broke them', () => {
    // PowerShell's Get-Content without -Encoding utf8: UTF-8 read as Windows-1252.
    for (const misread of ['\u00E2\u2020\u2019', '\u00C3\u00A9', '\u00E2\u02DC\u2026']) {
      expect(pipedCode(utf8(`"${misread}"`)).hint).toBe(DAMAGED_CODE)
    }
    // Windows-1252 bytes piped as they are.
    expect(pipedCode(new Uint8Array([0x22, 0xe9, 0x22])).hint).toBe(DAMAGED_CODE)
  })

  test('comes whole from a file, without a byte order mark', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'emboss-eval-'))
    try {
      const path = join(folder, 'code.js')
      await writeFile(path, '\uFEFFreturn "→ é ★"')
      expect(await codeFile(path)).toBe('return "→ é ★"')
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})
