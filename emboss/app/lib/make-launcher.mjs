// Compiles Emboss.exe with the C# compiler that is part of Windows. Used by the two build scripts.
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { APP_DIR } from './config.mjs'

/**
 * Makes it in the folder `work` and returns its path. `info` is what it is told about its place:
 *   Node           node.exe: a full path to use when PATH has none, or its own, beside the program
 *   Icon           for the taskbar button; '' for the program's own
 *   AppId          the name Windows groups its taskbar buttons by
 *   AppFolder      where `lib/` is, from the program's folder; '' for the same folder
 *   HomeFolder     the data folder's name in the account's home folder; '' for `data/` beside `lib/`
 */
export function makeLauncher(work, icon, info) {
  mkdirSync(work, { recursive: true })
  const source = join(work, 'BuildInfo.cs')
  const text = (value) => `@"${value.replaceAll('"', '""')}"`
  const lines = ['Node', 'Icon', 'AppId', 'AppFolder', 'HomeFolder'].map(
    (name) => `  public const string ${name} = ${text(info[name])};`
  )
  // With a byte order mark, so that the compiler reads letters such as é in a path as they are.
  writeFileSync(source, `\uFEFFstatic class BuildInfo {\n${lines.join('\n')}\n}\n`)
  const made = join(work, 'Emboss.exe')
  const csc = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const args = [
    '/nologo', '/target:winexe', '/optimize', '/r:System.Windows.Forms.dll', `/win32icon:${icon}`,
    `/out:${made}`, source, join(APP_DIR, 'launcher', 'Launcher.cs')
  ]
  const result = spawnSync(csc, args, { cwd: work, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) {
    throw new Error(`Making the launcher failed:\n${`${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()}`)
  }
  return made
}
