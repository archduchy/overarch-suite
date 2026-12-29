/**
 * Which version history each open document keeps, by its recovery id. A recovery copy names it,
 * since a restored document has nothing else to tell its history from another copy's.
 */
const histories = new Map<string, string>()

export function setRecoveryVersionsId(recoveryId: string, versionsId: string | null): void {
  if (versionsId === null) histories.delete(recoveryId)
  else histories.set(recoveryId, versionsId)
}

export function recoveryVersionsId(recoveryId: string): string | null {
  return histories.get(recoveryId) ?? null
}
