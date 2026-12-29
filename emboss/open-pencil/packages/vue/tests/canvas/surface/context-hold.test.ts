import { expect, test } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { giveBackWebGLContext, takeBackWebGLContext } from '#vue/canvas/surface/context-hold'

/**
 * A canvas whose browser answers a context's loss and return later, as browsers do, and refuses a
 * return asked for before it said the context was lost or where the loss was not held open.
 */
function browserCanvas() {
  const events = new EventTarget()
  let lost = false
  let restorable = false
  const pending: (() => void)[] = []
  const extension = {
    loseContext() {
      if (lost) return
      lost = true
      pending.push(() => {
        const event = new Event('webglcontextlost', { cancelable: true })
        events.dispatchEvent(event)
        restorable = event.defaultPrevented
      })
    },
    restoreContext() {
      if (!lost || !restorable) {
        // The loss event's own default is known only after its listeners ran.
        pending.push(() => {
          if (restorable) restore()
        })
        return
      }
      pending.push(restore)
    }
  }
  function restore() {
    if (!lost) return
    lost = false
    restorable = false
    events.dispatchEvent(new Event('webglcontextrestored'))
  }
  const context = { isContextLost: () => lost, getExtension: () => extension }
  return {
    canvas: asDouble<HTMLCanvasElement>(
      Object.assign(events, { getContext: (type: string) => (type === 'webgl2' ? context : null) })
    ),
    holdsContext: () => !lost,
    /** Lets the browser answer everything asked of it, and what those answers ask for. */
    settle: () => {
      for (let next = pending.shift(); next; next = pending.shift()) next()
    }
  }
}

test('a hidden canvas gives its context back and draws again once the browser returns it', () => {
  const { canvas, holdsContext, settle } = browserCanvas()
  let drawn = 0
  giveBackWebGLContext(canvas)
  settle()
  expect(holdsContext()).toBe(false)

  takeBackWebGLContext(canvas, () => drawn++)
  expect(drawn).toBe(0)
  settle()
  expect(holdsContext()).toBe(true)
  expect(drawn).toBe(1)
})

test('a canvas that kept its context draws at once', () => {
  const { canvas } = browserCanvas()
  let drawn = 0
  takeBackWebGLContext(canvas, () => drawn++)
  expect(drawn).toBe(1)
})

test('a canvas shown before the browser took its context away still gets it back', () => {
  const { canvas, holdsContext, settle } = browserCanvas()
  let drawn = 0
  giveBackWebGLContext(canvas)
  takeBackWebGLContext(canvas, () => drawn++)
  settle()
  expect(holdsContext()).toBe(true)
  expect(drawn).toBe(1)
})

test('a canvas hidden again before its context returned gives it back without drawing', () => {
  const { canvas, holdsContext, settle } = browserCanvas()
  let drawn = 0
  giveBackWebGLContext(canvas)
  settle()
  takeBackWebGLContext(canvas, () => drawn++)
  giveBackWebGLContext(canvas)
  settle()
  expect(holdsContext()).toBe(false)
  expect(drawn).toBe(0)

  takeBackWebGLContext(canvas, () => drawn++)
  settle()
  expect(holdsContext()).toBe(true)
  expect(drawn).toBe(1)
})
