/** Parts of the subject that are shaded as softly as a shadow, in nearly the background's colour. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { removePlainBackground } from '#core/images'

import { drawn, throughJPEG } from './draw'
import { lightPart, lostShare, type LightPart } from './light-parts'

// Drawing the pictures takes seconds, and more while other tests run beside this one.
setDefaultTimeout(30_000)

const SIZE = { width: 480, height: 400 }
const TINTS = [
  [0.8, 0.96],
  [0.65, 0.97],
  [0.88, 0.97]
] as const

/** Most that may go unasked: a few pixels along the outline, which a JPEG blurs. */
const RIM = 0.1

/** What is lost of the part, and whether a person is asked first. */
function outcome(part: LightPart, strength = 0.5) {
  const { picture, inside } = lightPart(part)
  const result = removePlainBackground(picture, { strength, holes: false })
  if (result.status !== 'done') return { asked: true, lost: 0 }
  return { asked: result.doubt !== null, lost: lostShare(result.image, inside) }
}

describe('a light, rounded part of the subject', () => {
  test.each(['ball', 'egg', 'cap'] as const)('never goes without asking: a %s', (shape) => {
    const silent: string[] = []
    for (const size of [0.06, 0.12])
      for (const edge of [1, 3])
        for (const light of TINTS)
          for (const look of [{}, { grain: 1, jpeg: 85 }]) {
            const { asked, lost } = outcome({ shape, ...SIZE, size, edge, light, ...look })
            if (!asked && lost > RIM) silent.push(`${size} ${edge} ${light} ${Object.keys(look)}`)
          }
    expect(silent).toEqual([])
  })

  test('comes back at a lower strength', () => {
    const part = { shape: 'ball', ...SIZE, size: 0.12, edge: 4, light: TINTS[0] } as const
    expect(outcome(part)).toEqual({ asked: true, lost: 1 })
    expect(outcome(part, 0.1).lost).toBeLessThan(0.02)
  })
})

test.each([3, 5])('a real shadow, blurred by %d, goes without asking', (blur) => {
  for (const jpeg of [false, true]) {
    const picture = drawn(600, 500, (brush) => {
      brush.fill('M0 0H400V200H0Z', [246, 246, 246])
      brush.blurred('M25 76C35 72 65 72 75 76C80 80 65 84 50 84C35 84 20 80 25 76Z', 0.3, blur)
      brush.fill('M40 30H62V78H40Z', [30, 30, 34])
    })
    const result = removePlainBackground(jpeg ? throughJPEG(picture, 85) : picture)
    if (result.status !== 'done') throw new Error(`Refused: ${result.reason}`)
    expect(result.doubt).toBeNull()
    expect(result.removed).toBeGreaterThan(0.9)
  }
})

test.each([
  [400, 120, 30],
  [300, 300, 40]
])(
  'refuses a one-colour button of %d by %d with see-through round corners',
  (width, height, radius) => {
    const picture = drawn(width, height, (brush) => brush.fill('M0 0H400V200H0Z', [30, 90, 200]))
    for (let index = 0; index < width * height; index++) {
      const x = (index % width) + 0.5
      const y = Math.floor(index / width) + 0.5
      const across = Math.max(radius - x, x + radius - width, 0)
      const down = Math.max(radius - y, y + radius - height, 0)
      const cover = Math.min(1, Math.max(0, radius - Math.hypot(across, down) + 0.5))
      picture.data[index * 4 + 3] = cover * 255
      if (cover === 0) picture.data.fill(0, index * 4, index * 4 + 3)
    }
    const result = removePlainBackground(picture)
    expect(result.status === 'refused' ? result.reason : result.status).toBe('empty')
  }
)
