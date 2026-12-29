import { params } from '@nanostores/i18n'

/** Messages for the ready-made starts on Home. */
export const startsMessageDefaults = {
  title: 'Start something new',
  blank: 'Blank page',
  anySize: 'Any size',
  showMore: 'Show more to start from',
  showFirst: 'Back to the first ones',
  whiteboard: 'Whiteboard',
  slides: 'Slides',
  phone: 'Phone screen',
  gameMenu: 'Game menu',
  shop: 'Shop',
  inventory: 'Inventory',
  poster: 'Poster',
  thumbnail: 'Thumbnail',
  newPhone: 'New phone screen',
  newGameMenu: 'New game menu',
  newShop: 'New shop',
  newInventory: 'New inventory',
  newPoster: 'New poster',
  newThumbnail: 'New thumbnail',
  newSlides: 'New slides',
  openFailed: params('Could not open “{name}”: {error}')
} as const
