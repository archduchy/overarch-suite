// The browser's own keys and its menu under the right mouse button, for what the page leaves to it.
// The runtime comes with a menu of its own, which is not used.
'use strict'
const { Menu, clipboard } = require('electron')

const MOST_SUGGESTIONS = 5

/** The page gets each key first; one it took is not used a second time. No bar shows this menu. */
function browserKeys({ close, hasOwnFrame = false }) {
  return Menu.buildFromTemplate([
    {
      label: 'Window',
      submenu: [
        { role: 'reload', accelerator: 'Ctrl+R' },
        { role: 'reload', accelerator: 'F5' },
        { role: 'forceReload', accelerator: 'Ctrl+Shift+R' },
        { label: 'Close', accelerator: 'Ctrl+W', click: close },
        { role: 'zoomIn', accelerator: 'Ctrl+=' },
        { role: 'zoomIn', accelerator: 'Ctrl+Plus' },
        { role: 'zoomOut', accelerator: 'Ctrl+-' },
        { role: 'resetZoom', accelerator: 'Ctrl+0' },
        // In Emboss's own window the page does this one.
        ...(hasOwnFrame ? [{ role: 'togglefullscreen', accelerator: 'F11' }] : [])
      ]
    }
  ])
}

/** Only where the page shows no menu of its own: in text fields and on selected text. */
function contextMenu(contents, { misspelledWord, dictionarySuggestions, isEditable, selectionText, linkURL, editFlags }) {
  const items = []
  if (isEditable && misspelledWord) {
    for (const word of dictionarySuggestions.slice(0, MOST_SUGGESTIONS)) {
      items.push({ label: word, click: () => contents.replaceMisspelling(word) })
    }
    items.push({
      label: 'Add to dictionary',
      click: () => contents.session.addWordToSpellCheckerDictionary(misspelledWord)
    }, { type: 'separator' })
  }
  if (/^https?:/.test(linkURL)) items.push({ label: 'Copy link address', click: () => clipboard.writeText(linkURL) })
  if (isEditable) {
    items.push(
      { role: 'undo', enabled: editFlags.canUndo },
      { role: 'redo', enabled: editFlags.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { role: 'selectAll', enabled: editFlags.canSelectAll }
    )
  } else if (selectionText.trim()) items.push({ role: 'copy' })
  return items.length > 0 ? Menu.buildFromTemplate(items) : null
}

module.exports = { browserKeys, contextMenu }
