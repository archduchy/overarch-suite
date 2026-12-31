// Emboss.exe itself, without a window: how it reads its command line, and that a link leaves it.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { makeLauncher } from '../lib/make-launcher.mjs'
import { hostileLinks, makeLink } from './hostile.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const WINDOWS = process.env.SystemRoot
// Spaces and letters outside Windows' own code page, as a friend's folder may have.
const root = join(mkdtempSync(join(tmpdir(), 'emboss-test-')), 'Zoë ひら')
let program

/** Stands in for node.exe: writes down its command line and its input. */
const STAND_IN = `
using System; using System.IO;
static class StandIn {
  static int Main() {
    string folder = AppDomain.CurrentDomain.BaseDirectory;
    string input = Console.IsInputRedirected ? new StreamReader(Console.OpenStandardInput()).ReadToEnd() : "";
    File.WriteAllText(Path.Combine(folder, "said.txt"), Environment.CommandLine + "\\n" + input + "\\n" + Environment.GetEnvironmentVariable("EMBOSS_DATA") + "\\n" + Environment.GetEnvironmentVariable("EMBOSS_ASKED_BY"));
    return Environment.GetEnvironmentVariable("STAND_IN_FAILS") == "1" ? 1 : 0;
  }
}`

before(() => {
  mkdirSync(join(root, 'app', 'lib'), { recursive: true })
  writeFileSync(join(root, 'app', 'lib', 'open.mjs'), '')
  writeFileSync(join(root, 'standin.cs'), STAND_IN)
  const csc = join(WINDOWS, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const made = spawnSync(csc, ['/nologo', '/target:winexe', '/out:node.exe', 'standin.cs'], { cwd: root, windowsHide: true })
  assert.equal(made.status, 0, String(made.stdout))
  program = makeLauncher(root, join(APP, 'icon', 'emboss-2.ico'), {
    Node: 'node.exe', Icon: '', AppId: 'Emboss.Test', AppFolder: 'app', HomeFolder: '.emboss-test'
  })
})
after(async () => {
  // Windows lets go of a program's file a moment after it ended.
  for (let tries = 1; ; tries++) {
    try {
      return rmSync(resolve(root, '..'), { recursive: true, force: true })
    } catch (error) {
      if (tries === 20) throw error
      await sleep(300)
    }
  }
})

test('it takes one whole link, or none', () => {
  const link = makeLink()
  const hostile = hostileLinks().filter((text) => text.length < 5_000)
  const cases = [
    [[], null], [['--background'], null], [['--link-stdin'], null], [['C:\\a file.fig'], null],
    [[link], link], [['--link', link], link],
    [['--link'], ''], [['--link', link, '--background'], ''], [['--link', link, link], ''], [[link, '--background'], ''],
    [['--link', '--background'], ''], [['--link', '--link-stdin'], ''],
    ...hostile.map((text) => [['--link', text], '']),
    ...hostile.filter((text) => /^emboss:/i.test(text)).map((text) => [[text], ''])
  ]
  writeFileSync(join(root, 'cases.json'), JSON.stringify(cases.map(([args]) => ({ args }))))
  const script = `
$ErrorActionPreference = 'Stop'
$read = [Reflection.Assembly]::LoadFile((Join-Path (Get-Location) 'Emboss.exe')).GetType('Launcher').GetMethod('ReadLink', [Reflection.BindingFlags]'NonPublic,Static')
$cases = [IO.File]::ReadAllText((Join-Path (Get-Location) 'cases.json')) | ConvertFrom-Json
foreach ($case in $cases) {
  $list = [string[]]@($case.args)
  $answer = $read.Invoke($null, [object[]](,$list))
  if ($null -eq $answer) { 'none' } else { "link:$answer" }
}`
  const run = spawnSync(join(WINDOWS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', script], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  const answers = run.stdout.trimEnd().split(/\r?\n/)
  assert.equal(answers.length, cases.length)
  cases.forEach(([args, wanted], i) => {
    assert.equal(answers[i], wanted === null ? 'none' : `link:${wanted}`, JSON.stringify(args).slice(0, 200))
  })
})

test('what a connector starts is never taken for the person, also with one from before 1.2.0', () => {
  // One that fails shows the person a message, but not when Claude asked.
  const env = { ...process.env, EMBOSS_DATA: join(root, 'my data'), STAND_IN_FAILS: '1', EMBOSS_ASKED_BY: 'person' }
  for (const option of ['--show', '--background']) {
    assert.equal(spawnSync(program, [option], { env, timeout: 30_000 }).status, 1)
    const said = readFileSync(join(root, 'said.txt'), 'utf8').split('\n')
    assert.equal(said[3], 'claude', option)
  }
  rmSync(join(root, 'said.txt'))
})

test('what it could not read is in the log, which a running server writes as well', () => {
  const data = join(root, 'damaged data')
  const log = join(data, 'logs', 'server.log')
  mkdirSync(join(data, 'logs'), { recursive: true })
  // Nobody can read a folder as a file.
  mkdirSync(join(data, 'browser.json'))
  const held = openSync(log, 'a')
  try {
    writeFileSync(held, 'before\n')
    const env = { ...process.env, EMBOSS_DATA: data, STAND_IN_FAILS: '1' }
    assert.equal(spawnSync(program, ['--show'], { env, timeout: 30_000 }).status, 1)
    writeFileSync(held, 'after\n')
  } finally {
    closeSync(held)
  }
  assert.match(readFileSync(log, 'utf8'), /^before\n\S+ Emboss\.exe: browser\.json could not be read: .+\nafter\n$/)
  rmSync(join(root, 'said.txt'))
})

test('the link goes on over an input, and the program Windows started ends at once', async () => {
  const link = makeLink()
  const started = Date.now()
  const env = { ...process.env, EMBOSS_DATA: join(root, 'my data') }
  const first = spawn(program, ['--link', link], { env, stdio: 'ignore' })
  assert.equal(await new Promise((done) => first.once('exit', done)), 0)
  const said = join(root, 'said.txt')
  while (!existsSync(said) && Date.now() - started < 30_000) await sleep(50)
  await sleep(200)
  const [line, input, data, askedBy] = readFileSync(said, 'utf8').split('\n')
  assert.equal(askedBy, 'person')
  assert.equal(input, link)
  assert.ok(line.endsWith(`"${join(root, 'app', 'lib', 'open.mjs')}" --window --link-stdin`), line)
  assert.equal(data, join(root, 'my data'))
  // The copy that goes on waits for a window now; its command line is one everybody may read.
  const list = spawnSync(join(WINDOWS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='Emboss.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8', windowsHide: true })
  assert.ok(!list.stdout.includes(link.slice(20, 80)))
  const waiting = list.stdout.split(/\r?\n/).filter((text) => text.includes('Emboss.exe" --link-stdin') || text.includes('Emboss.exe --link-stdin'))
  for (const text of waiting) process.kill(Number(text.split(' ')[0]))
  assert.equal(waiting.length, 1, 'one copy went on')
})
