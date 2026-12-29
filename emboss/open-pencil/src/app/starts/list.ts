/**
 * The ready starts, in the order Home shows them. Each is `public/starts/<id>.fig` with its
 * preview `<id>.webp`, written by `bun run generate:starts`; `name` and `command` are the messages
 * that call it so on its card and in the command palette.
 */
export const STARTS = [
  { id: 'phone', name: 'phone', command: 'newPhone', size: '390 × 844' },
  { id: 'game-menu', name: 'gameMenu', command: 'newGameMenu', size: '1920 × 1080' },
  { id: 'shop', name: 'shop', command: 'newShop', size: '1920 × 1080' },
  { id: 'inventory', name: 'inventory', command: 'newInventory', size: '1920 × 1080' },
  { id: 'poster', name: 'poster', command: 'newPoster', size: 'A3' },
  { id: 'thumbnail', name: 'thumbnail', command: 'newThumbnail', size: '1280 × 720' }
] as const

export type Start = (typeof STARTS)[number]

export function startFilePath(id: Start['id']): string {
  return `/starts/${id}.fig`
}

export function startPreviewPath(id: Start['id']): string {
  return `/starts/${id}.webp`
}
