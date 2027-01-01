/* The words of the two Share windows (on a board: together-share.js, on the page with all boards: home.js), so that both say the same. */
export const WHERE = { internet: 'Internet', own: 'Your own address', home: 'Home network', pc: 'This PC only' };
export const LINKS = [['edit', 'Can edit', 'Draw, write, move and delete.'], ['comment', 'Can comment', 'Look and comment.'], ['view', 'Can only look', 'Look around, change nothing.']];
export const ONLY_HERE = 'These links only open on this PC.', LET_IN = 'Let others in…', WITH = 'With this link';
export const passWord = (on) => (on ? 'On. Whoever opens a link is asked for it.' : 'None. Set one, and everybody is asked for it, also the people on the board now.');
export const NEW_LINKS = { title: 'Make new links?', text: 'The links you gave out so far stop working for new people. Whoever has been on the board already can still come back.', ok: 'Make new links' };
export const LOCK_OUT = { title: 'Lock everybody out?', text: 'Everybody leaves the board, and all old links stop working. Only people you give a new link can come in.', ok: 'Lock everybody out', danger: true };
