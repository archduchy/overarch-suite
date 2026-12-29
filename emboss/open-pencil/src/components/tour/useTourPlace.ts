import { useElementSize, useRafFn, useTimeoutFn } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { shallowRef, watch, type ShallowRef } from 'vue'

import type { Rect } from '@open-pencil/scene-graph/primitives'
import { SECOND_MS } from '@open-pencil/std/timing'

import {
  canComeBack,
  floatingRects,
  isInOverlay,
  layerRect,
  overlap,
  placeCard,
  targetRect,
  tourIndex,
  tourStepDone,
  tourTarget,
  tourTooNarrow,
  type CardPlace,
  type TourRun
} from '@/app/tour'

/** How wide the card is, and how wide while an open picker leaves no room for that. */
const WIDTH = 312
const NARROW = 272
/** How long a target may be away, as while a panel changes, before the card says so. */
const LOST_AFTER_MS = SECOND_MS
/** As long as the card's move from one spot to the next takes, in `src/theme/tour/card.ts`. */
const GLIDE_MS = 440

/** Whether the step's target shows, is out of sight, or was deleted. */
export type TargetState = 'shown' | 'hidden' | 'gone'

/**
 * Keeps the card beside what its step is about, and a ring around that, as the canvas moves, the
 * panel scrolls, and the window changes size. None of those tell of every change, such as a panel
 * opening, so it looks once per frame; the browser gives none while the page is hidden.
 */
export function useTourPlace(run: TourRun, card: Readonly<ShallowRef<HTMLElement | null>>) {
  const { height } = useElementSize(card, undefined, { box: 'border-box' })
  const place = shallowRef<CardPlace>()
  const width = shallowRef(WIDTH)
  const ring = shallowRef<Rect | null>(null)
  /** The ring is around something in an open menu, and lies over it. */
  const ringOver = shallowRef(false)
  const state = shallowRef<TargetState>('shown')
  const gliding = shallowRef(false)
  const glide = useTimeoutFn(() => (gliding.value = false), GLIDE_MS, { immediate: false })
  let lostAt: number | null = null

  function look(now: number) {
    const target = tourTooNarrow.value ? undefined : tourTarget()
    const rect = target ? targetRect(run.store, target) : null
    // A step that is done points at nothing any more.
    const around = tourStepDone.value ? null : rect
    if (!isEqual(ring.value, around)) ring.value = around
    ringOver.value = around !== null && target !== undefined && isInOverlay(target)
    if (target && !rect) {
      lostAt ??= now
      // Away for a moment only: the card waits where it is.
      if (now - lostAt < LOST_AFTER_MS && place.value) return
      state.value = canComeBack(run.store, target) ? 'hidden' : 'gone'
    } else {
      lostAt = null
      state.value = 'shown'
    }
    const screen = target ? layerRect(run.store, run.layers.screen) : null
    const onScreen = target !== undefined && 'layer' in target
    const floating = floatingRects()
    const placed = (cardWidth: number) => {
      const size = { width: Math.min(cardWidth, window.innerWidth - 24), height: height.value }
      const at = placeCard({
        window: { width: window.innerWidth, height: window.innerHeight },
        card: size,
        target: rect,
        around: onScreen ? screen : null,
        avoid: screen && !onScreen ? [...floating, screen] : floating,
        current: place.value?.spot
      })
      return { at, size, free: floating.every((other) => overlap({ ...at, ...size }, other) === 0) }
    }
    let best = placed(WIDTH)
    if (!best.free) {
      const narrow = placed(NARROW)
      if (narrow.free) best = narrow
    }
    width.value = best.size.width
    const next = best.at
    if (isEqual(next, place.value)) return
    if (place.value && next.spot !== place.value.spot) startGlide()
    place.value = next
  }

  function startGlide() {
    gliding.value = true
    glide.start()
  }

  watch(tourIndex, startGlide)
  useRafFn(({ timestamp }) => look(timestamp), { immediate: true })
  return { place, width, ring, ringOver, state, gliding }
}
