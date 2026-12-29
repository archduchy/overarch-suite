import { expect, test } from 'bun:test'

import { homeLocation } from '@/app/home/location'

test('Home starts at Recent and shows the storage bucket once picked', () => {
  expect(homeLocation.value).toEqual({ kind: 'recent' })
  homeLocation.value = { kind: 'storage' }
  expect(homeLocation.value).toEqual({ kind: 'storage' })
  homeLocation.value = { kind: 'recent' }
})
