import { expect, test } from 'bun:test'

import { BundledFonts } from '#core/text/font/bundled'
import { FamilyFaceCatalog } from '#core/text/font/catalog'
import { standardFace } from '#core/text/font/faces'

function catalogAsking(asked: string[]): FamilyFaceCatalog {
  const bundled = new BundledFonts()
  return new FamilyFaceCatalog({
    localFonts: () => null,
    ownLocalFaces: () => null,
    webFaces: (family) => {
      asked.push(family)
      return Promise.resolve([standardFace(400, false), standardFace(700, false)])
    },
    bundledStyles: (family) => bundled.styles(family)
  })
}

test('asks no web provider about a family bundled in every weight', async () => {
  const asked: string[] = []
  expect(await catalogAsking(asked).faces('Inter')).toHaveLength(18)
  expect(asked).toEqual([])
})

test('asks about a family bundled in one weight, or not at all', async () => {
  const asked: string[] = []
  const catalog = catalogAsking(asked)
  expect(await catalog.faces('Noto Naskh Arabic')).toHaveLength(2)
  expect(await catalog.faces('Lora')).toHaveLength(2)
  expect(asked).toEqual(['Noto Naskh Arabic', 'Lora'])
})
