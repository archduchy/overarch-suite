// Another copy of Emboss on this copy's ports, such as an older one in another folder. It has a
// token of its own, so only its own `mcp.mjs` can ask it to end.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { APP_DIR, config } from './config.mjs'
import { StartError } from './errors.mjs'

const QUIT_MS = 180_000

/**
 * The program that listens on a port: `{ node, line, mine, elevated }`, or null when Windows does
 * not say. `mine`: this account runs it. `elevated`: this program has administrator rights.
 */
function listener(port) {
  const script =
    `$id = (Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction Stop).OwningProcess | Select-Object -First 1;` +
    '$me = [Security.Principal.WindowsIdentity]::GetCurrent();' +
    "$elevated = ([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]'Administrator');" +
    'Get-CimInstance Win32_Process -Filter "ProcessId=$id" | ForEach-Object { ' +
    '$owner = (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid;' +
    '@{ node = $_.ExecutablePath; line = $_.CommandLine; mine = $owner -eq $me.User.Value; elevated = $elevated } } | ' +
    'ConvertTo-Json -Compress'
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`
  const { stdout, error } = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000
  })
  if (error) console.error(`The program on the port could not be looked up: ${error.message}`)
  return programIn(stdout, port)
}

/** The program Windows named, or null when it named none, as after that one ended. */
export function programIn(answer, port) {
  if (!answer?.trim()) return null
  try {
    return JSON.parse(answer)
  } catch (cause) {
    throw new StartError(
      `Another program uses port ${port}, which Emboss needs, and Windows did not say which one. ` +
        'If another copy of Emboss runs, close its window, end Claude, and wait 10 minutes. Then try again.',
      { cause }
    )
  }
}

/** The folder of the copy whose server a command line runs, or null for any other program. */
export function copyFolder(line) {
  const script = /"([^"]+)"\s*$/.exec(line ?? '')?.[1] ?? /(\S+)\s*$/.exec(line ?? '')?.[1]
  return script && /[\\/]lib[\\/]server\.mjs$/.test(script) ? resolve(script, '..', '..') : null
}

/**
 * The copy a program on the port belongs to, or null when it is no Emboss, or another account's:
 * what that one names must not be run by this account.
 */
export function otherCopyOf(program) {
  if (program?.mine !== true || !program.node) return null
  const folder = copyFolder(program.line)
  if (!folder || !existsSync(join(folder, 'mcp.mjs'))) return null
  return { folder, node: program.node, elevated: program.elevated !== false }
}

/** The other copy that has this one's port: `{ folder, node, elevated }`, or null. */
export const findOtherCopy = () => otherCopyOf(listener(config.appPort))

export const quitCommand = ({ folder, node }) => `"${node}" "${join(folder, 'mcp.mjs')}" --quit`

/** Has the other copy end itself. It answers with what that copy said when it would not. */
export function quitOtherCopy({ folder, node, elevated }) {
  // A program without those rights could have named one of its own to be run with them.
  if (elevated) return 'This was run with administrator rights, so it does not end that copy itself.'
  const env = { ...process.env }
  // They name this copy's folders.
  delete env.EMBOSS_CONFIG
  delete env.EMBOSS_DATA
  if (folder === APP_DIR) return 'It has other settings than this one.'
  const result = spawnSync(node, [join(folder, 'mcp.mjs'), '--quit'], {
    cwd: folder,
    env,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: QUIT_MS
  })
  return result.status === 0 ? null : (result.stderr ?? '').trim()
}
