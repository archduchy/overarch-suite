import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { removePlainBackground, type RGBAImage } from '#core/images'
import { findBackdrop } from '#core/images/background/backdrop'

import { drawn, type Pixels, type RGB } from './draw'
import { measure, passes } from './measure'
import { NEAR_COLOUR_PICTURES } from './near-colour'
import { makePicture, PICTURES } from './pictures'
import { SCENE_PICTURES } from './scenes'

// Drawing the large pictures takes seconds, and more while other tests run beside this one.
setDefaultTimeout(30_000)

/**
 * A few of the test pictures, which take a second or two. `score.ts` measures them all and prints
 * every number.
 */
function made(name: string) {
  const definition = [...PICTURES, ...NEAR_COLOUR_PICTURES, ...SCENE_PICTURES].find(
    (one) => one.name === name
  )
  return makePicture(expectDefined(definition, name))
}

function removed(picture: RGBAImage, options = { strength: 0.5, holes: false }) {
  const result = removePlainBackground(picture, options)
  if (result.status !== 'done') throw new Error(`Refused: ${result.reason}`)
  return result
}

/** A plain ground of one colour with `draw`'s shapes on it. */
function onGround(level: number, draw: Parameters<typeof drawn>[2]): Pixels {
  return drawn(120, 100, (brush) => {
    brush.fill('M0 0H200V200H0Z', [level, level, level])
    draw(brush)
  })
}

describe('removing a plain background', () => {
  test.each(['white-parcel-small', 'black-ball', 'dark-hair-white', 'lamp-mug'])(
    'cuts out %s within the marks, without asking',
    (name) => {
      const { picture, subject } = made(name)
      const { image, doubt } = removed(picture)
      expect(doubt).toBeNull()
      expect(passes(measure(image, picture, subject, false))).toBe(true)
    }
  )

  test('says so when the border is a scene, and changes nothing', () => {
    const { picture } = made('forest-person')
    const before = picture.data.slice()
    expect(removePlainBackground(picture)).toEqual({ status: 'refused', reason: 'busy' })
    expect(picture.data).toEqual(before)
  })

  test.each(['scene-mist', 'scene-dunes'])(
    'refuses %s, whose sky or water is only most of the border',
    (name) => {
      const { picture } = made(name)
      expect(removePlainBackground(picture)).toEqual({ status: 'refused', reason: 'busy' })
    }
  )

  // Small ones: the whole ones, which `score.ts` measures, take many seconds to draw.
  test.each(['scene-sunset-sea', 'scene-shop-person'])('refuses a small %s too', (name) => {
    const definition = expectDefined(
      SCENE_PICTURES.find((one) => one.name === name),
      name
    )
    const [width, height] = [definition.width / 4, definition.height / 4]
    const { picture } = makePicture({ ...definition, width, height })
    expect(removePlainBackground(picture)).toEqual({ status: 'refused', reason: 'busy' })
  })

  test('refuses a rough ground above many colours, though most of the border is that ground', () => {
    const lights: readonly RGB[] = [
      [200, 60, 40],
      [40, 160, 60],
      [220, 200, 60],
      [60, 60, 200],
      [180, 180, 190],
      [120, 40, 120]
    ]
    const { picture } = makePicture({
      name: 'rough',
      kind: 'a whole place',
      width: 160,
      height: 320,
      expected: 'refuse',
      noise: 8,
      subject: () => undefined,
      background: (x, y) => (y > 0.96 ? lights[Math.floor(x * lights.length)] : [70, 90, 120])
    })
    const { share, spread, shareOfTwo } = findBackdrop(picture)
    expect(share).toBeGreaterThan(0.72)
    expect(spread).toBeGreaterThan(6)
    expect(shareOfTwo).toBeLessThan(0.93)
    expect(removePlainBackground(picture)).toEqual({ status: 'refused', reason: 'busy' })
  })

  test.each(['plain-studio-person', 'plain-side-light-shoe', 'plain-banner-photo'])(
    'takes %s for a photo with a plain background',
    (name) => {
      expect(removePlainBackground(made(name).picture).status).toBe('done')
    }
  )

  test('asks first when the border has two colours or a pattern', () => {
    expect(removed(made('table-and-wall').picture).doubt).toBe('uneven')
    expect(removed(made('striped-wall').picture).doubt).toBe('uneven')
  })

  test.each(['white-plate-on-white', 'near-shoe-cool', 'near-mug-cream'])(
    'asks first about %s, a subject in nearly the background’s colour',
    (name) => {
      expect(removed(made(name).picture).doubt).toBe('faint')
    }
  )

  test('keeps the background inside a ring until it is asked to clear it', () => {
    const { picture, subject } = made('ring-white')
    const kept = removed(picture)
    expect(kept.holes).toBe(true)
    expect(passes(measure(kept.image, picture, subject, false))).toBe(true)
    const cleared = removed(picture, { strength: 0.5, holes: true })
    expect(passes(measure(cleared.image, picture, subject, true))).toBe(true)
  })

  test('keeps a subject that leaves the picture at its edge', () => {
    const { picture, subject } = made('two-edges-banner')
    expect(passes(measure(removed(picture).image, picture, subject, false))).toBe(true)
  })

  test('has nothing to do on a clear or an empty picture', () => {
    const clear = drawn(60, 60, (brush) => brush.fill('M30 30H70V70H30Z', [200, 40, 40]))
    expect(removePlainBackground(clear)).toEqual({ status: 'refused', reason: 'clear' })
    const empty = onGround(240, () => undefined)
    expect(removePlainBackground(empty)).toEqual({ status: 'refused', reason: 'empty' })
  })

  test('a greater strength takes more, and the same picture always gives the same result', () => {
    const picture = onGround(240, (brush) => {
      brush.fill('M30 30H60V70H30Z', [40, 60, 160])
      brush.fill('M60 30H80V70H60Z', [232, 232, 232])
    })
    const shares = [0, 0.5, 1].map((strength) => removed(picture, { strength, holes: false }))
    expect(shares[0].removed).toBeLessThan(shares[2].removed)
    expect(shares[1].removed).toBeLessThanOrEqual(shares[2].removed)
    expect(removed(picture).image.data).toEqual(removed(picture).image.data)
  })

  test('takes a picture of a single pixel or line', () => {
    for (const [width, height] of [
      [1, 1],
      [1, 40],
      [40, 1],
      [3, 2]
    ]) {
      const data = new Uint8ClampedArray(width * height * 4).fill(255)
      expect(removePlainBackground({ data, width, height }).status).toBe('refused')
    }
  })
})
