// RETIRE WHEN: supported upgrades and backup restores can no longer contain
// hidden_chat_ids. The Host converts these settings on read and drops the old
// field on the next successful UI preference write. Remove this function, the
// product-data method, the display preferences read/write calls and the legacy tests together.
export function migrateHiddenMessageEntries(
  ui: Record<string, unknown>,
  readCharacterId: (conversationId: string) => string
): Record<string, unknown> {
  if (!Object.hasOwn(ui, 'hidden_chat_ids')) return ui
  const { hidden_chat_ids: legacyIds, ...current } = ui
  if (Object.hasOwn(current, 'hidden_message_character_ids') || !Array.isArray(legacyIds)) return current

  const conversationIds = new Set(legacyIds.filter(id => typeof id === 'string').map(id => id.trim()).filter(Boolean))
  const characterIds = new Set<string>()
  for (const conversationId of conversationIds) {
    const characterId = readCharacterId(conversationId)
    if (characterId) characterIds.add(characterId)
  }
  return { ...current, hidden_message_character_ids: [...characterIds] }
}
