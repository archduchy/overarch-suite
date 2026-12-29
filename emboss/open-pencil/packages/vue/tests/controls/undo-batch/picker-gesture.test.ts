import { expect, test } from 'bun:test'

import { effectScope } from 'vue'

import { beginTypedEdit } from '#vue/controls/undo-batch/typed-edit'
import { usePickerGesture } from '#vue/primitives/ColorPicker/gesture'

/** A picker's gesture and what it reported, in order. */
function picker() {
  const log: string[] = []
  const scope = effectScope()
  const gesture = scope.run(() =>
    usePickerGesture({
      open: () => true,
      commit: () => log.push('commit'),
      cancel: () => log.push('cancel')
    })
  )
  if (!gesture) throw new Error('Expected the gesture')
  return { log, gesture, change: (value: string) => gesture.change(() => log.push(value)) }
}

test('a value typed in a picker is one step once its field commits it', () => {
  const { log, change } = picker()
  const end = beginTypedEdit()
  change('2')
  change('25')
  end(false)
  change('tab')
  expect(log).toEqual(['2', '25', 'commit', 'tab', 'commit'])
})

test('a value the field puts back is no step', () => {
  const { log, change } = picker()
  const end = beginTypedEdit()
  change('2')
  end(true)
  expect(log).toEqual(['2', 'cancel'])
})

test('a picker closing keeps the value still being typed, once', () => {
  const { log, gesture, change } = picker()
  const end = beginTypedEdit()
  change('2')
  gesture.abort()
  end(true)
  expect(log).toEqual(['2', 'commit'])
})
