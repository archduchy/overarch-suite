import { count, params } from '@nanostores/i18n'

export const filesMessageDefaults = {
  homeLocations: 'Locations',
  homeRecent: 'Recent',
  homeStorage: 'Storage',
  homeStorageSettings: 'Storage settings',
  importLabel: 'Import',
  importHTMLCSS: 'Import HTML/CSS',
  importHTMLCSSDescription: 'Paste HTML plus optional CSS or compiled Tailwind CSS.',
  importFailed: 'Import failed. Check the HTML and CSS, then try again.',
  importReplacesDocument: 'Import replaces the current document.',
  importing: 'Importing…',
  preparing: 'Loading…',
  preparationReading: 'Reading document',
  preparationRenderingPage: 'Running the page’s scripts',
  preparationLoadingFiles: 'Loading stylesheets and pictures',
  preparationDecoding: 'Decoding document',
  preparationStyling: 'Laying out the page',
  preparationNamingIcons: 'Naming icons',
  preparationMaterializing: 'Preparing layers',
  preparationPopulatingPage: 'Preparing page',
  preparationResolvingFonts: 'Resolving fonts',
  preparationResolvingFallbacks: 'Finalizing typography',
  preparationLayout: 'Computing layout',
  preparationDrawingShaders: 'Drawing shaders',
  preparationPreparingRender: 'Preparing canvas',
  importToCanvas: 'Import to canvas',
  openURLHeading: 'Open from URL',
  openURLDescription: 'A web page opens as layers; an image or a design file opens as it is.',
  openURLAddress: 'Address',
  openURLSubmit: 'Open',
  openURLSize: 'Window size',
  openURLSizeDesktop: 'Desktop',
  openURLSizeTablet: 'Tablet',
  openURLSizeMobile: 'Mobile',
  openURLRunScripts: 'Run the page’s scripts',
  openURLInvalid: 'Enter a web address, such as https://example.com.',
  openURLBlocked:
    'The site does not let other sites read it, so the browser cannot open it. The desktop app can.',
  openURLRefused:
    'The site refused the app’s request for this page. The desktop app may open it by loading the page with its scripts running.',
  openURLRenderRefused:
    'The site refused the app’s request for this page, and loading it in the app’s browser failed too.',
  openURLPDF: 'This address holds a PDF, which Emboss cannot open yet.',
  openURLUnsupported: 'This address holds a file Emboss cannot open.',
  newTab: 'New tab',
  home: 'Home',
  closeTab: params('Close {name}'),
  /** Under a tab's preview: "Edited 5 min. ago", "Edited yesterday", "Edited Oct 19". */
  tabEdited: params('Edited {time}'),
  unsavedChanges: 'Unsaved changes',
  saveBeforeClosing: params('Save changes to “{name}”?'),
  saveBeforeClosingDescription: 'Your changes will be discarded if you close without saving.',
  discard: 'Don’t Save',
  saveFileChanged: params('“{name}” changed on disk'),
  saveFileChangedDescription:
    'Another program changed the file after you opened it. Replacing it discards those changes. Your own changes are kept until you decide.',
  saveFileMissing: params('“{name}” is no longer there'),
  saveFileMissingDescription:
    'The file was moved or deleted after you opened it. Your changes are not saved yet.',
  saveFileReadOnly: params('“{name}” is read-only'),
  saveFileReadOnlyDescription: 'The file cannot be changed. Save your changes as another file.',
  replaceFile: 'Replace file',
  saveFileAgain: 'Save it again',
  mediaFileTooLarge: params('Couldn’t add “{name}”. The largest file you can add is {size} MB.'),
  mediaFileUnreadable: params(
    'Couldn’t add “{name}”. The file is damaged, or its video format can’t be played here.'
  ),
  clipboardImageUnavailableWeb:
    'Pasted design includes 1 image that cannot be loaded in the web app. Use the desktop app to include it.',
  clipboardImagesUnavailableWeb: params(
    'Pasted design includes {count} images that cannot be loaded in the web app. Use the desktop app to include them.'
  ),
  clipboardImageFetchFailed:
    'Failed to fetch 1 image from Figma. Check that the source file is accessible and try again.',
  clipboardImagesFetchFailed: params(
    'Failed to fetch {count} images from Figma. Check that the source file is accessible and try again.'
  ),
  mermaidPasteFailed: params('Could not read the Mermaid diagram. {error}'),
  pastedAsText: 'Pasted as text.',
  noHTMLToPasteAsLayers: 'The clipboard has no HTML to paste as layers.',
  htmlPasteEmpty: 'The HTML has nothing to show as layers.',
  htmlPasteFailed: params('Could not paste the HTML as layers. {error}'),
  recentFiles: 'Recent files',
  recentFilesDescription: 'Continue working on a design or start a new one.',
  noRecentFiles: 'No recent files yet',
  noRecentFilesDescription: 'Files you open in the desktop app will appear here.',
  noRecentFilesWorkspaceDescription: 'Files you open from a workspace will appear here.',
  noRecentDesigns: 'No recent designs',
  noRecentBoards: 'No recent boards',
  noRecentSlides: 'No recent slides',
  searchFiles: 'Search files…',
  searchRecentAndStorageFiles: 'Search recent and storage files…',
  newDesign: 'New design',
  createDesign: 'Design',
  createBoard: 'Board',
  createSlides: 'Slides',
  allFiles: 'All files',
  fileKind: 'File type',
  createIn: params('Creates it in {place}'),
  noMatchingFiles: params('No files match “{query}”.'),
  documentActions: params('Actions for {name}'),
  deleteDocument: 'Delete',
  removeFromRecent: 'Remove from recent',
  deleteDocumentConfirmation: params('Delete “{name}”?'),
  deleteDocumentDescription:
    'The document is deleted for everyone who can open it. This can’t be undone.',
  deleteDocumentFailed: params('Couldn’t delete “{name}”. Try again.'),
  saveAsPrompt: 'Save as:',
  cleanCopyTitle: 'Save a clean copy',
  cleanCopyText:
    'A new file to hand on, with only the pictures that show. This document stays as it is.',
  cleanCopyGoes: 'Not in the copy',
  cleanCopyMasks: count({
    one: 'The mask and other changeable steps of {count} layer. It looks the same.',
    many: 'The masks and other changeable steps of {count} layers. They look the same.'
  }),
  cleanCopyEarlier: count({
    one: '{count} earlier picture, such as an original or a mask',
    many: '{count} earlier pictures, such as originals and masks'
  }),
  cleanCopyParts: count({
    one: 'Any part of {count} picture that a mask or another layer hides',
    many: 'Any parts of {count} pictures that a mask or another layer hides'
  }),
  cleanCopyHidden: count({
    one: '{count} picture on a hidden layer, which is empty in the copy',
    many: '{count} pictures on hidden layers, which are empty in the copy'
  }),
  cleanCopyUnused: count({
    one: '{count} picture or video that no layer uses',
    many: '{count} pictures and videos that no layer uses'
  }),
  cleanCopyLibrary: 'The version published as a library',
  cleanCopyNothing: 'Nothing: no hidden pictures were found.',
  cleanCopyStays: 'Still in the copy',
  cleanCopyWhole: count({
    one: '{count} layer still has its whole picture, with the parts that a mask or another layer hides.',
    many: '{count} layers still have their whole pictures, with the parts that a mask or another layer hides.'
  }),
  cleanCopyCropped: 'Parts of a picture outside its frame or cut away with Crop',
  cleanCopyComments: 'Comments, and the names and texts of hidden layers',
  cleanCopyDetails: 'What a photo says about itself, such as its camera and place',
  cleanCopySave: 'Choose a file…',
  cleanCopyName: params('{name} (clean copy)'),
  cleanCopySaved: params('Saved “{name}”.'),
  cleanCopyUnchecked: count({
    one: '{count} edited picture couldn’t be checked. It may still have colors where it is see-through.',
    many: '{count} edited pictures couldn’t be checked. They may still have colors where they are see-through.'
  }),
  browserFileAPINotSupported:
    'This browser can’t save changes into the file you opened. Each save downloads a new copy instead. Everything else works.',
  preparingDocument: 'Preparing document',
  designFileType: 'Design file',
  libraryFileType: 'Library file',
  figmaFileType: 'Figma file',
  figJamFileType: 'FigJam board',
  figmaSlidesFileType: 'Figma Slides deck'
} as const
