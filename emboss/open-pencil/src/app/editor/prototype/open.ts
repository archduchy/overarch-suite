import { shallowRef, type ShallowRef } from 'vue'

import { messageStores } from '@open-pencil/vue/i18n'

import { propertiesTab } from '@/app/ai/chat/panel'
import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

/** The interaction whose details are open: which of a layer's, by its place among them. */
export interface OpenInteraction {
  nodeId: string
  index: number
}

const openInteractions = new WeakMap<EditorStore, ShallowRef<OpenInteraction | null>>()

/**
 * The interaction whose details a document's Prototype tab shows, opened by its row in the panel
 * or by a click on its connection on the canvas.
 */
export function openInteraction(store: EditorStore): ShallowRef<OpenInteraction | null> {
  let open = openInteractions.get(store)
  if (!open) {
    open = shallowRef<OpenInteraction | null>(null)
    openInteractions.set(store, open)
  }
  return open
}

/** Whether a document's frames link into prototypes: a design's do, a deck's and a board's do not. */
export function canPrototype(store: EditorStore): boolean {
  return store.state.documentKind === 'design'
}

/** Swaps the Design and Prototype tabs, as Figma's Shift+E does. */
export function togglePrototypeTab(store: EditorStore): void {
  if (!canPrototype(store)) return
  store.state.showUI = true
  propertiesTab.value = propertiesTab.value === 'prototype' ? 'design' : 'prototype'
}

/** Plays the page's prototype from the selected frame, or from its first flow without one. */
export function playPrototype(store: EditorStore): void {
  if (canPrototype(store) && !store.presentPrototype())
    toast.info(messageStores.prototype.get().noScreens)
}
