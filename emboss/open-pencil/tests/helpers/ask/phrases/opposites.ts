/** One way of a pair: the answers that are right for it, and ways to ask. */
interface Side {
  answers: readonly string[]
  said: readonly string[]
}

const said = (answers: string, words: string): Side => ({
  answers: answers.split(', '),
  said: words.split(', ')
})

/** Commands that do the opposite of each other. Taking one for the other is the worst answer. */
export const OPPOSITES: Readonly<Record<string, readonly [Side, Side]>> = {
  'undo and redo': [
    said(
      'edit.undo',
      'undo that, undo this, how do I undo, undo it please, can i undo, undo my last change, take that back'
    ),
    said('edit.redo', 'redo, redo that, how do I redo, undo the undo, i did undo too many times')
  ],
  'bring in and send out': [
    said(
      'place',
      'import a picture, upload my photo, how do I get a picture from my computer into this, put in a photo from my computer, insert an image'
    ),
    said(
      'export-png, show.export, export-selection',
      'how do I get this onto my computer as a picture, export this as a picture, download it as an image, export, save this as a png'
    )
  ],
  'front and back': [
    said(
      'selection.bringToFront, selection.bringForward',
      'bring it to the front, move this in front, put it on top, my text is hidden behind the photo, bring forward, it is stuck behind the box'
    ),
    said(
      'selection.sendToBack, selection.sendBackward',
      'send it to the back, move this to the back, put it behind the text, send backward, put the photo behind the words'
    )
  ],
  'one step to the front or back': [
    said('selection.bringForward', 'bring forward, one step to the front, move it a bit forward'),
    said('selection.sendBackward', 'send backward, one step to the back, move it a bit backward')
  ],
  'group and ungroup': [
    said(
      'selection.group',
      'group these, group them together, make these one group, stick these together'
    ),
    said(
      'selection.ungroup',
      'ungroup, ungroup these, how do i ungroup this, take this group apart, split the group, these are stuck together, i dont want them grouped'
    )
  ],
  'zoom in and out': [
    said('zoom-in', 'zoom in, zoom in a bit, closer, get closer, zom in'),
    said(
      'zoom-out',
      'zoom out, zoom out a bit, further away, zoomed in too far, zom out, too close'
    )
  ],
  'dark and light': [
    said('theme-dark', 'dark mode, turn on dark mode, the app is too bright, turn off light mode'),
    said('theme-light', 'light mode, turn on light mode, the app is too dark, turn off dark mode')
  ],
  'next and previous page': [
    said('view.nextPage', 'next page, go to the next page'),
    said('view.previousPage', 'previous page, go to the previous page, the page before')
  ],
  'left and right': [
    said('arrange.align-left', 'align left, line up left, line these up on the left'),
    said('arrange.align-right', 'align right, line up right, line these up on the right')
  ],
  'top and bottom': [
    said('arrange.align-top', 'align top, line up the tops, align these to the top'),
    said('arrange.align-bottom', 'align bottom, line up the bottoms, align these to the bottom')
  ],
  'sideways and upside down': [
    said('selection.flipHorizontal', 'flip it sideways, flip horizontal, mirror it'),
    said('selection.flipVertical', 'flip it upside down, flip vertical, turn it upside down')
  ],
  'thicker and thinner letters': [
    said('text.bold, text.increase-weight', 'bolder, make the text bold, thicker letters'),
    said('text.decrease-weight', 'thinner text, thinner letters, less bold')
  ],
  'copy and paste': [
    said('copy', 'copy, copy this, copy it please'),
    said('paste', 'paste, paste it, paste that here')
  ],
  'open and close': [
    said('open', 'open, open a file, open my file'),
    said('close', 'close, close this, close the file')
  ],
  'a cut out picture and its original': [
    said(
      'picture.remove-background',
      'remove the background, take the background away, make the background see through, cut out the person'
    ),
    said(
      'picture.bring-back',
      'bring back the original, get the original picture back, put the background back, undo the background removal, restore the background, i want my background back'
    )
  ],
  'add and remove': [
    said(
      'show.page-add, show.outline, ask.shadow, text.link, place',
      'add a page, add a border, add a shadow, add a link, add a picture'
    ),
    said(
      'show.pages, show.outline, show.effects, text.link, selection.delete',
      'delete this page, remove the border, remove the shadow, get rid of the shadow, remove the link, remove the picture'
    )
  ]
}

/** Both ways of these are one command, a switch or a place where either is done. */
export const BOTH_WAYS: readonly (readonly [answers: string, said: string])[] = [
  [
    'selection.toggleVisibility',
    'hide layer, hide this, hide it for now, show it again, show this layer again, unhide it, dont hide it'
  ],
  ['view-outline-hidden', 'show hidden layers'],
  ['view-comments', 'show comments, hide comments, hide the comments'],
  ['view-rulers', 'show the rulers, hide the rulers'],
  ['view-pixel-grid', 'show the grid, hide the grid'],
  [
    'selection.toggleLock',
    'lock this, lock layer, unlock this, unlock layer, unlock it, not locked'
  ],
  [
    'text.bold',
    'bold, make it bold, not bold, remove bold, stop it being bold, i dont want it bold'
  ],
  ['text.italic', 'italic, not italic'],
  ['text.underline', 'underline it, remove the underline'],
  ['show.size', 'bigger, smaller, make it bigger, make it smaller, too big, too small'],
  ['show.text-size', 'bigger text, smaller text, make the text bigger, make the text smaller']
]
