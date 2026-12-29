import { expect, test } from 'bun:test'

import { effectScope, nextTick, ref } from 'vue'

import { useDialogLayer } from '@/components/ui/dialog/layer'

test('a dialog over another is raised, and the one below is covered until it closes', () => {
  const scope = effectScope()
  scope.run(() => {
    const settings = ref(false)
    const question = ref(false)
    const below = useDialogLayer(settings)
    const above = useDialogLayer(question)
    settings.value = true
    expect([below.raised.value, below.covered.value]).toEqual([false, false])
    question.value = true
    expect([above.raised.value, above.covered.value]).toEqual([true, false])
    expect([below.raised.value, below.covered.value]).toEqual([false, true])
    question.value = false
    // It leaves looking as it was, and is raised or not by where it opens next.
    expect(above.raised.value).toBe(true)
    expect(below.covered.value).toBe(false)
    settings.value = false
    question.value = true
    expect(above.raised.value).toBe(false)
  })
  scope.stop()
})

test('a dialog that takes the place of another is not raised', async () => {
  const scope = effectScope()
  const first = ref(true)
  const second = ref(false)
  const layer = scope.run(() => {
    useDialogLayer(first)
    return useDialogLayer(second)
  })
  second.value = true
  first.value = false
  await nextTick()
  expect(layer?.raised.value).toBe(false)
  scope.stop()
})
