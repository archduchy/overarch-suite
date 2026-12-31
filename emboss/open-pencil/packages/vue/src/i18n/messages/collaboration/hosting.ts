import { count, params } from '@nanostores/i18n'

/** Messages for hosting a document as a board others join by its link, and for joining one. */
export const hostingMessageDefaults = {
  // The Share panel of a document that is on no board.
  hostTitle: 'Work on this together',
  hostDescription:
    'Host this board from this computer and send your friends the link. It stays online for as long as you host it.',
  hostBoard: 'Host this board',
  hostFailed: 'Hosting couldn’t start. Try again.',
  networkNote:
    'Connecting uses a public introduction service, and people on the board can see each other’s internet address. Anyone with the link can see yours, even before you let them in.',
  joinInstead: 'Join a board…',
  earlierPictures: count({
    one: '{count} layer has earlier pictures, such as its original or what a mask hides. Everyone on the board gets those too. To keep them to yourself, share a clean copy instead.',
    many: '{count} layers have earlier pictures, such as their originals or what a mask hides. Everyone on the board gets those too. To keep them to yourself, share a clean copy instead.'
  }),

  // The Share panel while hosting.
  hostingStarting: 'Going online…',
  hostingAlone: 'Hosting · Only you here',
  hostingWith: count({
    one: 'Hosting · {count} guest here',
    many: 'Hosting · {count} guests here'
  }),
  hostingUnreachable: 'Can’t reach the introduction service, so nobody new can join. Still trying.',
  peopleTitle: 'People',
  hostRole: 'Host',
  personAway: 'Reconnecting…',
  roleOf: params('What {name} can do'),
  canEdit: 'Can edit',
  canView: 'Can only view',
  removePerson: params('Remove {name}'),
  personRemoved: params('{name} was removed. The link has changed, so send the new one to others.'),
  removeTheirLayers: 'Remove what they added',
  theirLayersRemoved: params('What {name} added was removed. Undo brings it back.'),
  nothingOfTheirs: params('Nothing that {name} added is left to remove'),
  waitingTitle: 'Waiting to join',
  newcomersTitle: 'People who join',
  askBeforeJoining: 'Let each person in yourself',
  guestsKeepCopy: 'Guests may keep a copy',
  guestsKeepCopyNote:
    'When off, the board closes for guests who leave. Emboss can’t rule out copies: whoever sees a board can also copy it.',
  sizeTitle: 'Board size',
  sizeNearlyFull: params('This board is {percent}% full.'),
  sizeNearlyFullNote:
    'Once it’s full, guests can still delete and make small changes, but not add layers or pictures. Your own changes always go through.',
  sizeFull: 'This board is full.',
  sizeFullNote:
    'Guests can still delete and make small changes, but not add layers or pictures. Your own changes always go through.',
  makeRoom: 'Make room',
  makeRoomNote:
    'Loads the board again for everyone, without its earlier changes. Your undo steps stay. A voice call ends.',
  roomMade: 'The board was loaded again and has more room now.',
  stillFull: params(
    'The board was loaded again but is still {percent}% full. Delete layers or pictures you don’t need.'
  ),
  newLink: 'New link',
  newLinkNote: 'The old link stops working. People on the board stay.',
  linkChanged: 'The board has a new link. The old one no longer works.',
  stopHosting: 'Stop hosting',

  // Someone asks to come in.
  wantsToJoin: params('{name} wants to join'),
  onBoard: params('On “{board}”'),
  letIn: 'Let in',
  decline: 'Decline',

  // What happens on a hosted board.
  personJoined: params('{name} joined'),
  personLeft: params('{name} left'),
  personDropped: params('{name} lost the connection'),
  personNearFull: params('{name} has used most of their share of this board'),
  boardNearFull: 'This board is nearly full. Soon guests can’t add more layers or pictures.',
  boardNowFull: 'This board is full. Guests can’t add more layers or pictures.',
  personTooLarge: params('A change by {name} didn’t fit on this board, so it was left out'),
  cannotOpenOldVersion: params('{name} needs a newer Emboss to open a board this large'),
  cannotOpenTooLarge: params(
    'This board is too large for {name} to open. Make room or delete something, then they can try again.'
  ),
  editRefused: params('A change by {name} couldn’t be taken, and their board was reloaded'),

  // Cutting guests off.
  endTitle: 'People are on this board',
  closeDescription: count({
    one: 'Closing it ends the board for {count} guest.',
    many: 'Closing it ends the board for {count} guests.'
  }),
  stopDescription: count({
    one: 'When you stop hosting, {count} guest is disconnected.',
    many: 'When you stop hosting, {count} guests are disconnected.'
  }),
  closeAnyway: 'Close and end',
  keepHosting: 'Keep hosting',

  // Joining: the link.
  joinBoard: 'Join a board',
  joinDescription: 'Paste the link a friend sent you from their Emboss.',
  boardLink: 'Board link',
  linkPlaceholder: 'Paste the link',
  continueJoining: 'Continue',
  linkMissing: 'There’s no board link in this text.',
  linkDamaged: 'This link is incomplete. Copy the whole link again.',
  linkNewer: 'This link needs a newer Emboss. Update yours to join.',
  linkOlder: 'This link comes from an older Emboss. Ask your friend to update and send a new one.',
  linkOwn: 'This is the link to a board you’re hosting. Send it to a friend.',

  // Joining: the question, asked before anything is contacted.
  confirmTitle: 'Join this board?',
  confirmDescription:
    'It opens in a tab of its own. Your other files stay as they are, and nobody on the board can see them.',
  joinNow: 'Join',

  // Joining: on the way.
  reachingTitle: 'Connecting…',
  reachingDescription: 'Asking the introduction service for the host.',
  unreachableTitle: 'Can’t reach the introduction service',
  unreachableDescription: 'Check your internet connection. Still trying.',
  waitingForHostTitle: 'Nobody is hosting at this link right now',
  waitingForHostDescription:
    'Still trying. If your friend restarted Emboss, this link no longer works: ask for a new one.',
  foundTitle: 'Found the board',
  foundDescription: 'Connecting to the host…',
  atTheDoorTitle: 'Waiting for the host to let you in',
  atTheDoorDescription: params('They see that {name} wants to join.'),
  tryAgain: 'Try again',

  // Why a visit is over.
  endedTitle: 'You’re not on the board',
  endedBoard: params('You were on {host}’s board'),
  endDeclined: 'The host didn’t let you in.',
  endRemoved: 'The host removed you from the board.',
  endEnded: 'The host has stopped hosting this board.',
  endReplaced: 'This link no longer works. Ask the host for the new one.',
  endVersion: 'You and the host use different versions of Emboss. Update both, then try again.',
  endFull: 'The board is full. Try again when someone has left.',
  endNoConnection:
    'No direct connection to the host was possible. Some routers and company networks block it. Another network, or the same one as the host, may work.',
  endTooLarge:
    'This board is too large to open here. Once its host has made it smaller, you can try again.',
  endLimits: 'The connection was ended because more was sent than the board takes.',
  endLeft: 'You left the board.',

  // On someone else's board.
  boardOf: params('{host}’s board'),
  hostedHere: 'You’re hosting this board',
  gettingTitle: 'Opening the board…',
  gettingDescription: params('Getting it from {host}.'),
  onBoardOf: params('You’re on {host}’s board'),
  youCanEdit: params('You’re {name} here and can edit.'),
  youCanView: params('You’re {name} here and can only view.'),
  leaveBoard: 'Leave board',
  leaveKeepsCopy: 'When you leave, a copy stays open on this computer.',
  leaveKeepsNothing:
    'When you leave, the board closes here: its host asks guests not to keep copies.',
  reconnectingTitle: 'Reconnecting…',
  reconnectingDescription: 'Your changes are kept and sent when you’re back.',
  hostOfflineTitle: params('{host} is offline'),
  hostOfflineCopy: params(
    'Still trying. If {host} restarted Emboss, ask for a new link. You can leave and keep a copy.'
  ),
  hostOfflineNoCopy: params(
    'Still trying. If {host} restarted Emboss, ask for a new link. If you leave, the board closes here.'
  ),
  nowViewOnly: params('{host} changed your access: you can only view now'),
  nowViewOnlyUndone: params(
    '{host} changed your access: you can only view now. Your last change was undone.'
  ),
  nowCanEdit: params('{host} changed your access: you can edit now'),
  viewOnlyHint: params('You can only view this board. Ask {host} to let you edit.'),
  copyKept: 'This is now a copy on this computer. Save it to keep it.',

  // The host's copy replaced this one.
  reloadedRefused: 'The host’s Emboss couldn’t take that change, so the board was reloaded.',
  reloadedTooLarge:
    'The board has no room for your last change, so it was loaded again without it.',
  reloadedViewOnly: 'You can only view now. Changes you made meanwhile were not taken.',
  reloadedReplaced: params(
    '{host} loaded the board again, so it was loaded again here too. Changes you made while you were offline are not in it.'
  ),
  keepMyVersion: 'Keep my version',

  // Little or nothing more fits; one of the two about what still works follows, as it does on what was left out.
  boardRoomLow: 'This board is nearly full.',
  boardRoomGone: 'This board is full.',
  ownRoomLow: 'You’ve used most of your share of this board.',
  ownRoomGone: 'You’ve used up your share of this board.',
  stillWorks: 'Deleting and small changes still work.',
  stillWorksWithCopy: 'Deleting, small changes, and saving a copy still work.',

  // What guests can't change, taken back before the host is asked.
  heldBackLinks:
    'Guests can’t add links or shaders that open a new web address, so those were left out.',
  heldBackTooLarge: 'The board has no room for that, so it was left out.',
  heldBackPictures:
    'That picture is too large for a shared board or can’t be read, so it was left out.',
  heldBackComments: 'Only its author can change or delete a comment.',
  guestLinks: 'Only the host can add a link to a web address on this board.',
  guestLibraries: 'Only the host can turn libraries on or off or update them on this board.'
} as const
