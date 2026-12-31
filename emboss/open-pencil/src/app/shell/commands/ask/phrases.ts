import { mapValues } from 'es-toolkit'

import type { AskNeed } from './needs'
import { PANEL_PHRASES, type Said } from './panel-phrases'

/**
 * The words people use, by the id of the palette entry they mean: a menu command's own id, a
 * tool (`tools.ts`), a place in the panels (`panel-phrases.ts`), or one of the commands made for
 * this search (`commands.ts`).
 *
 * Add phrases for a new command here, by its id, with commas between them. `needs` is what has to
 * be picked first. An id nothing in the palette has is left out, so phrases can come before their
 * command; `phrases.test.ts` lists those.
 */
const SAID: Record<string, Said> = {
  // Made for this search
  'ask.button': {
    says: `button, make a button, turn into a button, clickable button, button around text,
      something to click, sign up button, press here, press here thing for my website, look like a
      button, look clickable`
  },
  'ask.centre': {
    needs: 'layer',
    says: `centre, middle, put in the middle, centre on the page, move to the middle of the screen,
      middle of the page, halfway across, off to one side`
  },
  'ask.shadow': {
    needs: 'layer',
    says: `shadow, add a shadow, drop shadow, shadow behind, make it float, 3d look, hovering,
      floating above the page, lift it off the page`
  },
  'ask.see-through': {
    needs: 'layer',
    says: `see through, make it see through, transparent, half transparent, make it glass, fainter,
      faded, show what is behind, less solid, ghostly, like a ghost, see what is behind it`
  },

  ...PANEL_PHRASES,

  // Tools
  'tool.SELECT': {
    says: 'select, normal mouse, mouse arrow, pick something, pointer, move things around'
  },
  'tool.TEXT': {
    says: 'text, add text, write, type words, title, heading, add a label, put words'
  },
  'tool.RECTANGLE': {
    says: 'rectangle, square, box, draw a box, add a shape, turn into a square'
  },
  'tool.ELLIPSE': {
    says: `circle, oval, ellipse, ball, dot, draw a circle, round shape, draw a round shape, turn
      into a circle`
  },
  'tool.LINE': { says: 'line, draw a line, straight line, divider' },
  'tool.ARROW': { says: 'arrow, draw an arrow, pointing arrow, point at something' },
  'tool.POLYGON': {
    says: `triangle, polygon, hexagon, pentagon, draw a triangle, three sides, shape with three
      sides`
  },
  'tool.STAR': { says: 'star, draw a star, pointy shape, twinkle' },
  'tool.PEN': { says: 'pen, own shape, curved line, draw a custom shape, curve' },
  'tool.PENCIL': {
    says: 'pencil, draw, draw by hand, draw freely, scribble, sketch, doodle, brush'
  },
  'tool.FRAME': {
    says: `frame, new screen, artboard, phone screen, add a screen, canvas size, poster, blank page
      to draw on, page the size of a phone, phone size`
  },
  'tool.SECTION': { says: 'section, area for a group of screens' },
  'tool.HAND': {
    says: `hand, move around, look around, scroll the page, drag the view, drag the canvas, move the
      view and not my things, see another part of the page`
  },
  'tool.COMMENT': {
    says: `comment, leave a comment, leave a note, feedback, reply, say what i think, give my
      opinion, tell someone what i think, delete a comment, delete my note`
  },
  'tool.EYEDROPPER': {
    says: `eyedropper, pick a colour from the screen, copy a colour, same colour as that, colour
      picker, use a colour from a picture, grab a colour from a picture, exact same colour, match a
      colour`
  },
  'tool.SCALE': { needs: 'layer', says: 'scale, resize everything together, scale with text' },
  'tool.MEASURE': {
    says: 'measure, how far apart, measure distance, how many pixels between, distance between'
  },
  'tool.STICKY': { says: 'sticky note, post it, yellow note, sticky' },
  'tool.CONNECTOR': { says: 'connector, connect with an arrow, arrow between shapes' },
  'tool.SHAPE_WITH_TEXT': { says: 'shape with text, shape, flowchart box, box, circle' },

  // File
  new: {
    says: `new design, new file, start over, start a new drawing, blank, begin a fresh one, fresh
      start, begin again, new one, make a new one`
  },
  'new-board': {
    says: `work together, work with a friend, whiteboard, draw together, invite someone, share live,
      new board, draw at the same time, draw with my friend`
  },
  'new-tab': { says: 'new tab, another tab' },
  open: {
    says: `open, open a file, load, find my file, open my old design, open what i made last week,
      carry on with my old project`
  },
  'open-url': { says: 'open a link, open from the internet, import a website' },
  'join-board': {
    says: `join a board, join a friend, got an invite link, enter a code, got an invite, friend sent
      me an invite, sent me a code`
  },
  place: {
    says: `picture, add a picture, put a picture in, insert picture, picture from my computer,
      upload a picture, import picture, logo from my computer, holiday photo, stick a photo in,
      picture from my phone, use my own picture, import a file, insert a file`
  },
  save: {
    says: `save, save my work, keep my work, save the file, do not lose my work, lose, lose what i
      have done, save on my computer, save without closing`
  },
  'save-as': {
    says: `save as, save a copy, save with another name, save under a new name, second file with
      another name, keep the first as it was`
  },
  'save-to': { says: 'save to another place, save in another folder' },
  'save-clean-copy': {
    says: `save a clean copy, file without the originals, remove hidden parts before sharing,
      hand on a file without what is hidden, take out earlier pictures, copy for a client`
  },
  'save-version': {
    says: `save a version, remember how it is now, backup, checkpoint, snapshot, keep it as it is
      now`
  },
  'version-history': {
    says: `old versions, version history, how it was yesterday, get old version back, earlier, how
      it looked before, how it was last week, go back to yesterday`
  },
  'export-selection': { needs: 'layer', says: 'export this, export what is selected' },
  'export-png': {
    needs: 'layer',
    says: `save as picture, make a picture of this, png, jpg, download as picture, turn into a
      picture, picture to send, picture of my design, get it onto my computer as a picture, save it
      to my computer as a picture, picture on my phone`
  },
  'export-svg': { needs: 'layer', says: 'svg, save as svg, save as vector' },
  'export-pptx': { needs: 'layer', says: 'powerpoint, pptx, save as powerpoint, slides file' },
  'export-fig': { needs: 'layer', says: 'figma file, fig, send to figma' },
  'export-drawio': { needs: 'layer', says: 'drawio, save as drawio' },
  autosave: {
    says: `save by itself, autosave, save automatically, auto save, turn on auto save, turn off auto save,
      stop saving by itself, do not save automatically`
  },
  close: {
    says: `close, close this, close file, exit, quit, i am done, finished with this, shut, leave,
      close without saving, leave without saving, discard my changes`
  },
  'previous-tab': { says: 'previous tab, last tab' },
  'next-tab': { says: 'next tab, other tab, switch file' },
  settings: { says: 'settings, options, preferences, change how the app works' },

  // Edit
  'edit.undo': {
    says: `undo, go back, take back, mistake, oops, wrong, go back a step, broke it, did not mean to
      do that, did not mean that, i made a mistake, bring back what i deleted, get it back, deleted
      by accident, put it back how it was, i deleted something, i deleted a layer, i removed
      something, i cut something, i threw it away`
  },
  'edit.redo': {
    says: 'redo, do it again, undo the undo, go forward, undo too many times, undo too much'
  },
  copy: { needs: 'layer', says: 'copy, copy to clipboard' },
  cut: { needs: 'layer', says: 'cut, cut to clipboard' },
  paste: { says: 'paste, put in what i copied, paste here, put down what i copied' },
  'copy-properties': {
    needs: 'layer',
    says: `copy the look, copy style, copy formatting, same look as another, look exactly like that
      one, same colours and everything`
  },
  'paste-properties': {
    needs: 'layer',
    says: 'paste the look, paste style, give the same look, make look the same'
  },
  'paste-to-replace': { needs: 'layer', says: 'replace with what i copied, swap with copied' },
  'paste-over-selection': { needs: 'layer', says: 'paste on top of this, paste same place' },
  'selection.duplicate': {
    needs: 'layer',
    says: `duplicate, make a copy, another one, one more, the same again, two of these, twin,
      another of the same, two the same`
  },
  'selection.delete': {
    needs: 'layer',
    says: 'delete, throw away, get rid of, take away, do not want this, clear, rub out'
  },
  'selection.rename': {
    needs: 'layer',
    says: `rename, change name, give a name, new name, call it something else, call it, called
      something else`
  },
  'selection.selectAll': {
    says: `select all, select everything, pick everything, highlight everything, every single one,
      select all of it`
  },
  'selection.selectInverse': { needs: 'layer', says: 'select the others, everything but this' },
  'selection.selectSameFill': { needs: 'layer', says: 'select same colour, all with this colour' },
  'selection.selectSameFont': { needs: 'text', says: 'select same font, all with this font' },
  find: { says: 'find, search, find a word, look for text, where is' },
  'find-and-replace': {
    says: `find and replace, replace a word, change a word everywhere, swap words, same word wrong
      in many places, fix a word everywhere`
  },

  // View
  'zoom-in': { says: 'zoom in, closer, look closer, see details, magnify' },
  'zoom-out': {
    says: `zoom out, further away, see more, too close, too close up, zoomed in too far, too big on
      my screen`
  },
  'view.zoom100': { says: 'real size, normal zoom, reset zoom, actual size' },
  'view.zoomFit': {
    says: `see everything, fit on the screen, cannot find my drawing, lost, everything is gone,
      where is my design, show the whole page, show everything on the screen`
  },
  'view.zoomSelection': { needs: 'layer', says: 'zoom to this, show me this up close' },
  'view.nextPage': { says: 'next page, go to the next page, page after' },
  'view.previousPage': { says: 'previous page, page before, go to the page before' },
  'view-rulers': {
    says: 'ruler, rulers, show a ruler, measure at the edge, measuring strips, hide the rulers'
  },
  'view.toggleGuides': {
    says: 'guides, hide guides, help lines, show guides, remove guides, blue lines'
  },
  'view-pixel-grid': {
    says: `pixel grid, grid, show squares, small squares, show the grid, hide the grid, remove the
      grid, grid lines, turn off the grid, turn on the grid`
  },
  'view.toggleOutlines': { says: 'only show outlines, wireframe view' },
  'view.collapseLayers': { says: 'close all folders in the layers, tidy the layer list' },
  'view-minimap': { says: 'minimap, small map, overview map' },
  'view-comments': { says: 'show comments, hide comments, speech bubbles, hide the notes' },
  'view-design-issues': { says: 'design problems, check my design, show warnings' },
  'view-split-right': { says: 'split screen, two views side by side' },
  'view-multiplayer-cursors': { says: 'hide other mouse pointers, names of others' },
  'theme-dark': {
    says: `dark mode, dark, dark theme, black mode, black background for the app, night mode, too
      bright, hurts my eyes, white screen, turn off light mode`
  },
  'theme-light': {
    says: `light mode, light, light theme, white mode, white app, day mode, too dark, too gloomy,
      turn off dark mode, no dark mode`
  },
  'theme-auto': { says: 'theme, same as my computer, automatic dark mode' },
  'snap-objects': { says: 'snap, stop snapping, magnet, jumps when i move, snap to things' },
  'toggle-ui': {
    says: `hide menus, hide panels, full screen, panel is gone, only the drawing, sidebar gone,
      menus gone, get the panels back, where are the buttons, fullscreen, show the menu, show the
      panels`
  },
  'toggle-ai': {
    says: `ai, chat, ask claude, help me design, assistant, robot, helper, do it for me, computer
      helper`
  },
  'play-prototype': {
    says: `play, try out, test my app, present, preview, slideshow, show to others, like a real app,
      see it working`
  },
  'toggle-frame-play': { needs: 'frame', says: 'play this screen, try this screen' },
  variables: { says: 'variables, shared colours, design tokens' },
  components: { says: 'ready made parts, components, library, templates, ready made buttons' },

  // Object
  'insert-icon': {
    says: 'icon, add an icon, symbol, emoji, smiley, little house, sticker, heart, little picture'
  },
  'selection.group': {
    needs: 'layer',
    says: `group, keep together, join together, stick together, combine, move as one, glue, move
      together, treat as one`
  },
  'selection.ungroup': {
    needs: 'group',
    says: `ungroup, take apart, split group, separate, break apart, stuck together, stuck as one,
      move only one of them, remove the group, split up, pull apart, not together any more`
  },
  'selection.frameSelection': { needs: 'layer', says: 'put in a frame, frame around this' },
  'selection.wrapInAutoLayout': {
    needs: 'layer',
    says: `auto layout, stack, put in a row, put in a column, arrange by itself, row that sorts
      itself, line up by itself when i add more`
  },
  'selection.toggleMask': {
    needs: 'layer',
    says: `mask, cut into a shape, picture in a circle, cut out shape from picture, show only part,
      crop into a shape, crop into a circle`
  },
  'selection.toggleClip': {
    needs: 'layer',
    says: `clip to the layer below, clipping, only on the layer under it, keep inside the layer below,
      only show it inside the layer below,
      shadow only on the picture below, color only the layer below, stop clipping, release the clip`
  },
  'selection.toggleVisibility': {
    needs: 'layer',
    says: `hide, show, make invisible, show again, visible, gone for now, only for now, unhide, show
      this layer again, hide this layer`
  },
  'selection.toggleLock': {
    needs: 'layer',
    says: `lock, unlock, stop moving, cannot move this, keep in place, protect, freeze, pin down,
      keep dragging it by accident, moves by accident, stop it being locked, not locked`
  },
  'selection.flipHorizontal': {
    needs: 'layer',
    says: `mirror, flip, flip sideways, face the other way, turn around, reflect, opposite
      direction, look the other way, other direction`
  },
  'selection.flipVertical': {
    needs: 'layer',
    says: 'upside down, flip upside down, on its head, reflection in water'
  },
  'selection.booleanUnion': {
    needs: 'layers',
    says: 'merge shapes, melt together, one shape, join shapes, join two shapes, blob'
  },
  'selection.booleanSubtract': {
    needs: 'layers',
    says: `cut a hole, punch a hole, cut one shape out of another, subtract shapes, donut, take the
      middle out, hole in the middle`
  },
  'selection.booleanIntersect': { needs: 'layers', says: 'only where they overlap, overlap' },
  'selection.createComponent': {
    needs: 'layer',
    says: 'component, reuse this, use this many times, make it reusable'
  },
  'selection.detachInstance': { needs: 'copy', says: 'detach, stop following the original' },
  'selection.outlineStroke': { needs: 'layer', says: 'turn line into a shape' },
  'selection.textOnPath': {
    needs: 'layer',
    says: 'curved text, text on a circle, bend text, text in a curve, text round a badge'
  },
  'selection.bringToFront': {
    needs: 'layer',
    says: `to the front, on top, put on top, in front, above everything, hidden underneath, covered
      by something, the text is behind the picture, picture covers my title, something is covering
      it, hiding behind, move to the front, over the text, not behind, stuck behind`
  },
  'selection.sendToBack': {
    needs: 'layer',
    says: `to the back, behind, move behind, at the bottom, under everything, it covers something,
      in the way of the text, move to the back, behind the text, behind the picture, send behind`
  },
  'selection.bringForward': { needs: 'layer', says: 'one step to the front, a bit forward' },
  'selection.sendBackward': { needs: 'layer', says: 'one step to the back, a bit backward' },

  // Text
  'text.bold': {
    needs: 'text',
    says: `bold, thick text, fat letters, strong text, darker text, chunky text, fatter, not bold,
      remove bold, unbold, stop it being bold`
  },
  'text.increase-weight': { needs: 'text', says: 'bolder, a bit bolder, thicker letters' },
  'text.decrease-weight': {
    needs: 'text',
    says: 'thinner text, thinner letters, less bold, lighter letters'
  },
  'text.italic': {
    needs: 'text',
    says: `italic, slanted text, leaning letters, cursive, lean to the side, text at an angle, not
      italic, remove italic, straight letters`
  },
  'text.underline': { needs: 'text', says: 'underline, line under text, remove underline' },
  'text.strikethrough': {
    needs: 'text',
    says: `strikethrough, cross out text, line through text, strike out, line through the price, old
      price`
  },
  'text.link': {
    needs: 'text',
    says: `link, add a link, link on text, web address, website link, url, open a web page from
      text, click text to open a web page, remove link, unlink`
  },
  'text.spell-check': { says: 'spelling, check spelling, spell check, red lines under words' },

  // Arrange
  'arrange.align-left': { needs: 'aligned', says: 'align left, line up left, to the left side' },
  'arrange.align-center': { needs: 'aligned', says: 'line up middle, centre under each other' },
  'arrange.align-right': {
    needs: 'aligned',
    says: 'align right, line up right, to the right side'
  },
  'arrange.align-top': {
    needs: 'aligned',
    says: 'align top, line up top, same height on the page, tops level, same top'
  },
  'arrange.align-middle': { needs: 'aligned', says: 'line up middle in a row' },
  'arrange.align-bottom': { needs: 'aligned', says: 'align bottom, line up bottom' },
  'selection.distributeHorizontal': {
    needs: 'three-layers',
    says: `same space between, space evenly, spread out evenly, equal gaps, even spacing, uneven
      space between, gaps uneven`
  },
  'selection.distributeVertical': {
    needs: 'three-layers',
    says: 'same space above and below, space evenly up and down'
  },
  'selection.tidyUp': {
    needs: 'layers',
    says: `tidy, tidy up, neat, clean up, messy, line everything up, organise, in a grid, jumble,
      sort it out, all over the place`
  },

  // Help
  'help-shortcuts': { says: 'keyboard shortcuts, keyboard keys, which keys, hotkeys, shortcuts' },
  'tour.start': {
    says: `help, tutorial, how does this work, learn, tour, show me around, never used this before,
      stuck, beginner, what can i do here`
  },
  'open-tour': { says: 'example, example file, sample, sample file, demo, show me an example' },

  // Pictures
  'picture.edit': {
    needs: 'picture',
    says: 'edit picture, edit the pixels, paint on the picture, brush, eraser, retouch, magic wand, lasso'
  },
  'picture.new-empty': {
    says: 'new empty picture, blank picture, new drawing, start a picture to paint on'
  },
  'picture.turn-into': {
    needs: 'layer',
    says: 'turn into pixels, turn layers into one picture, rasterize, merge into a picture'
  },
  'picture.crop': { needs: 'picture', says: 'crop, cut off the edges, trim picture' },
  'picture.remove-background': {
    needs: 'picture',
    says: `remove background, take the background away, cut out the person, cut out picture, no
      background, transparent background, see through background, make background transparent`
  },
  'show.picture-replace': {
    needs: 'picture',
    says: 'replace the picture, swap the picture, other picture, a different picture, change the picture'
  },
  'picture.bring-back': {
    needs: 'picture',
    says: `bring back the original, get the original picture back, undo the background removal, put
      the background back, restore the photo`
  },

  'export-roblox': {
    says: `roblox, send to roblox, use in my roblox game, export to roblox studio, make a roblox gui,
      roblox ui, roblox screen, rbxmx`
  },

  // Commands other parts of the app bring; left out until they are there
  'simple-mode': {
    says: `simple mode, too many buttons, too complicated, make it easier, fewer buttons, hide the
      extra tools`
  },
  'editor.show-everything': {
    says: 'show everything, full editor, more tools, where are the other options, advanced'
  }
}

export interface AskPhrases {
  /** What has to be picked before it can be used. */
  needs?: AskNeed
  says: readonly string[]
}

export const PHRASES: Readonly<Partial<Record<string, AskPhrases>>> = mapValues(
  SAID,
  ({ needs, says }) => ({ needs, says: says.split(',').map((said) => said.trim()) })
)
