/**
 * Written before the search was changed a second time, by someone who had seen no list and no code,
 * and first tried when that work was done. With every answer they accepted; an empty list means the
 * app has nothing for it. Never used to tune the search.
 */
export const SECOND: readonly (readonly [said: string, answers: readonly string[]])[] = [
  ['go back a step', ['edit.undo', 'version-history']],
  ['put it back again', ['edit.redo']],
  ['hide this thing', ['selection.toggleVisibility']],
  ['unhide layer', ['selection.toggleVisibility', 'show.layers']],
  ['add my photo', ['place', 'show.picture-fill']],
  ['save as png', ['export-png', 'show.export']],
  ['lock background', ['selection.toggleLock']],
  ['make text larger', ['show.text-size', 'text.increase-size']],
  ['send behind', ['selection.sendToBack', 'selection.sendBackward']],
  ['split them up', ['selection.ungroup']],
  ['round corners', ['show.corners']],
  ['drop shadow', ['ask.shadow', 'show.effects']],
  ['new page', ['show.page-add', 'show.pages']],
  ['draw a star', ['tool.STAR']],
  ['see through', ['ask.see-through', 'show.opacity']],
  [
    'space evenly',
    ['selection.distributeHorizontal', 'selection.distributeVertical', 'selection.tidyUp']
  ],
  ['unbold', ['text.bold', 'text.decrease-weight']],
  ['flip sideways', ['selection.flipHorizontal']],
  ['copy the style', ['copy-properties']],
  ['share link', ['show.share']],
  ['grab a colour', ['tool.EYEDROPPER']],
  ['remove outline', ['show.outline']],
  ['cut a hole', ['selection.booleanSubtract']],
  ['leave a note', ['tool.COMMENT']],
  ['see whole design', ['view.zoomFit', 'zoom-out']],
  ['record a voiceover', []],
  ['twin this', ['selection.duplicate']],
  [
    "I moved something by accident and now it won't stop moving whenever I click near it",
    ['selection.toggleLock', 'edit.undo']
  ],
  [
    "why can't I click on this picture, it just won't let me pick it",
    ['selection.toggleLock', 'show.layers']
  ],
  [
    'my circle is hiding underneath the square and I want it on top',
    ['selection.bringToFront', 'selection.bringForward']
  ],
  [
    'I want these three things to move around together',
    ['selection.group', 'selection.frameSelection']
  ],
  ['how do I make it so clicking this button takes you to the next screen', ['show.interactions']],
  ["let me try out my app like it's real", ['play-prototype']],
  ['the writing is too squished, the lines are almost touching each other', ['show.line-spacing']],
  ['can I get rid of the white stuff behind the dog in my photo', ['picture.remove-background']],
  ['I only want to keep the middle part of this picture', ['selection.toggleMask', 'picture.crop']],
  ['I want my photo to be inside a circle', ['selection.toggleMask', 'show.picture-fill']],
  ['the background should fade from blue into purple', ['show.gradient']],
  [
    'I need to send this to my printer as a document',
    ['show.export', 'export-png', 'export-selection']
  ],
  [
    "everything got really tiny and I can barely see what I'm doing",
    ['zoom-in', 'view.zoomFit', 'view.zoomSelection', 'view.zoom100']
  ],
  ['I liked how it looked yesterday, can I get that one back', ['version-history']],
  [
    'the title needs to sit exactly in the middle of the page',
    ['ask.centre', 'arrange.align-center']
  ],
  [
    'I keep reusing this same button and want to change them all at once',
    ['selection.createComponent']
  ],
  ['stop this copy from changing whenever I edit the original one', ['selection.detachInstance']],
  ["take that blurry glow thing off, I don't want it anymore", ['show.effects', 'edit.undo']],
  ['can my friend look at this without being able to mess it up', ['show.share']],
  ['I want a whole video clip playing behind my headline with its own soundtrack editor', []],
  ['order me fifty business cards of this and mail them to my house', []],
  ['how do I put words that bend around the top of a circle', ['selection.textOnPath']],
  ['delte this', ['selection.delete']],
  ['chnage the fnot', ['show.font']],
  ['expotr as jpge', ['show.export', 'export-png', 'export-selection']],
  ['improt a logo', ['place']],
  ['rotatte it a bit', ['show.rotation']],
  ['ungruop', ['selection.ungroup']],
  ['mkae the shpae smaller', ['show.size', 'tool.SCALE']],
  ['allign to teh left', ['arrange.align-left', 'show.text-align']],
  ['renmae layr', ['selection.rename']],
  ['trun on the gird', ['view-pixel-grid', 'show.guides']],
  ['print my hologarm in 3d', []]
]
