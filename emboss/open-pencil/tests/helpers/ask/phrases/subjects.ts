/** Said about something in the design, with what answers it: never a setting of the app. */
export const ABOUT_THE_DRAWING: readonly (readonly [string, string | readonly string[]])[] = [
  ['make the button red', 'show.colour'],
  ['blue button', 'show.colour'],
  ['change button color', 'show.colour'],
  ['colour of the button', 'show.colour'],
  ['i want a green button', 'show.colour'],
  ['make the button text white', 'show.colour'],
  ['make the button bigger', 'show.size'],
  ['bigger button', 'show.size'],
  ['the button is too small', 'show.size'],
  ['make it black', 'show.colour'],
  ['make it white', 'show.colour'],
  ['make the text black', 'show.colour'],
  ['white text', 'show.colour'],
  ['the text is too dark', 'show.colour'],
  ['make the box black', 'show.colour'],
  ['make the title brighter', 'show.colour'],
  ['black background', 'show.page-colour'],
  ['make the background black', 'show.page-colour'],
  ['dark background', 'show.page-colour'],
  ['the background is too bright', 'show.page-colour'],
  ['make the page white', 'show.page-colour'],
  ['the picture is too dark', 'show.picture-look'],
  ['make the picture black and white', 'show.picture-look']
]

/** Said about the app itself, which has settings for it. */
export const ABOUT_THE_APP: readonly (readonly [string, string | readonly string[]])[] = [
  ['dark mode', 'theme-dark'],
  ['dark theme', 'theme-dark'],
  ['make the app black', 'theme-dark'],
  ['the white screen is hurting my eyes at night', 'theme-dark'],
  ['light mode', 'theme-light'],
  ['light theme', 'theme-light'],
  ['the black look is too gloomy, can it be bright', 'theme-light'],
  ['change the accent colour', 'show.app-colour'],
  ['menus are too small', 'show.app-size'],
  ['change the language', 'show.language'],
  ['preferences', 'settings']
]

/** What has happened to somebody, who wants it back. */
export const DELETED_ALREADY: readonly string[] = [
  'i deleted something',
  'i deleted a layer',
  'i removed something',
  'i deleted the wrong thing',
  'i accidentally deleted my picture',
  'my text got deleted',
  'i just erased my drawing',
  'i cut it by mistake',
  'i didnt mean to delete that',
  'i threw away my title',
  'everything was deleted'
]

/** What somebody wants gone, whatever it is. */
export const TO_DELETE: readonly string[] = [
  'delete the button',
  'remove the button',
  'delete the star',
  'delete the arrow',
  'delete the triangle',
  'remove the line',
  'remove the icon',
  'get rid of the circle',
  'delete the frame',
  'delete something',
  'delete this layer',
  'i want it deleted',
  'i want this removed'
]
