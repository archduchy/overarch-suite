import type { RobloxPicture } from '#core/io/formats/roblox/types'

import { PICTURE_ATTRIBUTE, plainName } from './model'

/** The name of the text file with the script that fills in a screen's pictures inside Studio. */
export const FILLER_FILE = 'Fill in the pictures.txt'

/**
 * Signs that would end a string, break its line, or, as the marks for writing direction do, make
 * the script look different from what it does.
 */
const UNSAFE = /["\\\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu

/** `text` between quotes in Luau, whatever it holds. */
const quoted = (text: string) =>
  `"${text.replace(UNSAFE, (sign) =>
    sign === '"' || sign === '\\' ? `\\${sign}` : `\\u{${sign.codePointAt(0)?.toString(16)}}`
  )}"`

/**
 * A short script with a list to fill in, for whoever would rather paste every number once in
 * Studio. Its remarks are the kind that end, so it still runs when pasting joins its lines.
 */
export function fillerScript(
  screen: string,
  pictures: readonly Pick<RobloxPicture, 'name'>[],
  pictureIds?: ReadonlyMap<string, string>
): string {
  const lines = [
    '--[[',
    'FILL IN THE PICTURES INSIDE STUDIO',
    '',
    'You need this only if you do not want to use Emboss for it. Nobody has tried it in Studio',
    'yet. It changes only the pictures of this one screen. It uploads nothing.',
    '',
    'A. Insert the screen into StarterGui, and import the "pictures" folder in the Asset Manager.',
    'B. Right-click a picture in the Asset Manager and choose Copy Asset ID.',
    '   Paste the number between the quotes after its name below. Do this for each picture.',
    'C. Copy this whole text, paste it into the Command Bar in Studio, and press Enter.',
    '   The Output window says how many pictures were filled in.',
    '',
    'You can also paste the filled list into Emboss, under "Names and numbers".',
    ']]',
    '',
    'local numbers = {',
    ...pictures.map(({ name }) => `\t[${quoted(name)}] = ${quoted(pictureIds?.get(name) ?? '')},`),
    '}',
    '',
    `local screenName = ${quoted(plainName(screen, 'ScreenGui'))}`,
    'local screens = {}',
    'for _, object in ipairs(game:GetService("StarterGui"):GetChildren()) do',
    '\tif object:IsA("ScreenGui") and object.Name == screenName then',
    '\t\ttable.insert(screens, object)',
    '\tend',
    'end',
    '',
    'if #screens == 0 then',
    '\tprint("There is no screen called " .. screenName .. " in StarterGui yet.")',
    'elseif #screens > 1 then',
    '\tprint("Nothing was changed. StarterGui has " .. #screens .. " screens called " .. screenName .. ".")',
    '\tprint("Rename or delete the others, then run this again.")',
    'else',
    '\tlocal filled, missing = 0, {}',
    '\tfor _, object in ipairs(screens[1]:GetDescendants()) do',
    `\t\tlocal name = object:GetAttribute("${PICTURE_ATTRIBUTE}")`,
    '\t\tif type(name) == "string" and (object:IsA("ImageLabel") or object:IsA("ImageButton")) then',
    '\t\t\tlocal number = string.match(numbers[name] or "", "%d+")',
    '\t\t\tif number then',
    '\t\t\t\tobject.Image = "rbxassetid://" .. number',
    '\t\t\t\tfilled = filled + 1',
    '\t\t\telseif not table.find(missing, name) then',
    '\t\t\t\ttable.insert(missing, name)',
    '\t\t\tend',
    '\t\tend',
    '\tend',
    '\tprint("Pictures filled in: " .. filled)',
    '\tif #missing > 0 then',
    '\t\tprint("Still without a number: " .. table.concat(missing, ", "))',
    '\tend',
    'end'
  ]
  return `${lines.join('\r\n')}\r\n`
}
