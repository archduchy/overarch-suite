import type { RobloxFontSwap } from '#core/io/formats/roblox/types'

import { FILLER_FILE } from './filler'

export interface ReadMeFacts {
  /** The model file's name. */
  model: string
  pictures: number
  /** How many of those have their Roblox id in the model file. */
  withIds: number
  swaps: readonly RobloxFontSwap[]
}

const FONT_WORDS: Readonly<Record<string, string>> = {
  BuilderSans: 'Builder Sans',
  SourceSansPro: 'Source Sans Pro',
  ComicNeueAngular: 'Comic Neue Angular'
}

/** A built-in font's name in words, as Studio lists it. */
export function fontWords(family: string): string {
  return FONT_WORDS[family] ?? family.replace(/([a-z])([A-Z0-9])/g, '$1 $2')
}

/** `Read me.txt`: how a beginner gets the screen into Studio, and what to expect. */
export function readMeText({ model, pictures, withIds, swaps }: ReadMeFacts): string {
  const waiting = pictures - withIds
  const lines = [
    'YOUR SCREEN FOR ROBLOX',
    '',
    '1. Open your game in Roblox Studio.',
    '2. In the Explorer, right-click StarterGui and choose Insert from File.',
    `3. Pick "${model}" from this folder. Your screen appears.`
  ]
  if (waiting > 0) {
    lines.push(
      '4. In Studio, open Window > Asset Manager and import all files from the "pictures" folder.',
      '5. In Emboss, choose File > Export for Roblox > Fill in the pictures, and follow the steps there.',
      '',
      'WHY ARE THE PICTURES EMPTY?',
      `This screen has ${pictures === 1 ? 'one picture' : `${pictures} pictures`}. Roblox only shows pictures that are in your own Roblox`,
      'account, and Emboss never uploads anything for you. So they stay empty until you',
      'have imported them (step 4) and filled in their numbers (step 5). Roblox checks',
      'every new picture first, so it can take a little while before you see it.',
      `Without Emboss: "${FILLER_FILE}" holds a short script that does step 5 in`,
      'Studio. Or click an empty picture in Studio, look at "Picture" under Attributes for',
      'its name, and paste its asset id into Image.'
    )
  } else if (pictures > 0) {
    lines.push('', 'The pictures are filled in. Roblox may still be checking new ones.')
  }
  lines.push(
    '',
    'GOOD TO KNOW',
    'The screen keeps its shape on every device, so there can be empty bars beside it.',
    'screen.json lists every layer with its place, size, and order, for scripts.'
  )
  if (swaps.length > 0) {
    const words = swaps.map(({ from, to }) => `${from} became ${fontWords(to)}`)
    lines.push(`Roblox does not have every font: ${words.join(', ')}.`)
  }
  lines.push(
    'Emboss made these files without trying them in Studio. Check that it looks right there.'
  )
  return `${lines.join('\r\n')}\r\n`
}
