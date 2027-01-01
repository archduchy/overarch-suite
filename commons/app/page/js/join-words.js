/* Joining somebody else's board, in words: why it did not work and what helps. For the start page and for the board page. */
export const AWAY = {
  link: 'This is not a link to a board. It looks like https://…/b/…#… Copy all of it, up to its end.',
  refused: 'This link does not work any more. Ask for a new one.',
  address: 'Boards are not opened from this kind of address. Ask for another link.',
  offline: 'Nobody answers there. Commons may be closed on the other side, or the board is not shared right now. Ask them, or try again later.',
  moved: 'This address is not there any more. Shared over the internet, a board gets a new address each time. Ask for a new link. If no other website opens either, it is your own connection.',
  tls: 'The safe connection to this address did not work, so nothing was sent. Ask for a new link.',
  slow: 'The other side answers too slowly. Try again in a moment.',
  notours: 'Something answers at this address, but it is not Commons. Check the link, or ask for a new one.',
  other: 'Commons on the other side is another version than yours, and the two do not understand each other. When both have the newest version, it works again.',
  odd: 'What came from there is not a board that Commons can show, so the connection was closed. Your own boards were not touched.',
  big: 'This board is bigger than Commons can show. Ask them to split it, or open their link in your browser.',
  hurt: 'The other side cannot read this board right now. Tell them, and try again later.',
  another: 'This link leads to another board. Join that one from your list of boards.',
  unjoined: 'This board is not in your list any more.',
  unread: 'The list of joined boards cannot be read right now. Nothing in it was changed. Start Commons again.',
  full: 'Your list of joined boards is full. Take one off first.',
  wait: 'Too many tries. Wait a minute.',
};
// The same in a few words, for the strip above a board that was open already
export const SHORT = { offline: 'The other side does not answer.', moved: 'The address of this board is gone.', tls: 'The safe connection does not work.', slow: 'The other side is too slow.', notours: 'Commons does not answer at this address any more.', busy: 'Too many people are here.', unread: 'The other side cannot read this board right now.', line: 'Commons could not start the part that fetches this board.' };
