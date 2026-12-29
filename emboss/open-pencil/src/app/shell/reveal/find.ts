import { propertySectionActions } from '@open-pencil/vue/primitives/PropertySection'
import { testIdSelector } from '@open-pencil/vue/testing'

import type { SectionName } from '@/components/ui/panel/sections'

export interface RevealPlace {
  section?: SectionName
  testId?: string
}

/** What takes keyboard focus, in the order a section offers it. */
const FOCUSABLE = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'a[href]',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

/**
 * Whether an element takes up room on the page. Tabs kept ready in the background and panels kept
 * for later hold the same sections, without showing them.
 */
export function isShown(element: Element): boolean {
  return element.getClientRects().length > 0
}

function firstShown(root: ParentNode, selector: string): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>(selector)].find(isShown) ?? null
}

/** The collapsible sections around an element, itself included. */
function sectionsAround(element: Element) {
  const around: Element[] = []
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (propertySectionActions(at)) around.push(at)
  }
  return around
}

function openAround(element: Element): void {
  for (const section of sectionsAround(element)) propertySectionActions(section)?.open()
}

/**
 * The control or section a place names, once it shows; null while it does not. A closed section
 * on the way is opened, so asking again a moment later finds what is in it.
 */
export function findPlace({ section, testId }: RevealPlace): HTMLElement | null {
  const holder = section ? firstShown(document, `[data-section="${section}"]`) : null
  if (section && !holder) return null
  if (holder) openAround(holder)
  if (!testId) return holder
  const root = holder ?? document
  const control = firstShown(root, testIdSelector(testId))
  if (control) return control
  // Folded away: a match inside a section that shows can be brought out.
  for (const match of root.querySelectorAll(testIdSelector(testId))) {
    if (sectionsAround(match).some(isShown)) openAround(match)
  }
  return null
}

/**
 * The control or section a place names as the page shows it now, or null. Unlike `findPlace` it
 * opens nothing, so it can be asked again and again.
 */
export function shownPlace({ section, testId }: RevealPlace): HTMLElement | null {
  const holder = section ? firstShown(document, `[data-section="${section}"]`) : null
  if (section && !holder) return null
  return testId ? firstShown(holder ?? document, testIdSelector(testId)) : holder
}

/** What to focus for an element: itself, or the first control in it that shows. */
export function focusTarget(element: HTMLElement): HTMLElement | null {
  return element.matches(FOCUSABLE) ? element : firstShown(element, FOCUSABLE)
}
