import { describe, expect, test } from 'bun:test'

import { initialSaveChoice, type SaveDestination } from '@/app/storage/save-to/model'

function bucket(id: string): SaveDestination {
  return { key: `s3/${id}`, location: { providerId: 's3-compatible', profileId: id }, label: id }
}

const own = bucket('own')
const team = bucket('team')

describe('where Save to starts', () => {
  test('the place saved to last, else the first one', () => {
    expect(initialSaveChoice([own, team], 's3/team')).toEqual({ chosen: 's3/team', ask: true })
    expect(initialSaveChoice([own, team], '')).toEqual({ chosen: 's3/own', ask: true })
    expect(initialSaveChoice([own, team], 's3/removed').chosen).toBe('s3/own')
  })

  test('saves without asking when there is one place to save to', () => {
    expect(initialSaveChoice([own], '')).toEqual({ chosen: 's3/own', ask: false })
  })
})
