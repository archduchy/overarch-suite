// Looks through a copy for friends for anything of this PC or its owner. It says what kind of thing
// was found and in which file, never the text itself.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

import { APP_DIR, config, DATA_DIR } from './config.mjs'

/** All that may be in the copy; `app/build/web` is the editor and may hold any file of its build. */
const ALLOWED = [
  /^Emboss\.exe$/,
  /^READ ME\.txt$/,
  /^(?:Set up icon and links|Remove links)\.cmd$/,
  /^licences\/(?:Emboss|Node\.js|Parts of the (?:editor|connection to Claude))\.txt$/,
  /^app\/(?:config\.json|make-shortcut\.ps1|mcp\.mjs|version\.json)$/,
  /^app\/icon\/emboss-2\.ico$/,
  /^app\/runtime\/node\.exe$/,
  /^app\/lib\/(?:browsers|carry-over|carry-page|chromium|config|editor|errors|farewell|firefox|first-answers|given|guard|hidden|launcher|link|open|other-copy|own-window|private-hosts|profiles|remove-folder|server|static-files|take-over|window)\.mjs$/,
  // Emboss's own window: the files of the runtime, and our own few in `resources/app`.
  /^app\/window\/(?:Emboss\.exe|[\w-]+\.(?:dll|pak|bin|dat)|vk_swiftshader_icd\.json|locales\/en-US\.pak)$/,
  /^app\/window\/resources\/app\/(?:[\w-]+\/)*[\w-]+\.(?:cjs|mjs|js|json|html|css|ico|exe|node)$/,
  /^licences\/Window \((?:Electron\)\.txt|Chromium\)\.html)$/,
  /^app\/build\/build\.json$/,
  /^app\/build\/mcp\/[\w][\w.-]*\.(?:mjs|wasm)$/,
  /^app\/build\/web\/(?!\.)(?!.*\/\.)(?!.*\.(?:map|log|env|pem|key)$).+$/
]

/** Shapes of keys and tokens. Not looked for in node.exe and the window's runtime, whose own code names some of them. */
const SECRETS = [
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s*[A-Za-z0-9+/=]{20}/,
  /\bsk-(?:ant|proj)-[\w-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bAKIA[A-Z0-9]{16}\b/,
  /\bAIza[\w-]{35}\b/,
  /emboss:\/\/join\/1\/[\w-]{22}#/
]

function gitSetting(name) {
  try {
    return execFileSync('git', ['config', '--global', name], { encoding: 'utf8', windowsHide: true }).trim()
  } catch (error) {
    // Exit code 1: not set.
    if (error.status !== 1) throw error
    return ''
  }
}

function readToken(folder) {
  const file = join(folder, 'run', 'token')
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
}

/** What names this PC or its owner, as `[kind, text]`. */
export function ownTexts() {
  const workspace = resolve(APP_DIR, '..')
  const folders = [homedir(), APP_DIR, DATA_DIR, workspace, config.repo].filter(Boolean)
  const texts = [
    ['the Windows user name', userInfo().username],
    ['this PC\'s name', hostname()],
    ['the owner\'s name in git', gitSetting('user.name')],
    ['the owner\'s address in git', gitSetting('user.email')],
    ['a folder of this PC', 'D:\\claude'],
    ['a key of this PC', readToken(DATA_DIR)],
    ['a key of this PC', readToken(resolve(workspace, 'data'))],
    ['a key of this PC', readToken(resolve(workspace, '..', 'app', 'data'))],
    ...folders.map((folder) => ['a folder of this PC', folder])
  ]
  // Too short a text is found everywhere by chance.
  return texts.filter(([, text]) => text.length >= 4)
}

/** A text as it can stand in a file: paths with either slash, escaped, or in a link. */
function spellings(text) {
  const plain = text.toLowerCase()
  const slashes = plain.replaceAll('\\', '/')
  return [
    ...new Set([plain, slashes, plain.replaceAll('\\', '\\\\'), slashes.replaceAll(' ', '%20')])
  ].flatMap((form) => [
    Buffer.from(form, 'utf8').toString('latin1'),
    Buffer.from(form, 'utf16le').toString('latin1')
  ])
}

/** The problems in one file's bytes, as words. */
export function problemsIn(bytes, texts, isProgram = false) {
  const raw = bytes.toString('latin1')
  // Latin-1 letters only: lower-casing must not change the bytes of other scripts.
  const lower = raw.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  const found = texts
    .filter(([, text]) => spellings(text).some((form) => lower.includes(form)))
    .map(([kind]) => kind)
  if (!isProgram && SECRETS.some((shape) => shape.test(raw))) found.push('a key, a token or a link')
  return [...new Set(found)]
}

const isRuntime = (name) => /^app\/(?:runtime\/node\.exe$|window\/[^/]+$)/.test(name)

/** Every problem in the finished folder; an empty list when it may be given away. */
export function checkFriendsCopy(folder, texts = ownTexts()) {
  const problems = []
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
  for (const entry of files) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    const name = relative(folder, path).split(sep).join('/')
    if (!entry.isFile() || !ALLOWED.some((shape) => shape.test(name))) {
      problems.push(`${name}: does not belong in the copy`)
      continue
    }
    for (const problem of problemsIn(readFileSync(path), texts, isRuntime(name))) {
      problems.push(`${name}: holds ${problem}`)
    }
  }
  return problems
}
