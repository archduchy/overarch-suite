/**
 * Whether the person's setup already turned guided AI setup off. Emboss's launcher says so with
 * this cookie when the file `ai-setup-off` lies beside its `config.json`.
 */
export function isAISetupSkipped(cookies: string): boolean {
  return cookies.split(';').some((cookie) => cookie.trim() === 'emboss_ai_setup=off')
}
