import { invoke } from '@tauri-apps/api/core'
import { useLocalStorage } from '@vueuse/core'
import * as v from 'valibot'

import { messageStores } from '@open-pencil/vue/i18n'

import { diagnostics, type DiagnosticEvent } from '@/app/diagnostics'
import { recoverySessionStates } from '@/app/document/recovery/session'
import { startedSessionIds } from '@/app/document/recovery/session/storage'
import { toast } from '@/app/shell/ui'
import { IS_TAURI } from '@/constants'

import { copyDetailsAction } from './details'

/**
 * The sessions that crashed, read as the app launches. Recovery forgets the crashed sessions it has
 * no copies of, after a lock query of its own that is queued behind this one; a window that closes
 * meanwhile leaves the registry, so it is not taken for a crash.
 */
const crashedAtLaunch = recoverySessionStates()
  .then((states) => states.crashed)
  .catch((error: unknown) => {
    console.warn('[Errors] Could not read which sessions crashed:', error)
    return new Set<string>()
  })

/**
 * Crashed sessions already shown, so each crash is told about once. Only those still in the
 * registry are kept, as no other can be shown again.
 */
const shownSessions = useLocalStorage<string[]>('open-pencil:shown-crashes', [])

const panicSchema = v.object({
  message: v.string(),
  location: v.nullable(v.string()),
  version: v.string()
})

const runtimeErrorSchema = v.object({
  errorName: v.string(),
  message: v.nullable(v.string()),
  stack: v.nullable(v.string()),
  appSession: v.string(),
  appVersion: v.string()
})
type RuntimeError = v.InferOutput<typeof runtimeErrorSchema>

/** The last error any of the crashed sessions logged, or none. */
export function lastCrashError(
  events: readonly DiagnosticEvent[],
  crashed: ReadonlySet<string>
): RuntimeError | null {
  const errors = events.flatMap((event) => {
    if (event.name !== 'runtime.error') return []
    const parsed = v.safeParse(runtimeErrorSchema, event.attributes)
    if (!parsed.success || !crashed.has(parsed.output.appSession)) return []
    return [{ error: parsed.output, at: event.timestamp }]
  })
  return errors.toSorted((a, b) => b.at - a.at).at(0)?.error ?? null
}

/** A logged error as text to paste, as `errorDetailsText` writes a caught one. */
export function loggedErrorText(error: RuntimeError): string {
  const summary = error.message ? `${error.errorName}: ${error.message}` : error.errorName
  const stack = error.stack ?? ''
  return [`Version ${error.appVersion}`, ...(stack.startsWith(summary) ? [] : [summary]), stack]
    .join('\n')
    .trimEnd()
}

async function lastPanic() {
  if (!IS_TAURI) return null
  const answer: unknown = await invoke('take_last_panic').catch((error: unknown) => {
    console.warn('[Errors] Could not read the last crash:', error)
    return null
  })
  const parsed = v.safeParse(v.nullable(panicSchema), answer)
  return parsed.success ? parsed.output : null
}

/**
 * On launch, says what ended the last run: a desktop panic, or the last error of a window whose run
 * ended without the window closing, such as a crash or a killed process. The details stay on this
 * device; the person can copy them.
 */
export async function showLastRunCrash(): Promise<void> {
  const messages = messageStores.diagnostics.get()
  const panic = await lastPanic()
  if (panic) {
    const where = panic.location ? `\n${panic.location}` : ''
    const text = `Version ${panic.version}\npanic: ${panic.message}${where}`
    toast.error(messages.lastRunPanic, copyDetailsAction(text))
  }

  const shown = new Set(shownSessions.value)
  const crashed = new Set([...(await crashedAtLaunch)].filter((id) => !shown.has(id)))
  if (crashed.size === 0) return
  const events = await diagnostics.list()
  const registered = new Set(startedSessionIds())
  shownSessions.value = [...shown, ...crashed].filter((id) => registered.has(id))
  const last = lastCrashError(events, crashed)
  if (last) toast.error(messages.lastRunCrashed, copyDetailsAction(loggedErrorText(last)))
}
