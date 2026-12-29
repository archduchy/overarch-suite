import { count, params } from '@nanostores/i18n'

/** Messages for exporting an interface to Roblox. */
export const robloxMessageDefaults = {
  menuItem: 'Export for Roblox…',
  heading: 'Export for Roblox',
  description:
    'Makes a zip with a screen for Roblox Studio and its pictures. You upload the pictures to Roblox yourself, then fill in their numbers here.',
  screen: 'Screen',
  selectedLayer: params('{name} (selected)'),
  noScreen: 'There is no screen on this page yet. Draw a frame, or select a layer, and try again.',
  text: 'Text',
  textStays: 'Keep as text',
  textBecomesPictures: 'Turn into pictures',
  textStaysHint: 'You can change the words in Studio. Fonts Roblox lacks become similar ones.',
  textBecomesPicturesHint: 'Looks just like your design, but the words can’t change in Studio.',
  backgroundOne: 'Combined background',
  backgroundParts: 'Separate parts',
  backgroundOneHint: count({
    one: '1 picture to upload, but nothing behind your buttons can move in Studio.',
    many: '{count} pictures to upload, but nothing behind your buttons can move in Studio.'
  }),
  backgroundPartsHint: count({
    one: '1 picture to upload, and every part can move by itself.',
    many: '{count} pictures to upload, and every part can move by itself.'
  }),
  pictures: 'Pictures',
  counting: 'Counting the pictures you would upload…',
  picturesToUpload: count({
    one: '1 picture to upload to Roblox yourself.',
    many: '{count} pictures to upload to Roblox yourself.'
  }),
  pictureSize: 'Picture size',
  doubleLimited:
    'Roblox keeps at most 1024 pixels of a picture. Larger ones are made to fit, so Double sharpens only the smaller ones.',
  normalSize: 'Normal',
  doubleSize: 'Double (sharper)',
  save: 'Save zip',
  making: 'Making your screen…',
  fillIn: 'Fill in the pictures',
  failed: params('That did not work: {error}'),
  nothingShownColor: params(
    '“{layer}” shows nothing, because its color is hidden. Close this, click the eye beside the color, and export again.'
  ),
  nothingShownLayers: params(
    '“{layer}” shows nothing, because what is in it is hidden. Close this, click the closed eyes in the list of layers, and export again.'
  ),
  nothingShownEmpty: params(
    '“{layer}” shows nothing yet. Close this, give it a color or some words, and export again.'
  ),
  saved: 'Your screen is saved',
  savedHint:
    'Unpack the zip. In Studio, right-click StarterGui, choose Insert from File, and pick the .rbxmx file. Read me.txt has every step.',
  savedDownloads: 'Look for it in your Downloads folder.',
  picturesEmpty: count({
    one: 'The picture is still empty',
    many: 'The {count} pictures are still empty'
  }),
  picturesEmptyHint:
    'Roblox only shows pictures from your own Roblox account, and Emboss never uploads anything. You upload each picture with Studio, copy the number Roblox gives it, and fill the numbers in here.',
  noPictures: 'This screen needs no pictures, so it is ready to use.',
  swappedFonts: 'Fonts Roblox does not have',
  swappedFont: params('{from} becomes {to}'),
  buttonsArePictures:
    'Your buttons are pictures and words. Emboss makes nothing clickable, so add that in Studio.',
  notTried: 'Emboss could not try this file in Studio. Check that it looks right there.',
  goodToKnow: 'Good to know',
  noteTextAsPicture: params('Text saved as a picture, to keep its look: {layers}'),
  noteLargeText: params('Text too big for Roblox, saved as a picture: {layers}'),
  noteNoItalic: params('No slanted letters in Roblox’s font: {layers}'),
  noteBlend: params('Blended with what is behind it, saved as one picture: {layers}'),
  noteShrunk: params('Made smaller, because Roblox takes at most 1024 pixels: {layers}'),
  noteHidden: params('Hidden, so left out: {layers}'),
  noteLook: params('Saved as a picture, because Roblox can’t draw it: {layers}'),
  noteBackground: params(
    'Now part of the combined background: {layers}. To keep a layer apart, add the word “button” to its name and save again.'
  ),
  andMore: params('{layers} and {count} more'),
  back: 'Back',
  fillHeading: 'Fill in the pictures',
  fillDescription: 'Tell Emboss which number Roblox gave each picture.',
  stepImport:
    'In Studio, open Window > Asset Manager and import all files from the “pictures” folder. This uploads them to your Roblox account.',
  stepCopy:
    'Right-click a picture there and choose Copy Asset ID. That ID is the picture’s number.',
  stepPaste: 'Paste it below, after the picture’s name.',
  fillCount: count({
    one: 'This screen has one picture, so you do this once.',
    many: 'This screen has {count} pictures. Do step 1 once, then steps 2 and 3 for each picture.'
  }),
  fillScript:
    'Would you rather do it inside Studio? The zip also holds “Fill in the pictures.txt”, a short script with a list for the same numbers. It changes nothing when StarterGui has two screens with the same name.',
  pasted: 'Names and numbers',
  pastedExample: params('Example: {name} 123456789'),
  pastedHint:
    'Type each number after its name, or paste a whole list. Every line with a picture’s name and its number counts.',
  writeNames: 'Write the names for me',
  filled: params('{filled} of {total} pictures filled in'),
  numbersPassing:
    'Emboss cannot keep these numbers on this computer. Save the finished screen before you close this design.',
  missing: params('Still without a number: {names}'),
  unmatched: 'These lines fit no picture:',
  unmatchedHint:
    'Did you save the zip with another choice for text, background or picture size? Go back, choose the same again, and return here.',
  saveFilled: 'Save finished screen',
  savedFilled: 'Saved. Insert this file in Studio and delete the first one.'
} as const
