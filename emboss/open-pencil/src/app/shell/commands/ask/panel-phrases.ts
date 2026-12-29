import type { AskNeed } from './needs'

/** The words for one palette entry, with commas between them, and what has to be picked first. */
export interface Said {
  needs?: AskNeed
  says: string
}

/** The words for the places in the panels (`places.ts`); `phrases.ts` holds all the others. */
export const PANEL_PHRASES: Readonly<Record<string, Said>> = {
  'show.corners': {
    needs: 'layer',
    says: `round, round corners, corners, less pointy, sharp corners, corner radius, edges too
      spiky, not so sharp, round the edges, rounded edges, smooth edges`
  },
  'show.opacity': {
    needs: 'layer',
    says: `opacity, how see through, transparency amount, solid again, not see through, less
      transparent, make it solid`
  },
  'show.blend': { needs: 'layer', says: 'blend, mix with what is behind, multiply' },
  'show.colour': {
    needs: 'layer',
    says: `colour, change colour, make it red, fill with colour, paint, recolour, other colour, pick
      a different colour, another colour, paint it, paint it red, no fill, no colour, remove colour,
      remove the fill, remove background colour, empty inside, hollow, change text colour, make it
      darker, make it lighter, darker colour, lighter colour, black, white, make it black, make it
      white, black text, white text, button colour, too dark, too bright`
  },
  'show.gradient': {
    needs: 'layer',
    says: `gradient, fade from one colour to another, two colours, colour fade, blend two colours,
      rainbow, slowly turning into another colour, changes smoothly, like a sunset, remove gradient`
  },
  'show.picture-fill': {
    needs: 'layer',
    says: 'fill with a picture, picture inside a shape, picture as background of shape'
  },
  'show.picture-look': {
    needs: 'picture',
    says: `brighter picture, darker picture, black and white picture, picture too dark, picture too
      bright, contrast, photo filter, change how the picture looks`
  },
  'show.outline': {
    needs: 'layer',
    says: `outline, border, line around, thick border, border thickness, dashed line, dotted border,
      thin line, edge going round it, rim, remove border, no border, remove outline, thinner line,
      thicker line`
  },
  'show.blur': {
    needs: 'layer',
    says: 'blur, blur background, out of focus, fuzzy, frosted glass, remove blur, not blurry'
  },
  'show.effects': {
    needs: 'layer',
    says: `effects, glow, special effects, change shadow, remove shadow, no shadow, take the shadow
      off, remove the glow, turn off effects`
  },
  'show.rotation': {
    needs: 'layer',
    says: `rotate, turn, turn a bit, tilt, spin, angle, turn sideways, crooked, wonky, tip it a
      little, swivel, turn by 45 degrees, turn the picture`
  },
  'show.position': {
    needs: 'layer',
    says: `position, move to an exact place, exact position, x and y, place exactly, move up, move
      down, move left, move right, move a tiny bit`
  },
  'show.size': {
    needs: 'layer',
    says: `size, bigger, smaller, resize, width and height, wide, narrow, tall, stretch, exact size,
      wider and shorter, too big, too small, fatter, taller, make it fatter and shorter, too wide,
      too tall, longer, make it longer`
  },
  'show.padding': {
    needs: 'frame',
    says: `padding, space inside, room around the text, margin, space at the edge, squashed against
      the edge, text touches the edge`
  },
  'show.gap': {
    needs: 'frame',
    says: `gap, gap between layers, space between things, things too close together, more room between items, crammed
      together, breathing room, uneven list`
  },
  'show.clip': {
    needs: 'frame',
    says: 'clip content, hide what sticks out, cut off what is outside, things stick out'
  },
  'show.page-colour': {
    says: `background, background colour, page colour, canvas colour, colour of the page, colour of
      the whole thing, colour behind everything, change background colour, black background,
      white background, dark background, light background, black page, white page, dark page,
      background too bright, background too dark`
  },
  'show.font': {
    needs: 'text',
    says: `font, change font, typeface, handwriting font, text style, other letters, comic sans,
      nicer letters, fancy letters, different font`
  },
  'show.text-size': {
    needs: 'text',
    says: `text size, font size, bigger text, smaller text, big letters, small letters, text too
      small, cannot read text, letters too tiny, letters too small, letters too big, bigger letters,
      smaller letters`
  },
  'show.text-align': {
    needs: 'text',
    says: `centre text, text left, text right, align text, text in the middle, justify, text to the
      right side, push text to one side`
  },
  'show.line-spacing': {
    needs: 'text',
    says: `line spacing, space between lines, lines too close together, line height, lines on top of
      each other`
  },
  'show.letter-spacing': {
    needs: 'text',
    says: `letter spacing, space between letters, letters too close together, spread letters,
      letters squashed together, letters squished into each other, squished letters, space between
      words`
  },
  'show.text-case': {
    needs: 'text',
    says: `capitals, capital letters, uppercase, lowercase, shouting text, all in big letters, block
      letters`
  },
  'show.list': {
    needs: 'text',
    says: `list, bullet points, numbered list, dots in front of lines, checklist, to do list, dots
      before each line, number each line, numbers in front of lines`
  },
  'show.export': {
    needs: 'layer',
    says: `download, export, file type, export settings, high quality, pdf, save as pdf, save to my
      computer as a file`
  },
  'show.constraints': {
    needs: 'layer',
    says: 'constraints, stick to the side, what happens when the frame is resized, pin'
  },
  'show.guides': {
    needs: 'frame',
    says: 'column grid, layout grid, columns, helper lines on a frame'
  },
  'show.styles': { says: 'styles, saved colours, reuse a colour, list of colours' },
  'show.motion': {
    needs: 'layer',
    says: `animate, animation, make it move, moving picture, bounce, fade in, motion, wiggle, slide
      in, fly in, spin around on its own, make things move on their own, stop it moving by itself,
      remove animation`
  },
  'show.interactions': {
    needs: 'layer',
    says: `when clicked, click to go to another page, clickable, open another screen on click, link
      two screens, what happens on click, hover, tap to go to the next screen, button that opens
      another screen, button that goes to another page`
  },
  'show.layers': {
    says: 'layers, list of everything, list of layers, layer list, show layers, see my layers'
  },
  'show.pages': {
    says: `pages, list of pages, delete a page, remove this page, rename a page, change page name,
      move a page, page order, other pages, go to another page, switch page, open another page`
  },
  'show.page-add': {
    says: `add a page, new page, another page, one more page, second page, extra page, insert a
      page`
  },
  'show.share': {
    says: `share, share my design, share a link, send to a friend, send to someone, let someone else
      see my design, show it to a friend, someone look at my design, send a link, stop sharing`
  },
  'show.file-name': {
    says: `name of my design, rename this file, rename the design, change file name, design name,
      project name, change the title of my project`
  },
  'show.language': { says: 'language, change language, other language, translate the app' },
  'show.app-size': {
    says: `interface size, bigger menus, bigger buttons in the app, app text too small, menus
      too small, this program is too small to read, cannot read the menus, menus too big, make the
      menus smaller`
  },
  'show.app-colour': {
    says: `accent colour, colour of the app, change app colour, colour of the menus`
  },
  'show.my-name': {
    says: 'my name, change my name, my user name, name others see, wrong user name'
  }
}
