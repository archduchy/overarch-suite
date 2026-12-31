import type { RobloxNoteKind } from './types'

/** What an export's warnings say about each layer; the app has its own words for the dialog. */
export const ROBLOX_NOTES: Readonly<Record<RobloxNoteKind, string>> = {
  'text-as-picture': 'Text whose look Roblox text cannot have is a picture',
  'large-text-as-picture': 'Text larger than Roblox draws text is a picture',
  'no-italic': 'The Roblox font for this text has no slanted letters',
  'blend-as-picture': 'Blending is kept as it looks over what is behind the layer now',
  'picture-shrunk': 'The picture was made smaller to fit the 1024 pixels Roblox keeps',
  'hidden-left-out': 'Hidden layers are left out',
  'look-as-picture': 'The layer and its text are one picture, as Roblox has no such look',
  'in-background':
    'The layer is part of the combined background; a layer with "button" in its name stays apart'
}
