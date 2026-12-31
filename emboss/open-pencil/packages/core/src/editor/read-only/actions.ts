/**
 * Editor actions a read-only document still offers: reading it, selecting, moving around and
 * between pages, previewing, copying, and the canvas's own lifecycle, as Figma keeps while a
 * version is viewed. Every other action changes the document and is refused, so an action added
 * later is refused until it is listed here (`packages/core/tests/editor/read-only.test.ts`).
 */
export const READ_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  // Reads
  'acceptingParent',
  'annotationCategories',
  'acceptsChildren',
  'canArrangeNodes',
  'canAutoArrangeNodes',
  'canDistributeNodes',
  'canPushInstanceChanges',
  'canPushInstanceLayers',
  'canResetInstanceChanges',
  'canAdjustPaths',
  'canBuildShapes',
  'canPlaceTextOnPath',
  'canTypeOnPathAt',
  'canUngroupSelection',
  'canWrapSelectionInSection',
  'collectVariantOptions',
  'findVariantByValues',
  // Applies component edits already made to their instances; it makes none of its own.
  'flushComponentSync',
  'getBoundVariable',
  'getBoundVariableIds',
  'getChildren',
  'getCollection',
  'getCollectionCount',
  'getCollections',
  'getDocumentThumbnail',
  'getComponentPropertyAuthoring',
  'getComponentPropertyBindings',
  'getComponentSetPropertyDefs',
  'getComponentSetVariantConflicts',
  'getDefaultVariantForComponentSet',
  'getExposableInstances',
  'getImage',
  'getInstanceChangeKinds',
  'instanceLayerChangeKinds',
  'getInstanceComponentPropertyDefinitions',
  'getInstanceComponentPropertyValue',
  'getLayerTree',
  'getLiveNetwork',
  'getMeasurement',
  'getNode',
  'getNodeEditState',
  'getPages',
  'getSelectedNode',
  'getSelectedNodes',
  'getShownStatus',
  'getTextLink',
  'getTextSelectionStyle',
  'getTextSelectionStyles',
  'getVariable',
  'getVariableCount',
  'getVariablesByType',
  'getVariablesForCollection',
  'getVariantOptionAvailability',
  'getVariantOptions',
  'hitTestAtPoint',
  'isInteractiveEditing',
  'isPagePending',
  'isStoringShaderFrame',
  'isSyncingComponents',
  'isTopLevel',
  'layersAtPoint',
  'pageSwitchCount',
  'previewRenameSelected',
  // Recording only: what the edit runs is refused or allowed on its own.
  'asHost',
  'collapseAllLayers',
  'constrainMove',
  'recordEdit',
  'rememberDuplicate',
  'recordEditAsync',
  'resolveColorVariable',
  'resolveNumberVariable',
  'screenToCanvas',
  'selectionSpacing',
  'snapshotPage',
  'specFormatting',
  'specInsertQuery',
  'statusWorkflow',
  'validateComponentSet',
  'variantsToLoad',

  // Selection and hover
  'clearSelection',
  'enterContainer',
  'enterContainerOf',
  'exitContainers',
  'select',
  'selectAll',
  'selectAtPoint',
  'selectChildren',
  'selectInverse',
  'canSelectSame',
  'selectSame',
  'canSelectMatchingLayers',
  'selectMatchingLayers',
  'selectNextSibling',
  'selectParent',
  'selectPreviousSibling',
  'setCodeFocusNode',
  'setHoveredNode',
  'setMarquee',
  'setMeasurementMode',
  'setTool',
  'setScaleAnchor',
  'validateEnteredContainer',

  // Canvas overlays that show without changing anything
  'openAnnotation',
  'setAnnotationHover',
  'setMeasurementDraft',
  'clearDesignIssues',
  'setAutoLayoutHover',
  'setDesignIssueHighlight',
  'setDesignIssueMarkers',
  'setTextMatches',
  'setDropTarget',
  'setGuidePreview',
  'setGuideRedline',
  'setHoveredGuide',
  'setHoveredIssueMarker',
  'setLayoutInsertIndicator',
  'setRenamingLabel',
  'setRotationPreview',
  'setSelectedGuide',
  'setShapeHandleHover',
  'setSnapGuides',
  'setSnapTargets',
  'setMovePolicy',
  'setTransforming',

  // Viewport and pages
  'applyZoom',
  'getViewportSize',
  'setViewportSize',
  'getViewportChrome',
  'setViewportChrome',
  'centerOn',
  'clearPageViewports',
  'commitPageSwitch',
  'focusComponent',
  'goToMainComponent',
  'pan',
  'preparePage',
  'preparePageNodes',
  'loadPageNodes',
  'loadSavedVariants',
  'pageHoldingNode',
  'revealNodes',
  'setZoomAroundPoint',
  'switchPage',
  'switchToNextPage',
  'switchToPreviousPage',
  'viewportFollowing',
  'zoomTo100',
  'zoomToBounds',
  'zoomToFit',
  'zoomToLevel',
  'zoomToNextFrame',
  'zoomToPreviousFrame',
  'zoomToSelection',

  // Slide view
  'focusSlide',
  'focusAdjacentSlide',

  // Preview
  'leaveCanvasView',
  'framePlay',
  'playFrame',
  'resetFrame',
  'resetPlay',
  'startPlay',
  'playMotionState',
  'playTimelineTime',
  'stopFrame',
  'stopPlay',
  'toggleFrameMotion',
  'togglePlay',
  'togglePlayMotion',
  'toggleInspect',

  // Motion: watching and scrubbing a timeline; keying it changes the document
  'clearMotionPlayhead',
  'motionView',
  'pauseMotion',
  'playMotion',
  'setMotionPlayhead',

  // Presenting
  'present',
  'presentFrames',
  'presentationScene',
  'presentationTime',
  'presentNext',
  'presentPrevious',
  'presentSlide',
  'stopPresenting',
  'previewBuild',
  'stopBuildPreview',

  // Playing the prototype
  'presentPrototype',
  'prototypeScene',
  'fitPrototype',
  'prototypeViewed',
  'setPrototypeView',
  'prototypePlacement',
  'panPrototype',
  'prototypePointerMove',
  'prototypePointerDown',
  'prototypePointerUp',
  'prototypePointerLeave',
  'scrollPrototype',
  'prototypeKey',
  'prototypeClickable',
  'prototypeHotspots',
  'stepPrototype',
  'restartPrototype',
  'stopPrototype',

  // Copying out
  'copySelectionAsJSX',
  'copySelectionAsSVG',
  'copySelectionAsText',
  'prepareCopy',

  // Ending what was in progress
  'cancelGesture',
  'cancelNodePreviews',
  'exitNodeEditMode',
  'flushNudge',
  'penCancel',
  'pencilCancel',

  // Canvas, layout, and document lifecycle
  'beginInteractiveEdit',
  'dispose',
  'drawPageShaderFrames',
  'hasShaderRasterizer',
  'layOutPeerChanges',
  'loadFontsForNodes',
  'onEditorEvent',
  'refreshDocumentSettings',
  'refreshVariables',
  'releaseGraphResources',
  'removeCanvasRenderer',
  'reportPresented',
  'reportProgress',
  'reportRefusedEdit',
  'replaceGraph',
  'requestRefresh',
  'requestRender',
  'requestRepaint',
  'runLayoutForNode',
  'setCanvasKit',
  'setNavigationPhase',
  'setHostRestrictions',
  'setReadOnly',
  'setShaderRasterizer',
  'settleMeshFrames',
  'settleShaderFrames',
  'subscribeToGraph',
  'syncPeerComponents',
  'textSelectionChanged'
])

/**
 * Editor actions that reshape a path in vector edit mode, which a host that keeps layers as they
 * are (`layerEdits: 'none'`) still offers, together with undo and redo of what they did. How much
 * of the path they may change is `pathEdits`' to say.
 */
export const PATH_EDIT_ACTIONS: ReadonlySet<string> = new Set([
  'commitNodeEditChanges',
  'enterNodeEditMode',
  'nodeEditAddVertex',
  'nodeEditAlignVertices',
  'nodeEditBendClick',
  'nodeEditBendHandle',
  'nodeEditBreakAtVertex',
  'nodeEditConnectEndpoints',
  'nodeEditCutAcross',
  'nodeEditCutAt',
  'nodeEditDeleteSelected',
  'nodeEditDragWidth',
  'nodeEditLasso',
  'nodeEditPaintAt',
  'nodeEditPressWidth',
  'nodeEditPushHistory',
  'nodeEditRemoveVertex',
  'nodeEditSelectVertex',
  'nodeEditSetHandle',
  'nodeEditSetMirroring',
  'nodeEditShowTool',
  'nodeEditToolHover',
  'nodeEditWidthHover',
  'redoAction',
  'setNodeEditNetwork',
  'undoAction'
])

/**
 * Editor actions that write notes and measurements, which inspecting still offers, together with
 * undo and redo of what they did.
 */
export const INSPECT_ACTIONS: ReadonlySet<string> = new Set([
  'addAnnotation',
  'addMeasurement',
  'redoAction',
  'removeAnnotation',
  'removeMeasurement',
  'undoAction',
  'updateAnnotation',
  'updateMeasurement'
])

/**
 * Editor actions that move layers within their parents, which a host that lets layers only move
 * (`layerEdits: 'move'`) still offers, together with undo and redo of what they did. Making edits
 * together changes nothing of its own: each edit made in it is still refused or not by itself.
 */
export const MOVE_ACTIONS: ReadonlySet<string> = new Set([
  'commitMove',
  'editTogether',
  'fitEnclosingGroups',
  'nudgeSelected',
  'redoAction',
  'undoAction',
  'updateTogether'
])

/**
 * Editor actions that reorder a frame's children, which a host that lets layers only move still
 * offers to rearrange the same children, as moving a layer along an auto layout flow does.
 */
export const REORDER_ACTIONS: ReadonlySet<string> = new Set(['setChildOrder'])

/**
 * Editor actions that update any field of a layer, which a host that lets layers only move still
 * offers for a layer's position alone: a drag writes its final position through them.
 */
export const POSITION_ACTIONS: ReadonlySet<string> = new Set(['updateNode', 'updateNodeWithUndo'])
