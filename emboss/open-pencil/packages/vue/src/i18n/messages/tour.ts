import { params } from '@nanostores/i18n'

/** Messages for the guided tour, its offer on Home, and its entry in the Help menu. */
export const tourMessageDefaults = {
  take: 'Take the tour',
  menuItem: 'Take the Tour',
  offer: 'New here?',
  offerDetail: 'Learn the basics in two minutes.',
  offerDismiss: 'Don’t show again',
  offerDismissed: params(
    'You can still take the tour: press {search} and type “tour”, or open the Help menu in a design.'
  ),
  stopped: params(
    'The tour stopped. To take it again, press {search} and type “tour”, or open the Help menu in a design.'
  ),

  kept: params(
    'The tour stopped. “{name}” stays open, because you made something of your own in it.'
  ),

  documentName: 'My first screen',
  screen: 'My first screen',
  hello: 'Hello',
  helloChanged: 'Hi, it’s me',
  ball: 'Ball',
  button: 'Button',
  buttonWord: 'Start',

  card: 'Tour',
  step: params('Step {step} of {steps}'),
  finished: 'All done',
  stop: 'Stop the tour',
  back: 'Back',
  next: 'Next',
  skip: 'Skip this step',
  close: 'Close the tour',
  keep: 'Keep this screen',
  doIt: 'Do it for me',
  showIt: 'Show it',
  done: 'Done!',
  practice: 'This screen is only for practice and goes away after the tour.',
  keysLead: params('With the keyboard: {keys}'),
  missing: 'What this step is about is out of sight. Press Show it, or skip this step.',
  gone: 'What this step is about is gone. Take that back, or skip this step.',
  narrow: 'The tour needs a wider window. Make this one wider, or stop here.',
  narrowStart: 'The tour needs a wider window. Make this one wider and try again.',

  pickTitle: 'Pick something',
  pickText: 'Click the word “Hello”. A frame around it shows that you picked it.',
  pickKeys: params('press {tour} to reach the drawing, then {all}, then Enter.'),
  textTitle: 'Change the words',
  textText: 'Double-click “Hello” and type something else. Click beside it when you are done.',
  textKeys: params('press {tour}, then Enter, type, then Escape.'),
  colorTitle: 'Change the color',
  colorText:
    'We picked the button for you. Press its color in the panel, choose a new one, then click beside the picker.',
  colorKeys: params(
    'press {tour}, then Enter. Choose with Tab and the arrow keys, then press Escape.'
  ),
  moveTitle: 'Move something',
  moveText: 'Drag the ball to another place.',
  moveKeys: params('press {tour}, then the arrow keys.'),
  undoTitle: 'Take it back',
  undoText: params('Open the “Edit” menu and press “Undo”. The quick way: {undo}.'),
  undoButtonText: params('Press the undo button. The quick way: {undo}.'),
  undoKeyText: params('Press {undo} to take back what you did last.'),
  undone: 'What you did last is taken back.',
  undoneBall: 'The ball is back where it was.',
  undoNothing: 'There is nothing to take back yet. Drag the ball first.',
  undoNothingKeys: params('press {tour}, then an arrow key.'),
  saveTitle: 'Save it as a picture',
  saveText: 'Press “Export” in the panel. You get a picture file of the screen.',
  saveSimpleText: 'Press “Save as picture” in the panel. You get a picture file of the screen.',
  saveKeys: params('press {tour}, then Enter.'),
  endTitle: 'Those are the basics',
  endText: params('To find anything else, press {search} and type what you want to do.'),
  endAgain: 'Take the tour again any time: Help > Take the Tour.',
  endPractice: 'This practice screen goes away now, unless you keep it.',
  endKept: 'This screen stays open, because you made something of your own in it.'
} as const
