#!/usr/bin/env node
// Renames the visible name OpenPencil to Emboss in a copy of the design app.
//
//   cd <a copy's root> && node <path to>/tools-local/rebrand.mjs [--dry] [--verbose]
//
// Only text a person or an AI reads changes. Identifiers, package names, file-format names,
// storage keys, folders other programs look for, licences, credits and code comments keep the old
// name (see KEEP). Safe to run again after every merge: a second run changes nothing. It ends with
// the old names it left in shipped code without knowing why; exit code 2 when there are any.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'

const NEW = 'Emboss'
const dry = process.argv.includes('--dry')
const verbose = process.argv.includes('--verbose')

if (!existsSync('package.json') || !readFileSync('package.json', 'utf8').includes('open-pencil')) {
  console.error('Run this from the root of a copy of the design app.')
  process.exit(1)
}

// The display name standing alone: not part of an identifier, a path or a file name. A slash
// before it opens a regular expression only after a parenthesis.
const NAME = /(?<![A-Za-z0-9_$@.-])(?<!(?<!\()\/)Open ?Pencil(?![A-Za-z0-9_$])/g

// Korean particles follow the last sound of the name: a consonant before, a vowel now.
const KOREAN = { 이: '가', 을: '를', 은: '는', 과: '와' }
const KOREAN_NAME = /Open ?Pencil([이을은과])(?![가-힣])/g

const NEVER = [
  /(^|\/)(node_modules|dist|\.cache|fixtures|[\w-]*oracles?)\//,
  /^packages\/(docs|cloud|feedback|test-support)\//,
  /^(changes|\.changeset|\.github)\//,
  /(^|\/)(AGENTS|CLAUDE|README|CHANGELOG|CONTRIBUTING|SECURITY)[^/]*\.md$/,
  /(^|\/)(LICENSE|REUSE|NOTICE|THIRD-PARTY)[^/]*$/,
  /(^|\/)package\.json$/,
  /-snapshots\//,
  // This guard names what it forbids.
  /^tests\/app\/shell\/(brand-name|private-copy)\.test\.ts$/
]

// Shipped code and text.
const SHIPPED = [
  /^index\.html$/,
  /^public\/oauth\/.*\.html$/,
  /^src\//,
  /^vite\//,
  /^packages\/[\w-]+\/src\//,
  /^packages\/mcp\/server\.json$/,
  /^packages\/vue\/example\//,
  /^desktop\/(src|swift|linux|generated)\//,
  /^desktop\/(tauri[\w.-]*\.json|Info\.plist|Cargo\.toml)$/,
  /^skills\//
]

// Tests that assert shipped text. Sample text, test fonts and test titles stay as upstream has them.
const TESTS = [
  /^tests\/(app|helpers|e2e)\//,
  /^packages\/(core|cli|mcp|drawio|design-jsx|vue)\/tests\//,
  /^packages\/dom-css\/tests\/export\/storybook\//,
  /^tools\/generate\/brand\//
]
const SAMPLE_TESTS = [
  /^tests\/e2e\/(dom-css|fonts)\//,
  /^tests\/helpers\/(dom-css|fonts)\//,
  /^packages\/core\/tests\/io\/formats\/html\//
]

const TEXT = new Set([
  '.ts', '.tsx', '.vue', '.js', '.mjs', '.json', '.md', '.html', '.css', '.rs', '.swift',
  '.toml', '.plist', '.xml', '.desktop', '.txt'
])

// Lines of shipped code that keep the name, and why.
const KEEP = [
  [/OpenPencil (Section Title|Emoji Metrics|Interface)\b/, 'font family name'],
  [/OpenPencil library definitions/, 'page name inside saved files'],
  [/Application Support\/OpenPencil|OpenPencil\/mcp\.json|DIR_NAME\w* = 'OpenPencil'/, 'folder agents find the app by'],
  [/(join|path)\(.*['"]OpenPencil['"]/, 'folder agents find the app by'],
  [/Copyright .*OpenPencil|[Bb]ased on OpenPencil|OpenPencil contributors|upstream: *'OpenPencil'/, 'credit'],
  [/^name = "OpenPencil"/, 'program file name'],
  [/'kept in OpenPencil plugin data, which claims/, 'developer note, never shown'],
  [/<icon type="stock">OpenPencil</, 'icon named after the program file']
]
const KEEP_IN_TESTS = [
  /^\s*(test|it|describe)(\.\w+)*\(/,
  /new Error\(['"`]OpenPencil/,
  /timeoutMsg:/,
  /^\s*text: /,
  /famil(y|ies)|wordWidth|brew|Get-Process OpenPencil/i,
  /The workspace is out of OpenPencil credits/
]

// Whole phrases that need more than the name swapped.
const PHRASES = [
  [
    /'Web search is not set up\. Ask the user to add an Exa key in Settings › Integrations, ' \+\r?\n\s*'or to use an OpenPencil Cloud model whose plan includes search\.'/g,
    "'Web search is not set up. Ask the user to add an Exa key in Settings › Integrations.'"
  ],
  [/<launchable type="desktop-id">OpenPencil\.desktop</g, `<launchable type="desktop-id">${NEW}.desktop<`],
  // One name in the macOS window helper's test and the native test's window.
  [/'OpenPencil Native Test'/g, `'${NEW} Native Test'`],
  [/\/usr\/share\/applications\/OpenPencil\.desktop|(?<=usr\/share\/applications\/)OpenPencil(?=\.desktop)/g, (m) => m.replace('OpenPencil', NEW)]
]
// Installer names follow the product name in desktop/tauri.conf.json.
const INSTALLERS = [
  /^tools\/release\/release-packages\/src\/native\/catalog\.ts$/,
  /^tools\/release\/release-packages\/tests\/native\/(artifacts|catalog)\.test\.ts$/
]
const INSTALLER_NAME = /(?<=['"`])OpenPencil(?=[_.-](\$|\d|app|nightly|aarch64|x64|arm64|amd64))/g

const matches = (path, patterns) => patterns.some((pattern) => pattern.test(path))

/** Whether the text before a match on its line opens a comment outside quotes. */
function insideComment(before, extension) {
  if (['.json', '.md', '.txt', '.desktop'].includes(extension)) return false
  if (['.html', '.xml', '.plist', '.vue'].includes(extension) && before.includes('<!--')) {
    return !before.slice(before.lastIndexOf('<!--')).includes('-->')
  }
  if (['.html', '.xml', '.plist'].includes(extension)) return false
  if (extension === '.toml') return /^\s*#/.test(before)
  if (/^\s*(\/\/|\/\*|\*( |$))/.test(before)) return true
  let quote = ''
  for (let i = 0; i < before.length; i++) {
    const char = before[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === '`' || (char === "'" && !/\w/.test(before[i - 1] ?? ''))) quote = char
    else if (char === '/' && (before[i + 1] === '/' || before[i + 1] === '*') && /\s|^$/.test(before[i - 1] ?? '')) return true
  }
  return false
}

const counts = new Map()
const kept = new Map()
const unknown = []
const add = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by)

function area(path) {
  const parts = path.split('/')
  return parts[0] === 'packages' ? parts.slice(0, 2).join('/') : parts[0]
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
  maxBuffer: 1 << 28
}).split('\0')

let changedFiles = 0
for (const path of new Set(files)) {
  if (!path || matches(path, NEVER) || !existsSync(path)) continue
  const installers = matches(path, INSTALLERS)
  const snap = path === 'packaging/snap/snapcraft.yaml'
  const shipped = matches(path, SHIPPED)
  // Stories and tests beside the code follow the rules for tests.
  const test = matches(path, TESTS) || (shipped && /\.(test|spec|stories)\.tsx?$/.test(path))
  if (!installers && !snap && !shipped && !test) continue
  if (matches(path, SAMPLE_TESTS)) continue
  const extension = extname(path)
  if (!snap && !TEXT.has(extension)) continue
  const source = readFileSync(path, 'utf8')
  if (!/Open ?Pencil/.test(source)) continue

  let text = source
  let replaced = 0
  const swap = (value) => (...args) => {
    replaced++
    return typeof value === 'function' ? value(args[0]) : value
  }
  for (const [pattern, value] of PHRASES) text = text.replace(pattern, swap(value))
  if (installers) text = text.replace(INSTALLER_NAME, swap(NEW))
  if (shipped || test) {
    let markup = false
    text = text
      .split('\n')
      .map((line, index) => {
        // A markup comment over several lines.
        const inMarkup = markup
        if (/\.(html|vue|xml|plist)$/.test(path)) {
          if (line.lastIndexOf('<!--') > line.lastIndexOf('-->')) markup = true
          else if (line.includes('-->')) markup = false
        }
        if (inMarkup || !/Open ?Pencil/.test(line)) return line
        if (test && KEEP_IN_TESTS.some((pattern) => pattern.test(line))) return line
        const reason = KEEP.find(([pattern]) => pattern.test(line))
        if (reason) {
          add(kept, reason[1])
          return line
        }
        const swapped = line
          .replace(KOREAN_NAME, (_, particle) => {
            replaced++
            return NEW + KOREAN[particle]
          })
          .replace(NAME, (name, offset) => {
            if (insideComment(line.slice(0, offset), extension)) return name
            replaced++
            return NEW
          })
        if (shipped && !test) {
          // Quoted text or markup that still says the old name, other than an identifier.
          for (const left of swapped.matchAll(/(?<![A-Za-z0-9_$])Open ?Pencil(?![A-Za-z0-9_$])/g)) {
            if (!insideComment(swapped.slice(0, left.index), extension))
              unknown.push(`${path}:${index + 1}: ${line.trim().slice(0, 160)}`)
          }
        }
        return swapped
      })
      .join('\n')
  }
  if (text === source) continue
  changedFiles++
  add(counts, area(path), replaced)
  if (verbose) console.log(`${String(replaced).padStart(4)}  ${path}`)
  if (!dry) writeFileSync(path, text)
}

const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
console.log(`${dry ? 'Would change' : 'Changed'} ${total} names in ${changedFiles} files.`)
for (const [key, count] of [...counts].sort()) console.log(`  ${String(count).padStart(4)}  ${key}`)
if (kept.size > 0) {
  console.log('Kept on purpose in shipped code:')
  for (const [key, count] of [...kept].sort()) console.log(`  ${String(count).padStart(4)}  ${key}`)
}
if (unknown.length > 0) {
  console.log(`Old names left that need a look (${unknown.length}):`)
  for (const line of unknown) console.log(`  ${line}`)
  process.exitCode = 2
} else console.log('No other old name left in shipped text.')
