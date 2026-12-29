import { createEventHook } from '@vueuse/core'
import { compact, countBy, partition, uniq } from 'es-toolkit'

import { FIG_PICTURES_WITHOUT_ROOM } from '@open-pencil/core/io/formats/fig'
import type { FigLeftOutValue, OnFigLeftOut } from '@open-pencil/fig'

import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

/** The document's values a save went without, as no file can hold them. */
export interface SavedWithout {
  values: readonly FigLeftOutValue[]
  /** Whether the person asked for the save; an autosave or an agent's repeats nothing. */
  byHand: boolean
}

/** Keeps what the file one document wrote last goes without, and tells it once that is saved. */
export function createLeftOutRecord() {
  let values: readonly FigLeftOutValue[] = []
  const savedWithout = createEventHook<SavedWithout>()
  return {
    onSavedWithout: savedWithout.on,
    values: () => values,
    /** Writes the document with `write`, which is given what to tell of the values it leaves out. */
    async noting<T>(write: (onLeftOut: OnFigLeftOut) => Promise<T>): Promise<T> {
      let left: readonly FigLeftOutValue[] = []
      const written = await write((told) => {
        left = told
      })
      values = left
      return written
    },
    tellSaved(byHand: boolean): void {
      if (values.length > 0) void savedWithout.trigger({ values, byHand })
    }
  }
}

/** How many names a notice lists, and how long each may be: a text layer is named after its text. */
const SHOWN_NAMES = 3
const SHOWN_NAME_LENGTH = 32

function shownName(name: string): string {
  const line = name.trim().replaceAll(/\s+/g, ' ')
  if (line.length <= SHOWN_NAME_LENGTH) return line
  // An emoji cut in half would show as a broken letter.
  const start = line.slice(0, SHOWN_NAME_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, '')
  return `${start.trimEnd()}…`
}

/** What a save that went without `values` tells the person: how many, and of which layers. */
export function savedWithoutMessage(all: readonly FigLeftOutValue[]): string {
  const messages = notificationMessages.get()
  const [pictures, values] = partition(all, ({ field }) => field === FIG_PICTURES_WITHOUT_ROOM)
  const said = compact([
    values.length > 0 && damagedMessage(values),
    pictures.length > 0 && messages.savedWithoutPictures(pictures.length)
  ])
  return said.join(' ')
}

function damagedMessage(values: readonly FigLeftOutValue[]): string {
  const messages = notificationMessages.get()
  const names = uniq(compact(values.map(({ name }) => shownName(name))))
  const said = messages.savedWithoutValues(values.length)
  if (names.length === 0) return said
  const layers = names.slice(0, SHOWN_NAMES).join(', ')
  const more = names.length - SHOWN_NAMES
  return `${said} ${
    more > 0
      ? messages.savedWithoutValuesInMore({ layers, count: more })
      : messages.savedWithoutValuesIn({ layers })
  }`
}

/**
 * Tells the person what the saves of one document go without: after every save they ask for, and
 * after any other only when it left out something no notice has told yet.
 */
export function createSavedWithoutNotice(): (saved: SavedWithout) => void {
  const told = new Map<string, number>()
  return ({ values, byHand }) => {
    const counts = Object.entries(countBy(values, ({ name, field }) => `${field} ${name}`))
    const isNew = counts.some(([value, count]) => count > (told.get(value) ?? 0))
    if (!byHand && !isNew) return
    for (const [value, count] of counts) told.set(value, Math.max(count, told.get(value) ?? 0))
    toast.warning(savedWithoutMessage(values))
  }
}
