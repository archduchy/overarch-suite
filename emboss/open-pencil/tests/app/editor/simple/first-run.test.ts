import { describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'

import * as v from 'valibot'

import { settleEditorMode } from '@/app/editor/simple/first-run'
import { openAppPreferences } from '@/app/settings/preferences/store'

import { testPath } from '#tests/helpers/paths'
import { MemoryStorage } from '#tests/helpers/storage'

// A start of the app in a process of its own takes seconds on a busy computer.
setDefaultTimeout(60_000)

const KEY = 'open-pencil:preferences:v1'

const preferencesSchema = v.looseObject({
  editor: v.object({ mode: v.string() }),
  onboarding: v.object({ aiSetup: v.string(), tour: v.string() })
})
const storedSchema = v.pipe(v.string(), v.parseJson(), preferencesSchema)

describe('the editor mode a person starts in', () => {
  test('a new person starts simple, and opening the preferences writes that at once', () => {
    const storage = new MemoryStorage()
    expect(openAppPreferences(storage).value.editor.mode).toBe('simple')
    expect(v.parse(storedSchema, storage.getItem(KEY)).editor.mode).toBe('simple')
    expect(openAppPreferences(storage).value.editor.mode).toBe('simple')
  })

  test('a person from before there were modes keeps the full editor and everything stored', () => {
    const before = { version: 1, onboarding: { aiSetup: 'done' }, chat: { later: [1] }, extra: 'x' }
    const storage = new MemoryStorage({ [KEY]: JSON.stringify(before) })
    const preferences = openAppPreferences(storage)
    expect(preferences.value.editor.mode).toBe('full')
    expect(preferences.value.onboarding).toEqual({ aiSetup: 'done', tour: 'pending' })
    expect(JSON.parse(storage.getItem(KEY) ?? '')).toEqual({ ...before, editor: { mode: 'full' } })
  })

  test('a stored mode is kept as it is', () => {
    for (const mode of ['simple', 'full'] as const) {
      const text = JSON.stringify({ editor: { mode } })
      const storage = new MemoryStorage({ [KEY]: text })
      expect(openAppPreferences(storage).value.editor.mode).toBe(mode)
      expect(storage.getItem(KEY)).toBe(text)
    }
  })

  test('a stored mode that is none of the modes counts as an earlier person', () => {
    const storage = new MemoryStorage({ [KEY]: JSON.stringify({ editor: { mode: 'expert' } }) })
    expect(settleEditorMode(storage, KEY)).toBe('full')
    expect(JSON.parse(storage.getItem(KEY) ?? '')).toEqual({ editor: { mode: 'full' } })
  })

  test('preferences that cannot be read are left alone, and belong to an earlier person', () => {
    for (const text of ['{"version":1,', '[]', 'null', '']) {
      const storage = new MemoryStorage({ [KEY]: text })
      expect(settleEditorMode(storage, KEY)).toBe('full')
      expect(storage.getItem(KEY)).toBe(text)
    }
  })

  test('a storage that takes no more still answers', () => {
    class FullStorage extends MemoryStorage {
      override setItem(): void {
        throw new DOMException('Full', 'QuotaExceededError')
      }
    }
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(settleEditorMode(new FullStorage({ [KEY]: '{}' }), KEY)).toBe('full')
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })
})

/** What an earlier version stored has no tour yet; it is written with the next change. */
const startedSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({
    editor: v.object({ mode: v.string() }),
    onboarding: v.object({ aiSetup: v.string(), tour: v.optional(v.string()) })
  })
)
const startSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    hidden: v.boolean(),
    welcomed: v.boolean(),
    storedAtOnce: startedSchema,
    stored: startedSchema,
    fromOtherTab: preferencesSchema
  })
)

/** Starts the local app's page in a process of its own: what is decided as it loads runs once. */
async function start(page: { cookies?: string; stored?: string }) {
  const child = Bun.spawn(
    [
      process.execPath,
      '--define',
      '__OPENPENCIL_LOCAL_APP__=true',
      '--preload',
      testPath('helpers/first-run/page.ts'),
      testPath('helpers/first-run/start.ts')
    ],
    {
      env: {
        ...process.env,
        FIRST_RUN_COOKIE: page.cookies ?? '',
        FIRST_RUN_STORED: page.stored ?? ''
      },
      stdout: 'pipe',
      stderr: 'inherit'
    }
  )
  return v.parse(startSchema, await new Response(child.stdout).text())
}

describe('the first start of the app', () => {
  test('preferences stored by a tab with an earlier version still have a mode and a tour', async () => {
    const { fromOtherTab } = await start({})
    expect(fromOtherTab.editor.mode).toBe('full')
    expect(fromOtherTab.onboarding).toEqual({ aiSetup: 'done', tour: 'pending' })
  })

  test('a new person stays new when an agent works without a window first', async () => {
    const hidden = await start({ cookies: 'emboss_editor=hidden' })
    expect(hidden.hidden).toBe(true)
    expect(hidden.welcomed).toBe(false)
    expect(hidden.storedAtOnce.editor.mode).toBe('simple')

    const window = await start({ stored: JSON.stringify(hidden.stored) })
    expect(window.hidden).toBe(false)
    expect(window.welcomed).toBe(true)
    expect(window.stored.editor.mode).toBe('simple')
  })

  test('an earlier person whose agent starts without a window keeps the full editor', async () => {
    const stored = JSON.stringify({ version: 1, onboarding: { aiSetup: 'done' } })
    const hidden = await start({ cookies: 'emboss_editor=hidden', stored })
    expect(hidden.storedAtOnce.editor.mode).toBe('full')
  })

  test('an installation that turned AI setup off gets no AI welcome, and keeps the tour', async () => {
    const started = await start({ cookies: 'emboss_ai_setup=off' })
    expect(started.welcomed).toBe(false)
    expect(started.stored.onboarding).toEqual({ aiSetup: 'done', tour: 'pending' })
    expect(started.stored.editor.mode).toBe('simple')
  })
})
